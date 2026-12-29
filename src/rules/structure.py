import ast as _ast

# 書き方の形に関する Narapy 規則の違反。ctx は rules.py の _NarapyRlContext。
# 違反は実行を止めるので、確定できる形だけを指摘し、迷うものは見逃す。

_NARAPY_ST_FUNCTIONS = (_ast.FunctionDef, _ast.AsyncFunctionDef)
_NARAPY_ST_BLOCKS = (_ast.If, _ast.For, _ast.AsyncFor, _ast.While)
_NARAPY_ST_COMPREHENSIONS = (_ast.ListComp, _ast.SetComp, _ast.DictComp, _ast.GeneratorExp)
# pop は list の形を変え、sort / reverse は変えない
_NARAPY_ST_RESIZERS = ('append', 'extend', 'insert', 'remove', 'pop', 'clear')
# 足すだけのもの。幅優先探索のように正しく動く使い方があるので、提案にとどめる
_NARAPY_ST_ADDERS = ('append', 'extend', 'insert', '+=')
_NARAPY_ST_MAX_DEPTH = 3


def _narapy_st_bodies(node):
    # node が直接持つ、文の並び
    for field in ('body', 'orelse', 'finalbody'):
        block = getattr(node, field, None)
        if isinstance(block, list) and block and isinstance(block[0], _ast.stmt):
            yield block
    for part in (*getattr(node, 'handlers', ()), *getattr(node, 'cases', ())):
        yield part.body


def _narapy_st_is_elif(parent, orelse):
    # 「else:」の中の if は字下げが深いので、位置で elif と区別できる
    return isinstance(parent, _ast.If) and len(orelse) == 1 and isinstance(orelse[0], _ast.If) \
        and orelse[0].col_offset == parent.col_offset


def _narapy_st_check_confusing_name(ctx):
    # 1 文字の名前は x や i が普通に使われるので、数字の 1 と見間違える l だけにする
    for node, name, kind, scope in _narapy_nm_definitions(ctx):
        if name == 'l' and kind in ('variable', 'argument') and not isinstance(scope, _ast.ClassDef):
            ctx.add(node, 'confusing_name', name=name)
            return


def _narapy_st_passed_names(tree):
    # onkey(move, "Up") のように、呼ばずに渡している自作の関数の名前
    names = {n.name for n in _ast.walk(tree) if isinstance(n, _NARAPY_ST_FUNCTIONS)}
    called = {id(n.func) for n in _ast.walk(tree) if isinstance(n, _ast.Call)}
    return {
        n.id if isinstance(n, _ast.Name) else n.attr for n in _ast.walk(tree)
        if isinstance(n, (_ast.Name, _ast.Attribute)) and isinstance(n.ctx, _ast.Load) and id(n) not in called
    } & names


def _narapy_st_lambda_calls(tree):
    # lambda の中で呼んでいる自作の関数の名前
    names = {n.name for n in _ast.walk(tree) if isinstance(n, _NARAPY_ST_FUNCTIONS)}
    return {
        getattr(n.func, 'id', None) or getattr(n.func, 'attr', None)
        for outer in _ast.walk(tree) if isinstance(outer, _ast.Lambda)
        for n in _ast.walk(outer) if isinstance(n, _ast.Call)
    } & names


def _narapy_st_imports_name(text, stem):
    # 名前が出てこないファイルは、構文を調べるまでもない
    if stem not in text:
        return False
    try:
        tree = _ast.parse(text)
    except (SyntaxError, ValueError, MemoryError, RecursionError):
        # 書きかけのファイルは、読んでいるかもしれないとみなす
        return True
    for node in _ast.walk(tree):
        if not isinstance(node, (_ast.Import, _ast.ImportFrom)):
            continue
        names = [a.name for a in node.names] + [getattr(node, 'module', None) or '']
        if any(stem in name.split('.') for name in names):
            return True
    return False


def _narapy_st_imported_elsewhere(ctx):
    # ほかのファイルがこのファイルを読むなら、そこでの使われ方は分からない
    stem = ctx.path.rsplit('/', 1)[-1].removesuffix('.py')
    return stem == '__init__' or any(
        name != ctx.path and _narapy_st_imports_name(text, stem) for name, text in ctx.files.items())


