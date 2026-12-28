import ast as _ast, builtins as _builtins, operator as _operator

# 実行すれば確実にエラーになるコードを、実行せずに探す（Narapy 規則のオン・オフに関係なく使う）。
# 追うのはトップレベルの上から順に必ず実行される文だけ。分からなくなった値は忘れ、
# 先が必ず実行されると言えなくなったら打ち切る。誤検知より見逃しを選ぶ。
# 最初の 1 件を見つけたら終わる（それより後の行は実行されないため）。
# 他の Python と同じグローバルに読み込むので、名前は _narapy_ce_ / _NARAPY_CE_ の接頭辞にする。

_NARAPY_CE_SAMPLES = {
    'int': 1, 'float': 1.5, 'str': 'a', 'bool': True, 'NoneType': None,
    'list': [], 'dict': {}, 'tuple': (), 'set': frozenset(),
}
_NARAPY_CE_MUTABLE = ('list', 'dict', 'set')
_NARAPY_CE_BINOPS = {
    _ast.Add: ('+', _operator.add), _ast.Sub: ('-', _operator.sub), _ast.Mult: ('*', _operator.mul),
    _ast.Div: ('/', _operator.truediv), _ast.FloorDiv: ('//', _operator.floordiv), _ast.Mod: ('%', _operator.mod),
}
_NARAPY_CE_COMPARES = {
    _ast.Lt: ('<', _operator.lt), _ast.LtE: ('<=', _operator.le),
    _ast.Gt: ('>', _operator.gt), _ast.GtE: ('>=', _operator.ge),
}
# 引数に渡しても中身を変えない組み込み。これ以外に渡した list / dict は忘れる
_NARAPY_CE_PURE = ('print', 'len', 'sum', 'max', 'min', 'sorted', 'str', 'repr', 'divmod')
# このうち、引数そのものを返さないもの（max などは別名になる）
_NARAPY_CE_COPIES = ('print', 'len', 'sorted', 'str', 'repr', 'divmod')
_NARAPY_CE_EXITS = ('exit', 'quit', '_exit', 'abort')
_NARAPY_CE_NUMBERS = ('int', 'float', 'bool')
_NARAPY_CE_SEQUENCES = ('str', 'list', 'tuple')


class _NarapyCeStop(Exception):
    def __init__(self, found=None):
        super().__init__()
        self.found = found


class _NarapyCeValue:
    # type は組み込み型の名前。known のときだけ value が使える
    def __init__(self, type_name, value=None, known=False):
        self.type, self.value, self.known = type_name, value, known
        # (t, t) を重ねた値でも時間がかからないように、作る時に一度だけ調べる
        self.nested = known and type_name in ('list', 'tuple') and any(_narapy_ce_mutable(e) for e in value)

    def sample(self):
        return self.value if self.known else _NARAPY_CE_SAMPLES[self.type]


def _narapy_ce_known(value):
    return _NarapyCeValue(type(value).__name__, value, True)


def _narapy_ce_fail(node, code, error_type, **params):
    raise _NarapyCeStop((node, code, error_type, {k: str(v) for k, v in params.items()}))


def _narapy_ce_small(value):
    if isinstance(value, (str, list, tuple, dict)):
        return len(value) <= 1000
    return not isinstance(value, int) or abs(value) < 10 ** 12


def _narapy_ce_mutable(value):
    # 中身があとから変わりうる値か（list を入れた tuple も含む）
    if value is None:
        return False
    return value.type in _NARAPY_CE_MUTABLE or value.type == 'tuple' and _narapy_ce_nested(value)


def _narapy_ce_nested(value):
    return value is not None and value.nested