def _narapy_st_check_global(ctx):
    # コールバックにする関数は引数や戻り値が使えず、global が必要になる。間接の呼び出しは追わない
    if _narapy_st_passed_names(ctx.tree) or _narapy_st_lambda_calls(ctx.tree) \
            or _narapy_st_imported_elsewhere(ctx):
        return
    for node in _ast.walk(ctx.tree):
        if not isinstance(node, _ast.Global):
            continue
        func = ctx.scope_of.get(id(node))
        # 定数の代入し直しは、const_reassign が指摘する
        if not isinstance(func, _NARAPY_ST_FUNCTIONS) or func.decorator_list \
                or all(_narapy_nm_is_upper(n) for n in node.names):
            continue
        ctx.add(node, 'global_statement', name=', '.join(node.names))


def _narapy_st_is_main_guard(node):
    return isinstance(node, _ast.If) and isinstance(node.test, _ast.Compare) \
        and any(isinstance(n, _ast.Name) and n.id == '__name__' for n in _ast.walk(node.test))


def _narapy_st_visit_depth(ctx, statements, depth, can_skip):
    # can_skip は、ゲームの「while True:」のような一番外の while を数えない余地
    for node in statements:
        if isinstance(node, _NARAPY_RL_SCOPES):
            _narapy_st_visit_depth(ctx, node.body, 0, True)
        elif depth == 0 and can_skip and _narapy_st_is_main_guard(node):
            _narapy_st_visit_depth(ctx, node.body, 0, True)
        elif isinstance(node, _NARAPY_ST_BLOCKS):
            _narapy_st_visit_block(ctx, node, depth, can_skip)
        else:
            for block in _narapy_st_bodies(node):
                _narapy_st_visit_depth(ctx, block, depth, can_skip)


def _narapy_st_visit_block(ctx, node, depth, can_skip):
    skipped = can_skip and depth == 0 and isinstance(node, _ast.While)
    level = depth if skipped else depth + 1
    if level > _NARAPY_ST_MAX_DEPTH:
        ctx.add(node, 'deep_nesting', depth=str(level))
        return
    _narapy_st_visit_depth(ctx, node.body, level, False)
    if _narapy_st_is_elif(node, node.orelse):
        _narapy_st_visit_block(ctx, node.orelse[0], depth, False)
    else:
        _narapy_st_visit_depth(ctx, node.orelse, level, False)


def _narapy_st_check_depth(ctx):
    _narapy_st_visit_depth(ctx, ctx.tree.body, 0, True)


def _narapy_st_resize_of(node, name):
    # node が name の list の要素を足す・消すなら、その書き方
    def is_target(value):
        return isinstance(value, _ast.Name) and value.id == name

    if isinstance(node, _ast.Call) and isinstance(node.func, _ast.Attribute) and is_target(node.func.value):
        return node.func.attr if node.func.attr in _NARAPY_ST_RESIZERS else None
    if isinstance(node, _ast.Subscript) and isinstance(node.ctx, _ast.Del) and is_target(node.value):
        return 'del'
    if isinstance(node, _ast.AugAssign) and is_target(node.target):
        return '+='
    return None


def _narapy_st_check_loop_mutation(ctx):
    for loop in _ast.walk(ctx.tree):
        if not (isinstance(loop, _ast.For) and isinstance(loop.iter, _ast.Name)
                and ctx.types.get(loop.iter.id) == 'list'):
            continue
        name = loop.iter.id
        nodes = list(_narapy_ce_own_nodes(loop.body))
        augmented = {id(n.target) for n in nodes if isinstance(n, _ast.AugAssign)}
        # 変えたあとすぐ抜ける書き方や、代入し直した別の list への操作は正しく動く
        leaves = any(isinstance(n, (_ast.Break, _ast.Return, _ast.Raise)) or _narapy_ce_is_exit(n) for n in nodes)
        rebound = any(
            isinstance(n, _ast.Name) and n.id == name and isinstance(n.ctx, _ast.Store) and id(n) not in augmented
            for n in nodes)
        if leaves or rebound:
            continue
        for node in nodes:
            method = _narapy_st_resize_of(node, name)
            if method in _NARAPY_ST_ADDERS:
                ctx.add(node, 'loop_append', severity='warning', name=name, method=method)
            elif method:
                ctx.add(node, 'loop_mutation', name=name, method=method)


def _narapy_st_may_leave_earlier(ctx, statements):
    # 前の文で戻ったり終了したりすると、条件の組み合わせですべての場合を尽くしているかもしれない
    return any(isinstance(n, _ast.Return) for s in statements for n in _ast.walk(s)) \
        or any(_narapy_ht_may_not_return(ctx, s) for s in statements)


def _narapy_st_falls(ctx, block, in_else=False):
    # block の最後まで進んで、return せずに抜けることがあると言い切れるか
    if _narapy_st_may_leave_earlier(ctx, block[:-1]):
        return False
    last = block[-1]
    if isinstance(last, _ast.If):
        if isinstance(last.test, _ast.Constant):
            return False
        if not last.orelse:
            # elif や else の中の if は、条件ですべてを尽くしているかもしれない
            return not in_else
        return _narapy_st_falls(ctx, last.body) \
            or _narapy_st_falls(ctx, last.orelse, True)
    if not isinstance(last, (_ast.Assign, _ast.AnnAssign, _ast.AugAssign, _ast.Expr)):
        return False
    if all(_narapy_ht_is_placeholder(s) for s in block):
        return False
    # 自作の関数の呼び出しは、例外で終わるかもしれない
    return not any(_narapy_ht_may_not_return(ctx, s) for s in block)


def _narapy_st_may_return_none(ctx, func, passed):
    # None を返してよいと分かる関数。呼び方を決めるのがライブラリのものも含む
    if func.decorator_list or func.name in passed or _narapy_nm_overridable(ctx.scope_of.get(id(func))):
        return True
    if func.name.startswith('__') and func.name.endswith('__'):
        return True
    expected = None if func.returns is None else _narapy_rl_hint_types(func.returns)
    return func.returns is not None and (expected is None or 'NoneType' in expected)


def _narapy_st_check_missing_return(ctx):
    if _narapy_st_imported_elsewhere(ctx):
        return
    passed = _narapy_st_passed_names(ctx.tree) | _narapy_st_lambda_calls(ctx.tree)
    for func in _ast.walk(ctx.tree):
        if not isinstance(func, _NARAPY_ST_FUNCTIONS) or _narapy_st_may_return_none(ctx, func, passed):
            continue
        returns = _narapy_nm_returns(func) or []
        has_value = any(
            r.value is not None and not (isinstance(r.value, _ast.Constant) and r.value.value is None)
            for r in returns)
        if has_value and isinstance(func.body[-1], _ast.If) and _narapy_st_falls(ctx, func.body):
            ctx.add(func, 'missing_return', name=func.name)


def _narapy_st_used_between(statements, name):
    # 関数の中身は呼ぶまで動かないので、外で実行される部分だけを見る
    stack = list(statements)
    while stack:
        node = stack.pop()
        if isinstance(node, _ast.Call) or isinstance(node, _ast.Name) and node.id == name:
            return True
        if isinstance(node, _NARAPY_ST_FUNCTIONS):
            stack.extend((*node.decorator_list, node.args))
        else:
            stack.extend(_ast.iter_child_nodes(node))
    return False


def _narapy_st_check_duplicate(ctx):
    for parent in _ast.walk(ctx.tree):
        # except や case の中身は、その節を歩くときに調べる
        blocks = [getattr(parent, f, None) for f in ('body', 'orelse', 'finalbody')]
        for block in (b for b in blocks if isinstance(b, list)):
            _narapy_st_check_duplicate_block(ctx, block)


def _narapy_st_check_duplicate_block(ctx, block):
    seen = {}
    for index, node in enumerate(block):
        if not isinstance(node, _NARAPY_ST_FUNCTIONS) or node.decorator_list or node.name == '_':
            continue
        if node.name in seen:
            first = seen[node.name]
            between = [*block[first + 1:index], node.args]
            if not _narapy_st_used_between(between, node.name):
                ctx.add(node, 'duplicate_function', name=node.name, line=str(block[first].lineno))
        seen[node.name] = index


def _narapy_st_range_len(ctx, loop):
    # for i in range(len(x)) の (i, x)。それ以外は None
    call = loop.iter

    def is_call(node, name):
        return isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id == name \
            and name not in ctx.bindings and len(node.args) == 1 and not node.keywords

    if not (isinstance(loop.target, _ast.Name) and is_call(call, 'range') and is_call(call.args[0], 'len')):
        return None
    target = call.args[0].args[0]
    if not (isinstance(target, _ast.Name) and ctx.types.get(target.id) in ('list', 'str', 'tuple')):
        return None
    return loop.target.id, target.id