def _narapy_ce_sequence(symbol, left, right):
    # 文字列・list・tuple の繰り返しと連結。長さが分かり、大きくならないときだけ値を追う
    if not (left.known and right.known):
        return None
    if symbol == '*':
        seq, count = (left, right) if right.type in ('int', 'bool') else (right, left)
        if seq.type not in _NARAPY_CE_SEQUENCES or count.type not in ('int', 'bool') \
                or count.value > 1000 or len(seq.value) * max(count.value, 0) > 1000:
            return None
        joined = seq.value * count.value
    elif symbol == '+' and left.type == right.type and left.type in _NARAPY_CE_SEQUENCES \
            and len(left.value) + len(right.value) <= 1000:
        seq, joined = left, left.value + right.value
    else:
        return None
    if seq.type != 'str' and any(_narapy_ce_mutable(e) for e in joined):
        # 中の list は別の名前からも変えられるので、長さだけを覚える
        joined = type(joined)(None for _ in joined)
    return _NarapyCeValue(seq.type, joined, True)


def _narapy_ce_is_exit(node):
    if not isinstance(node, _ast.Call):
        return False
    func = node.func
    name = func.id if isinstance(func, _ast.Name) else getattr(func, 'attr', None)
    return name in _NARAPY_CE_EXITS


def _narapy_ce_may_not_continue(node):
    # この文の後ろが実行されないことがありうるか
    return any(
        isinstance(n, (_ast.Raise, _ast.While, _ast.Assert)) or _narapy_ce_is_exit(n)
        for n in _ast.walk(node)
    )


def _narapy_ce_untrackable(tree):
    # 呼び出しの形をしていない所でコードが動く仕組みがあると値を追えないので、ファイルごと調べない
    called = {id(n.func) for n in _ast.walk(tree) if isinstance(n, _ast.Call)}
    # 呼ばずに渡した自作の関数は、map やコルーチンのように後で動きうる
    deferred = {n.name for n in _ast.walk(tree) if isinstance(n, (_ast.FunctionDef, _ast.AsyncFunctionDef))}
    for node in _ast.walk(tree):
        if isinstance(node, (_ast.Await, _ast.AsyncFunctionDef)):
            return True
        if isinstance(node, _ast.Lambda) and any(
                isinstance(n, (_ast.Call, _ast.NamedExpr)) for n in _ast.walk(node.body)):
            return True
        if isinstance(node, (_ast.Name, _ast.Attribute)) and isinstance(node.ctx, _ast.Load) \
                and id(node) not in called \
                and (node.id if isinstance(node, _ast.Name) else node.attr) in deferred:
            return True
        if isinstance(node, (_ast.Yield, _ast.YieldFrom, _ast.GeneratorExp)) \
                or getattr(node, 'decorator_list', None):
            return True
        # 自作クラスのメソッドは、呼び出しの形をしていない所（print の file、遅れて作るオブジェクトなど）でも
        # 動きうる。追い切れないので、メソッドや呼び出しのあるクラスがあれば調べない
        if isinstance(node, _ast.ClassDef) and any(
                isinstance(n, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.Call)) for n in _ast.walk(node)):
            return True
        if isinstance(node, _ast.Name) and node.id in ('globals', 'locals', 'vars', 'exec', 'eval', 'setattr', 'getattr'):
            return True
        # exit を別の名前にする・呼ばずに渡すと、終了する場所を追えない
        if isinstance(node, _ast.alias) and node.name in _NARAPY_CE_EXITS:
            return True
        name = node.id if isinstance(node, _ast.Name) else getattr(node, 'attr', None)
        if name in _NARAPY_CE_EXITS and isinstance(node, (_ast.Name, _ast.Attribute)) and id(node) not in called:
            return True
    return False


def _narapy_ce_binding_counts(tree):
    counts = {}
    for node in _ast.walk(tree):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef)):
            name = node.name
        elif isinstance(node, _ast.Name) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            name = node.id
        elif isinstance(node, _ast.alias):
            name = (node.asname or node.name).split('.')[0]
        else:
            name = getattr(node, 'name', None) or getattr(node, 'rest', None)
        if isinstance(name, str):
            counts[name] = counts.get(name, 0) + 1
    return counts