def _narapy_st_only_reads_items(loop, index, name):
    # ループの中の i が、すべて x[i] の読み取りで、x も i も変えていないか
    nodes = [n for statement in (*loop.body, *loop.orelse) for n in _ast.walk(statement)]
    reads = {
        id(n.slice) for n in nodes
        if isinstance(n, _ast.Subscript) and isinstance(n.ctx, _ast.Load)
        and isinstance(n.value, _ast.Name) and n.value.id == name and isinstance(n.slice, _ast.Name)
    }
    used = 0
    for node in nodes:
        if isinstance(node, (*_NARAPY_ST_FUNCTIONS, _ast.Lambda)) \
                and any(isinstance(n, _ast.Name) and n.id == index for n in _ast.walk(node)):
            return False
        if _narapy_st_resize_of(node, name) or isinstance(node, _ast.Subscript) \
                and not isinstance(node.ctx, _ast.Load) and isinstance(node.value, _ast.Name) and node.value.id == name:
            return False
        if isinstance(node, _ast.Name) and node.id in (index, name):
            if not isinstance(node.ctx, _ast.Load) or node.id == index and id(node) not in reads:
                return False
            used += node.id == index
    return used > 0


def _narapy_st_used_outside(ctx, loop, index):
    # ループの後で i を使っているか。i を自分で決める for・内包表記・関数の中は数えない
    own = set()
    for node in _ast.walk(ctx.tree):
        binds = isinstance(node, _ast.For) and isinstance(node.target, _ast.Name) and node.target.id == index
        binds = binds or isinstance(node, _NARAPY_ST_COMPREHENSIONS) and any(
            isinstance(g.target, _ast.Name) and g.target.id == index for g in node.generators)
        binds = binds or isinstance(node, _NARAPY_ST_FUNCTIONS) and loop not in _ast.walk(node) and any(
            isinstance(n, _ast.arg) and n.arg == index
            or isinstance(n, _ast.Name) and n.id == index and isinstance(n.ctx, _ast.Store)
            for n in _ast.walk(node))
        if binds:
            own |= {id(n) for n in _ast.walk(node)}
    return any(
        isinstance(n, _ast.Name) and n.id == index and isinstance(n.ctx, _ast.Load) and id(n) not in own
        for n in _ast.walk(ctx.tree))


def _narapy_st_check_range_len(ctx):
    for loop in _ast.walk(ctx.tree):
        found = _narapy_st_range_len(ctx, loop) if isinstance(loop, _ast.For) else None
        if found and _narapy_st_only_reads_items(loop, *found) and not _narapy_st_used_outside(ctx, loop, found[0]):
            ctx.add(loop.iter, 'range_len', index=found[0], name=found[1])


def _narapy_st_is_condition(node):
    # 型を推論しなくても、書き方から bool と分かる式
    if isinstance(node, _ast.Compare):
        return True
    if isinstance(node, _ast.UnaryOp):
        return isinstance(node.op, _ast.Not)
    if isinstance(node, _ast.BoolOp):
        return all(_narapy_st_is_condition(v) for v in node.values)
    return isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id == 'isinstance'


def _narapy_st_returned_bool(block):
    if len(block) != 1 or not isinstance(block[0], _ast.Return):
        return None
    value = block[0].value
    return value.value if isinstance(value, _ast.Constant) and isinstance(value.value, bool) else None


def _narapy_st_suggest_return(test, when_true):
    # == True などを含む式は、そのまま勧めると別の規則にかかる
    literal = any(
        isinstance(n, _ast.Compare) and any(isinstance(op, (_ast.Eq, _ast.NotEq)) for op in n.ops)
        and any(isinstance(v, _ast.Constant) and (v.value is None or isinstance(v.value, bool))
                for v in (n.left, *n.comparators))
        for n in _ast.walk(test))
    text = _ast.unparse(test if when_true else _ast.UnaryOp(_ast.Not(), test))
    return '' if literal or len(text) > 40 else text


def _narapy_st_check_return_bool_block(ctx, block):
    for index, node in enumerate(block):
        if not (isinstance(node, _ast.If) and _narapy_st_is_condition(node.test)):
            continue
        previous = block[index - 1] if index else None
        # return だけの if が並ぶ書き方は、最後だけをまとめない
        if isinstance(previous, _ast.If) and len(previous.body) == 1 and isinstance(previous.body[0], _ast.Return):
            continue
        first = _narapy_st_returned_bool(node.body)
        second = _narapy_st_returned_bool(node.orelse or block[index + 1:index + 2])
        if first is not None and second is not None and first != second:
            ctx.add(node, 'return_bool', suggestion=_narapy_st_suggest_return(node.test, first),
                    negated='' if first else 'yes')


def _narapy_st_check_return_bool(ctx):
    elifs = {
        id(n.orelse) for n in _ast.walk(ctx.tree)
        if isinstance(n, _ast.If) and _narapy_st_is_elif(n, n.orelse)
    }
    for node in _ast.walk(ctx.tree):
        blocks = [getattr(node, f, None) for f in ('body', 'orelse', 'finalbody')]
        for block in (b for b in blocks if isinstance(b, list) and id(b) not in elifs):
            _narapy_st_check_return_bool_block(ctx, block)


def _narapy_st_own_attributes(method):
    # メソッドが第 1 引数に作る属性の節
    args = method.args.posonlyargs + method.args.args
    if not args:
        return []
    found = [
        n for n in _narapy_cn_own_walk(method)
        if isinstance(n, _ast.Attribute) and isinstance(n.ctx, _ast.Store)
        and isinstance(n.value, _ast.Name) and n.value.id == args[0].arg
    ]
    return sorted(found, key=lambda n: (n.lineno, n.col_offset))


def _narapy_st_initializers(methods):
    # __init__ と、そこから self.reset() のようにたどれるメソッド
    by_name = {m.name: m for m in methods}
    pending, found = [n for n in (*_NARAPY_CN_INITIALIZERS, '__enter__') if n in by_name], set()
    while pending:
        name = pending.pop()
        if name in found:
            continue
        found.add(name)
        pending += [
            n.func.attr for n in _ast.walk(by_name[name])
            if isinstance(n, _ast.Call) and isinstance(n.func, _ast.Attribute) and n.func.attr in by_name
        ]
    return found


def _narapy_st_dynamic_class(cls, initializers):
    # 属性の作られ方を追えないクラス
    if cls.decorator_list or cls.keywords or any(
            not (isinstance(b, _ast.Name) and b.id == 'object') for b in cls.bases):
        return True
    for node in _ast.walk(cls):
        if isinstance(node, _ast.Name) and node.id in ('__slots__', 'setattr', 'vars'):
            return True
        if isinstance(node, _ast.Attribute) and node.attr in ('__dict__', '__setattr__'):
            return True
    # __init__ が self を外へ渡すと、そこで属性が作られるかもしれない
    return any(_narapy_st_passes_self(method) for method in initializers)


def _narapy_st_passes_self(method):
    owners = {id(n.value) for n in _ast.walk(method) if isinstance(n, _ast.Attribute)}
    first = (method.args.posonlyargs + method.args.args)[:1]
    return any(
        isinstance(n, _ast.Name) and first and n.id == first[0].arg and id(n) not in owners
        for n in _ast.walk(method))


def _narapy_st_check_class_attributes(ctx, cls):
    methods = [s for s in cls.body if isinstance(s, _NARAPY_ST_FUNCTIONS)]
    if not any(m.name == '__init__' for m in methods):
        return
    initializers = _narapy_st_initializers(methods)
    if _narapy_st_dynamic_class(cls, [m for m in methods if m.name in initializers]):
        return
    declared = {s.name for s in cls.body if isinstance(s, _NARAPY_RL_SCOPES)}
    declared |= {
        t.id for s in cls.body if isinstance(s, (_ast.Assign, _ast.AnnAssign))
        for t in _ast.walk(s) if isinstance(t, _ast.Name) and isinstance(t.ctx, _ast.Store)
    }
    for method in methods:
        # property の setter などが作る属性も、作られたものとして数える
        if method.name in initializers or method.decorator_list:
            declared |= {n.attr for n in _narapy_st_own_attributes(method)}
    for method in methods:
        if method.name in initializers or method.decorator_list:
            continue
        for node in _narapy_st_own_attributes(method):
            if node.attr not in declared:
                declared.add(node.attr)
                ctx.add(node, 'attribute_outside_init', name=node.attr, method=method.name)


def _narapy_st_check_attributes(ctx):
    for cls in _ast.walk(ctx.tree):
        if isinstance(cls, _ast.ClassDef):
            _narapy_st_check_class_attributes(ctx, cls)


_NARAPY_ST_CHECKS = (
    _narapy_st_check_confusing_name, _narapy_st_check_global, _narapy_st_check_depth,
    _narapy_st_check_loop_mutation, _narapy_st_check_missing_return, _narapy_st_check_duplicate,
    _narapy_st_check_range_len, _narapy_st_check_return_bool, _narapy_st_check_attributes,
)