def _narapy_ce_own_nodes(body):
    # その関数の名前として扱う節だけ（内側の def・lambda・内包表記は別の範囲）
    stack = list(reversed(body))
    while stack:
        node = stack.pop()
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef, _ast.Lambda,
                             _ast.ListComp, _ast.SetComp, _ast.DictComp, _ast.GeneratorExp)):
            continue
        yield node
        stack.extend(reversed(list(_ast.iter_child_nodes(node))))


class _NarapyCeRun:
    def __init__(self, tree):
        if _narapy_ce_untrackable(tree):
            raise _NarapyCeStop()
        self.env = {}
        self.forgotten = 0
        self.bindings = _narapy_ce_binding_counts(tree)
        self.functions, self.user_names = {}, set()
        # どれかの関数の中に終了・無限ループがありうると、呼び出しの先は追えない
        self.risky = any(
            _narapy_ce_may_not_continue(n) for n in _ast.walk(tree)
            if isinstance(n, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef, _ast.Lambda))
        )
        for node in _ast.walk(tree):
            if isinstance(node, (_ast.FunctionDef, _ast.ClassDef, _ast.AsyncFunctionDef)):
                self.user_names.add(node.name)
            elif isinstance(node, _ast.Name) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
                self.user_names.add(node.id)
            elif isinstance(node, _ast.arg):
                self.user_names.add(node.arg)
            elif isinstance(node, _ast.alias):
                if node.name == '*':
                    raise _NarapyCeStop()
                self.user_names.add((node.asname or node.name).split('.')[0])

    def is_builtin(self, name):
        return name not in self.user_names and hasattr(_builtins, name)

    def forget_all(self):
        self.env.clear()
        self.forgotten += 1

    def eval_pair(self, first, second):
        # second の中の呼び出しで first の list が変わりうるときは、型だけを残す
        left = self.eval(first)
        before = self.forgotten
        right = self.eval(second)
        if before != self.forgotten and _narapy_ce_mutable(left):
            left = _NarapyCeValue(left.type)
        return left, right

    def unknown_call(self):
        # 何をするか分からない呼び出し。先が実行されると言えなければ打ち切る
        if self.risky:
            raise _NarapyCeStop()
        self.forget_all()

    # --- 式 ---
    def eval(self, node):
        method = getattr(self, 'eval_' + type(node).__name__, None)
        if method is not None:
            return method(node)
        # 評価の順や回数が決まらない式は中を調べず、名前を書き換えうるので全部忘れる
        self.skip([node])
        return None

    def eval_Constant(self, node):
        value = node.value
        return _narapy_ce_known(value) if type(value).__name__ in _NARAPY_CE_SAMPLES else None

    def eval_JoinedStr(self, node):
        for part in node.values:
            if isinstance(part, _ast.FormattedValue):
                self.eval(part.value)
                if part.format_spec is not None:
                    self.skip([part.format_spec])
        return _NarapyCeValue('str')

    def eval_Name(self, node):
        return self.env.get(node.id)

    def eval_List(self, node):
        return self.display(node, 'list', list)

    def eval_Tuple(self, node):
        return self.display(node, 'tuple', tuple)

    def display(self, node, type_name, build):
        values = [self.eval(e) for e in node.elts]
        if any(isinstance(e, _ast.Starred) for e in node.elts):
            return _NarapyCeValue(type_name)
        # ほかの名前が指す list は後で変わりうるので、その場で書いた値だけを覚える
        fresh = (_ast.List, _ast.Tuple, _ast.BinOp)
        kept = (v if isinstance(e, fresh) or not _narapy_ce_mutable(v) else None for e, v in zip(node.elts, values))
        return _NarapyCeValue(type_name, build(kept), True)

    def eval_Dict(self, node):
        keys = []
        for key, value in zip(node.keys, node.values):
            keys.append(None if key is None else self.eval(key))
            self.eval(value)
        if all(k is not None and k.known and k.type in ('str', 'int') for k in keys):
            return _NarapyCeValue('dict', {k.value: None for k in keys}, True)
        return _NarapyCeValue('dict')

    def eval_BinOp(self, node):
        left, right = self.eval_pair(node.left, node.right)
        entry = _NARAPY_CE_BINOPS.get(type(node.op))
        if entry is None or left is None or right is None:
            return None
        symbol, func = entry
        if symbol in ('/', '//', '%') and left.type in ('int', 'float', 'bool') \
                and right.known and right.type in ('int', 'float', 'bool') and right.value == 0:
            _narapy_ce_fail(node, 'zero_division', 'ZeroDivisionError')
        if symbol == '%' and left.type == 'str':
            return _NarapyCeValue('str')
        try:
            sample = func(_NARAPY_CE_SAMPLES[left.type], _NARAPY_CE_SAMPLES[right.type])
        except TypeError:
            _narapy_ce_fail(node, 'type_operation', 'TypeError', op=symbol, left=left.type, right=right.type)
        except Exception:
            return None
        sequence = _narapy_ce_sequence(symbol, left, right)
        if sequence is not None:
            return sequence
        numbers = _NARAPY_CE_NUMBERS
        if left.known and right.known and left.type in numbers and right.type in numbers \
                and _narapy_ce_small(left.value) and _narapy_ce_small(right.value):
            try:
                return _narapy_ce_known(func(left.value, right.value))
            except Exception:
                return None
        type_name = type(sample).__name__
        return _NarapyCeValue(type_name) if type_name in _NARAPY_CE_SAMPLES else None

    def eval_UnaryOp(self, node):
        operand = self.eval(node.operand)
        if isinstance(node.op, _ast.Not):
            return _NarapyCeValue('bool')
        if operand is not None and operand.known and operand.type in ('int', 'float') and isinstance(node.op, _ast.USub):
            return _narapy_ce_known(-operand.value)
        return None

    def eval_Compare(self, node):
        left = self.eval(node.left)
        right = self.eval(node.comparators[0])
        entry = _NARAPY_CE_COMPARES.get(type(node.ops[0]))
        if entry and left is not None and right is not None:
            try:
                entry[1](_NARAPY_CE_SAMPLES[left.type], _NARAPY_CE_SAMPLES[right.type])
            except TypeError:
                _narapy_ce_fail(node, 'type_compare', 'TypeError', op=entry[0], left=left.type, right=right.type)
        self.skip(node.comparators[1:])
        # numpy などの比較は bool を返さないので、両辺の型が分かるときだけ
        certain = entry and len(node.ops) == 1 and left is not None and right is not None
        return _NarapyCeValue('bool') if certain else None

    def eval_BoolOp(self, node):
        self.eval(node.values[0])
        self.skip(node.values[1:])
        return None

    def eval_IfExp(self, node):
        self.eval(node.test)
        self.skip([node.body, node.orelse])
        return None

    def skip(self, nodes):
        # 実行されるか分からない式。中を調べず、書き換えうるものがあれば忘れる
        inner = [n for node in nodes for n in _ast.walk(node)]
        if any(_narapy_ce_is_exit(n) for n in inner):
            raise _NarapyCeStop()
        if any(isinstance(n, _ast.Call) for n in inner):
            self.unknown_call()
        elif any(isinstance(n, _ast.NamedExpr) for n in inner):
            self.forget_all()

    def eval_Subscript(self, node):
        if isinstance(node.slice, _ast.Slice):
            self.eval(node.value)
            self.skip([node.slice])
            return None
        target, key = self.eval_pair(node.value, node.slice)
        if target is None or key is None or not target.known or not key.known:
            return None
        name = node.value.id if isinstance(node.value, _ast.Name) else ''
        if target.type in _NARAPY_CE_SEQUENCES and key.type == 'int':
            length = len(target.value)
            if not -length <= key.value < length:
                _narapy_ce_fail(node, 'index', 'IndexError', name=name, length=length, index=key.value)
            return None if target.type == 'str' else target.value[key.value]
        if target.type == 'dict' and key.type in ('str', 'int') and key.value not in target.value:
            _narapy_ce_fail(node, 'key', 'KeyError', name=name, key=repr(key.value))
        return None

    def eval_Attribute(self, node):
        target = self.eval(node.value)
        if target is not None and not hasattr(_NARAPY_CE_SAMPLES[target.type], node.attr):
            # set の見本は frozenset なので、本物の set でも確かめる
            if not (target.type == 'set' and hasattr(set, node.attr)):
                _narapy_ce_fail(node, 'attribute', 'AttributeError', type=target.type, attr=node.attr)
        return None

    def eval_Call(self, node):
        func = node.func
        if isinstance(func, _ast.Name):
            value = self.env.get(func.id)
            if value is not None:
                _narapy_ce_fail(node, 'not_callable', 'TypeError', name=func.id, type=value.type)
        else:
            value = self.eval(func)
        args = [self.eval(a) for a in node.args]
        for keyword in node.keywords:
            self.eval(keyword.value)
        literal = (_ast.Constant, _ast.JoinedStr, _ast.List, _ast.Tuple, _ast.Dict)
        if isinstance(func, literal) and value is not None:
            _narapy_ce_fail(node, 'not_callable', 'TypeError', name=_ast.unparse(func), type=value.type)
        if isinstance(func, _ast.Name) and self.is_builtin(func.id):
            return self.call_builtin(node, func.id, args)
        self.call_other(node)
        return None

    def call_builtin(self, node, name, args):
        if name in _NARAPY_CE_EXITS:
            raise _NarapyCeStop()
        if name in ('int', 'float') and len(args) == 1 and not node.keywords:
            return self.convert(node, name, args[0])
        if name == 'divmod' and len(args) == 2 and all(a is not None for a in args) \
                and args[0].type in _NARAPY_CE_NUMBERS and args[1].type in _NARAPY_CE_NUMBERS \
                and args[1].known and args[1].value == 0:
            _narapy_ce_fail(node, 'zero_division', 'ZeroDivisionError')
        if name == 'range' and not node.keywords:
            for arg in args:
                if arg is not None and arg.type in ('str', 'float', 'NoneType', 'list', 'dict', 'tuple', 'set'):
                    _narapy_ce_fail(node, 'range_type', 'TypeError', type=arg.type)
        if name == 'len' and len(args) == 1 and args[0] is not None and args[0].known \
                and args[0].type in ('list', 'tuple', 'str', 'dict'):
            return _narapy_ce_known(len(args[0].value))
        if name in ('input', 'str', 'repr'):
            return _NarapyCeValue('str')
        if name in ('int', 'float', 'bool'):
            return _NarapyCeValue(name)
        # key= で渡した関数は呼ばれる
        if (name not in _NARAPY_CE_PURE and name != 'range') or any(k.arg == 'key' for k in node.keywords):
            self.unknown_call()
        return None

    def convert(self, node, name, arg):
        # int() / float()。渡す値が分かれば、変換した値も覚える
        unknown = _NarapyCeValue(name)
        if arg is None or not arg.known or arg.type not in (*_NARAPY_CE_NUMBERS, 'str') \
                or arg.type == 'str' and len(arg.value) > 100:
            return unknown
        try:
            value = (int if name == 'int' else float)(arg.value)
        except ValueError:
            if arg.type != 'str':
                return unknown
            _narapy_ce_fail(node, 'conversion', 'ValueError', func=name, value=repr(arg.value))
        except OverflowError:
            return unknown
        return _narapy_ce_known(value) if _narapy_ce_small(value) else unknown

    def call_other(self, node):
        # 呼んだ先が何をするか分からない。終了や無限ループがありうる関数なら打ち切る
        if _narapy_ce_is_exit(node):
            raise _NarapyCeStop()
        func = node.func
        target = self.functions.get(func.id) if isinstance(func, _ast.Name) else None
        if target is not None and self.bindings.get(func.id) == 1:
            self.check_unbound(target)
        self.unknown_call()

    def check_unbound(self, func):
        # 呼ばれれば必ず通る文で、まだ代入していないローカル変数を読んでいないか
        args = func.args
        bound = {a.arg for a in args.posonlyargs + args.args + args.kwonlyargs}
        bound |= {a.arg for a in (args.vararg, args.kwarg) if a}
        declared = {n for node in _ast.walk(func) if isinstance(node, (_ast.Global, _ast.Nonlocal)) for n in node.names}
        # ジェネレータは呼んだだけでは中が実行されない
        if any(isinstance(n, (_ast.Yield, _ast.YieldFrom)) for n in _ast.walk(func)):
            return
        local = {n.id for n in _narapy_ce_own_nodes(func.body)
                 if isinstance(n, _ast.Name) and isinstance(n.ctx, (_ast.Store, _ast.Del))} - declared
        for statement in func.body:
            if isinstance(statement, (_ast.Global, _ast.Nonlocal, _ast.Pass)):
                continue
            if not isinstance(statement, (_ast.Assign, _ast.AugAssign, _ast.Expr)):
                return
            nodes = list(_narapy_ce_own_nodes([statement]))
            # 途中で終わる・一部が実行されないことがある文は調べない
            if any(_narapy_ce_is_exit(n) or (self.risky and isinstance(n, _ast.Call))
                   or isinstance(n, (_ast.BoolOp, _ast.IfExp))
                   or isinstance(n, _ast.Compare) and len(n.ops) > 1 for n in nodes) \
                    or any(isinstance(n, _ast.NamedExpr) for n in _ast.walk(statement)):
                return
            # 代入先の添字は左の代入の後で読まれるので、右辺だけを見る
            reads = [n for n in _narapy_ce_own_nodes([statement.value])
                     if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Load)]
            if isinstance(statement, _ast.AugAssign) and isinstance(statement.target, _ast.Name):
                reads.insert(0, statement.target)
            for read in reads:
                if read.id in local and read.id not in bound:
                    _narapy_ce_fail(statement, 'unbound', 'UnboundLocalError', name=read.id)
            bound |= {n.id for n in nodes if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Store)}

    # --- 文 ---
    def forget_escaping(self, statement):
        # 別名を作る・関数へ渡す・書き換えるなど、中身が変わりうる使い方をした list / dict は忘れる
        safe, consumed = set(), set()
        for node in _ast.walk(statement):
            if isinstance(node, _ast.Subscript) and isinstance(node.ctx, _ast.Load):
                safe.add(id(node.value))
                consumed.add(id(node.value))
            elif isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) \
                    and node.func.id in _NARAPY_CE_COPIES and self.is_builtin(node.func.id):
                # sorted() の結果は中の list を共有する
                shallow = node.func.id == 'sorted'
                args = [a for a in node.args if not (
                    shallow and isinstance(a, _ast.Name) and _narapy_ce_nested(self.env.get(a.id)))]
                safe.update(id(a) for a in args)
                if not shallow:
                    consumed.update(id(a) for a in args)
        for node in _ast.walk(statement):
            if isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Load) and id(node) not in safe:
                if _narapy_ce_mutable(self.env.get(node.id)):
                    del self.env[node.id]
            elif isinstance(node, _ast.Subscript) and isinstance(node.ctx, _ast.Load) and id(node) not in consumed:
                self.forget_inner(node)

    def forget_inner(self, node):
        # x[0] のように中の list を取り出すと、別の名前から x の中身が変わりうる
        base = node
        while isinstance(base, _ast.Subscript):
            base = base.value
        if isinstance(base, _ast.Name) and _narapy_ce_nested(self.env.get(base.id)):
            del self.env[base.id]

    def shared(self, node, value, targets):
        # 同じ list / dict を複数の名前が指すと、片方の変更を追えないので覚えない
        if _narapy_ce_mutable(value) \
                and (isinstance(node, (_ast.Name, _ast.NamedExpr, _ast.Subscript)) or targets > 1):
            return None
        return value

    def unpack(self, node, target, value):
        # a, b = ... の個数の違いを調べ、分かる値は名前ごとに覚える
        if value is None or not value.known or value.type not in (*_NARAPY_CE_SEQUENCES, 'dict'):
            return
        earlier = node.targets[:node.targets.index(target)]
        if _narapy_ce_mutable(value) and any(not isinstance(t, _ast.Name) for t in earlier):
            return
        starred = any(isinstance(e, _ast.Starred) for e in target.elts)
        need, actual = len(target.elts) - starred, len(value.value)
        if actual < need or (actual > need and not starred):
            _narapy_ce_fail(node, 'unpack', 'ValueError', expected=need, actual=actual,
                            atLeast='yes' if starred else 'no')
        if starred or value.type not in ('list', 'tuple') or not self.plain_target(target):
            return
        literal = isinstance(node.value, (_ast.List, _ast.Tuple)) and len(node.targets) == 1
        for name, element in zip(target.elts, value.value):
            if isinstance(name, _ast.Name) and (literal or not _narapy_ce_mutable(element)):
                self.assign(name, element)

    def plain_target(self, target):
        # 代入先に呼び出しや同じ名前があると、書いた順に値が変わるので追わない
        inner = list(_ast.walk(target))
        if any(isinstance(n, (_ast.Call, _ast.NamedExpr)) for n in inner):
            return False
        names = [n.id for n in inner if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Store)]
        return len(names) == len(set(names))

    def assignment(self, node):
        raw = self.eval(node.value)
        value = self.shared(node.value, raw, len(node.targets))
        for target in node.targets:
            if not isinstance(target, _ast.Name):
                self.skip([target])
            self.assign(target, value)
            if isinstance(target, (_ast.Tuple, _ast.List)):
                self.unpack(node, target, raw)

    def definition(self, node):
        # def / class の文。実行されるのは、クラス本体か、デフォルト引数と型ヒントだけ
        if isinstance(node, _ast.ClassDef):
            if _narapy_ce_may_not_continue(node):
                raise _NarapyCeStop()
            now = [node]
        else:
            a = node.args
            params = [*a.posonlyargs, *a.args, *a.kwonlyargs, a.vararg, a.kwarg]
            now = [*a.defaults, *a.kw_defaults, *(p.annotation for p in params if p), node.returns]
            now = [n for n in now if n is not None]
        inner = [n for d in now for n in _ast.walk(d)]
        if self.risky and any(isinstance(n, _ast.Call) for n in inner):
            raise _NarapyCeStop()
        if isinstance(node, _ast.ClassDef) or any(isinstance(n, (_ast.Call, _ast.NamedExpr)) for n in inner):
            self.forget_all()
        for expression in now:
            self.forget_escaping(expression)
        self.env.pop(node.name, None)
        # 呼んだ時点の定義を調べるため、def の文まで来てから覚える
        if isinstance(node, _ast.FunctionDef) and not node.decorator_list:
            self.functions[node.name] = node
        else:
            self.functions.pop(node.name, None)

    def assign(self, target, value):
        if isinstance(target, _ast.Name):
            if value is None:
                self.env.pop(target.id, None)
            else:
                self.env[target.id] = value
            return
        if isinstance(target, _ast.Subscript):
            self.check_store(target)
        # 添字や属性への代入は、ほかの値を書き換えうる
        if isinstance(target, (_ast.Subscript, _ast.Attribute)):
            self.forget_all()
        # 分割代入は追わない
        for node in _ast.walk(target):
            if isinstance(node, _ast.Name):
                self.env.pop(node.id, None)

    def check_store(self, target):
        # list の範囲外への代入はエラー。dict への代入はキーが増えるだけなので調べない
        if isinstance(target.value, _ast.Name) and isinstance(target.slice, (_ast.Constant, _ast.Name)):
            current = self.env.get(target.value.id)
            if current is not None and current.type == 'list':
                self.eval_Subscript(target)

    def check_head(self, node):
        # if / while の条件と for の繰り返す値は、必ず 1 回は評価される
        if isinstance(node, (_ast.If, _ast.While)):
            self.eval(node.test)
        elif isinstance(node, _ast.For):
            value = self.eval(node.iter)
            if value is not None and value.type in ('int', 'float', 'bool', 'NoneType'):
                _narapy_ce_fail(node.iter, 'not_iterable', 'TypeError', type=value.type)

    def statement(self, node):
        if isinstance(node, _ast.Expr):
            self.eval(node.value)
        elif isinstance(node, _ast.Assign):
            self.assignment(node)
        elif isinstance(node, _ast.AnnAssign) and node.value is not None:
            self.assign(node.target, self.shared(node.value, self.eval(node.value), 1))
            self.skip([node.annotation])
        elif isinstance(node, _ast.AugAssign):
            binop = _ast.BinOp(left=_ast.copy_location(_ast.Name(id='', ctx=_ast.Load()), node), op=node.op, right=node.value)
            current = self.env.get(node.target.id) if isinstance(node.target, _ast.Name) else None
            if current is not None and current.type == 'list' and isinstance(node.op, _ast.Add):
                # list の += は extend と同じで、繰り返せる値なら何でも足せる
                added = self.eval(node.value)
                if added is not None and added.type in ('int', 'float', 'bool', 'NoneType'):
                    _narapy_ce_fail(node, 'type_operation', 'TypeError', op='+=', left='list', right=added.type)
                # 右辺の呼び出しで、もう忘れていることがある
                self.env.pop(node.target.id, None)
            elif isinstance(node.target, _ast.Name):
                binop.left.id = node.target.id
                value = self.eval(_ast.copy_location(binop, node))
                # list への += は中身が変わるので値を忘れる
                self.assign(node.target, None if value is not None and value.type in _NARAPY_CE_MUTABLE else value)
            else:
                if isinstance(node.target, _ast.Subscript) and not isinstance(node.target.slice, _ast.Slice):
                    self.eval_Subscript(node.target)
                self.eval(node.value)
                self.forget_all()
        elif isinstance(node, (_ast.FunctionDef, _ast.ClassDef, _ast.AsyncFunctionDef)):
            # 本体は呼ぶまで実行されないので、forget_escaping は定義で実行する式にだけ使う
            self.definition(node)
            return
        elif isinstance(node, (_ast.Import, _ast.ImportFrom)):
            for alias in node.names:
                self.env.pop((alias.asname or alias.name).split('.')[0], None)
        elif isinstance(node, _ast.Delete):
            for target in node.targets:
                if isinstance(target, _ast.Subscript) and not isinstance(target.slice, _ast.Slice):
                    self.eval_Subscript(target)
                self.skip([target])
                self.forget_all()
        elif not isinstance(node, (_ast.Pass, _ast.Global)):
            self.check_head(node)
            # if / for / while / try などは中を調べない。後ろが実行されると言えなければ打ち切る
            if _narapy_ce_may_not_continue(node):
                raise _NarapyCeStop()
            if any(isinstance(n, _ast.Call) for n in _ast.walk(node)):
                self.unknown_call()
            self.forget_all()
        self.forget_escaping(node)


def _narapy_ce_find(tree):
    # (node, code, errorType, params) か None
    try:
        run = _NarapyCeRun(tree)
        for node in tree.body:
            run.statement(node)
    except _NarapyCeStop as stop:
        return stop.found
    return None
