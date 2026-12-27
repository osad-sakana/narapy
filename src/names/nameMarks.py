import ast as _ast, builtins as _builtins, json as _json, re as _re

# 名前の下線を引く位置を求める。名前の一致ではなく、スコープに沿って解決した結果で決める。
#   mutable: 書き換えられる値（そのスコープで 2 回以上束縛される変数・引数・フィールド）→ 点線
#   function: def の名前と、それに解決される使用箇所 → 実線
#   module: import したモジュールと、from で読み込んだ名前（import 文と使用箇所） → 薄い下地
#   param: 関数の引数（定義と、本体で使う箇所。self / cls は除く） → 色の違う薄い下地
# 型が分からないもの・ほかで再束縛された名前には付けない（付けすぎるより、見逃す側に倒す）。

_NARAPY_PROPERTY_DECORATORS = {'property', 'cached_property', 'setter', 'getter', 'deleter'}
_NARAPY_MAX_RETRY = 8


class _NarapyScope:
    __slots__ = ('kind', 'parent', 'bindings', 'globals', 'nonlocals')

    def __init__(self, kind, parent):
        self.kind = kind
        self.parent = parent
        self.bindings = {}  # 名前 -> [(束縛の種類, 重み)]。種類は var / param / def / class / module
        self.globals = set()
        self.nonlocals = set()


class _NarapyClassInfo:
    __slots__ = ('methods', 'attrs')

    def __init__(self):
        self.methods = set()
        self.attrs = {}  # フィールド名 -> 束縛の重みの合計


def _narapy_decorator_name(node):
    if isinstance(node, _ast.Call):
        node = node.func
    if isinstance(node, _ast.Attribute):
        return node.attr
    return node.id if isinstance(node, _ast.Name) else ''


def _narapy_is_property(node):
    return any(_narapy_decorator_name(d) in _NARAPY_PROPERTY_DECORATORS for d in node.decorator_list)


def _narapy_declared_names(body):
    """この関数の中で global / nonlocal と宣言された名前（入れ子の関数・クラスの中は見ない）"""
    names_global, names_nonlocal = set(), set()
    stack = list(body)
    while stack:
        node = stack.pop()
        if isinstance(node, _ast.Global):
            names_global.update(node.names)
        elif isinstance(node, _ast.Nonlocal):
            names_nonlocal.update(node.names)
        elif not isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef, _ast.Lambda)):
            stack.extend(_ast.iter_child_nodes(node))
    return names_global, names_nonlocal


class _NarapyAnalysis:
    def __init__(self, tree):
        self.module = _NarapyScope('module', None)
        self.events = []        # (スコープ, 名前, 種類, 重み)
        self.uses = []          # (Name ノード, スコープ)
        self.defs = []          # (def のノード, スコープ)
        self.params = []        # (arg ノード, スコープ)
        self.attributes = []    # (Attribute ノード, スコープ, クラスの情報, 受け手の名前)
        self.class_infos = {}   # ClassDef ノード -> _NarapyClassInfo
        self.class_names = {}   # スコープ内のクラス名 -> ClassDef（(スコープ, 名前)）
        self.instance_of = {}   # (スコープ, 名前) -> ClassDef（1 回だけ Class() で作った変数）
        self.receivers = {}     # 関数のスコープ -> (受け手の名前, ClassDef)
        self.pending_instances = []  # (スコープ, 変数名, クラス名)
        self.star_import = False
        self.import_nodes = []  # Import / ImportFrom のノード
        self.visit(tree, self.module, None)
        self.settle()

    # --- 走査 ---
    def bind(self, scope, name, kind, weight=1):
        self.events.append((scope, name, kind, weight))

    def visit_children(self, node, scope, cls):
        for child in _ast.iter_child_nodes(node):
            self.visit(child, scope, cls)

    def visit(self, node, scope, cls):
        method = getattr(self, 'visit_' + type(node).__name__, None)
        if method is None:
            self.visit_children(node, scope, cls)
        else:
            method(node, scope, cls)

    def visit_Name(self, node, scope, cls):
        if isinstance(node.ctx, _ast.Store):
            self.bind(scope, node.id, 'var')
        elif isinstance(node.ctx, _ast.Del):
            self.bind(scope, node.id, 'var')
        self.uses.append((node, scope))

    def visit_AnnAssign(self, node, scope, cls):
        if node.value is None and isinstance(node.target, _ast.Name):
            self.uses.append((node.target, scope))
        else:
            self.visit(node.target, scope, cls)
            self.note_attribute_store(node.target, scope, cls, 1)
        self.visit(node.annotation, scope, cls)
        if node.value is not None:
            self.visit(node.value, scope, cls)
            self.note_instance(node.target, node.value, scope)

    def visit_Assign(self, node, scope, cls):
        for target in node.targets:
            self.visit(target, scope, cls)
            self.note_attribute_store(target, scope, cls, 1)
        self.visit(node.value, scope, cls)
        if len(node.targets) == 1:
            self.note_instance(node.targets[0], node.value, scope)

    def visit_AugAssign(self, node, scope, cls):
        if isinstance(node.target, _ast.Name):
            self.bind(scope, node.target.id, 'var', 2)
            self.uses.append((node.target, scope))
        else:
            self.visit(node.target, scope, cls)
            self.note_attribute_store(node.target, scope, cls, 2)
        self.visit(node.value, scope, cls)

    def visit_NamedExpr(self, node, scope, cls):
        target = scope
        while target.kind == 'comp' and target.parent is not None:
            target = target.parent
        self.bind(target, node.target.id, 'var')
        self.uses.append((node.target, target))
        self.visit(node.value, scope, cls)

    def visit_Import(self, node, scope, cls):
        self.import_nodes.append(node)
        for alias in node.names:
            self.bind(scope, (alias.asname or alias.name.split('.')[0]), 'module')

    def visit_ImportFrom(self, node, scope, cls):
        self.import_nodes.append(node)
        for alias in node.names:
            if alias.name == '*':
                self.star_import = True
            else:
                self.bind(scope, alias.asname or alias.name, 'module')

    def visit_ExceptHandler(self, node, scope, cls):
        if node.name:
            self.bind(scope, node.name, 'var')
        self.visit_children(node, scope, cls)

    def visit_MatchAs(self, node, scope, cls):
        if node.name:
            self.bind(scope, node.name, 'var')
        self.visit_children(node, scope, cls)

    def visit_MatchStar(self, node, scope, cls):
        if node.name:
            self.bind(scope, node.name, 'var')

    def visit_MatchMapping(self, node, scope, cls):
        if node.rest:
            self.bind(scope, node.rest, 'var')
        self.visit_children(node, scope, cls)

    def visit_Attribute(self, node, scope, cls):
        self.attributes.append((node, scope))
        self.visit_children(node, scope, cls)

    def visit_ClassDef(self, node, scope, cls):
        self.bind(scope, node.name, 'class')
        self.class_names[(scope, node.name)] = node
        for part in node.decorator_list + node.bases + [k.value for k in node.keywords]:
            self.visit(part, scope, cls)
        inner = _NarapyScope('class', scope)
        info = _NarapyClassInfo()
        self.class_infos[node] = info
        for stmt in node.body:
            if isinstance(stmt, (_ast.FunctionDef, _ast.AsyncFunctionDef)) and not _narapy_is_property(stmt):
                info.methods.add(stmt.name)
            for target in self.class_level_targets(stmt):
                info.attrs[target] = info.attrs.get(target, 0) + (2 if isinstance(stmt, _ast.AugAssign) else 1)
        for stmt in node.body:
            self.visit(stmt, inner, node)

    def class_level_targets(self, stmt):
        targets = []
        if isinstance(stmt, _ast.Assign):
            targets = stmt.targets
        elif isinstance(stmt, (_ast.AugAssign,)) or (isinstance(stmt, _ast.AnnAssign) and stmt.value is not None):
            targets = [stmt.target]
        return [t.id for t in targets if isinstance(t, _ast.Name)]

    def visit_function(self, node, scope, cls, is_lambda):
        args = node.args
        for default in args.defaults + [d for d in args.kw_defaults if d is not None]:
            self.visit(default, scope, cls)
        if not is_lambda:
            for decorator in node.decorator_list:
                self.visit(decorator, scope, cls)
            for arg in args.posonlyargs + args.args + args.kwonlyargs + [a for a in (args.vararg, args.kwarg) if a]:
                if arg.annotation is not None:
                    self.visit(arg.annotation, scope, cls)
            if node.returns is not None:
                self.visit(node.returns, scope, cls)
        inner = _NarapyScope('function', scope)
        inner.globals, inner.nonlocals = _narapy_declared_names([node.body] if is_lambda else node.body)
        all_args = args.posonlyargs + args.args + args.kwonlyargs + [a for a in (args.vararg, args.kwarg) if a]
        for arg in all_args:
            self.bind(inner, arg.arg, 'param')
            self.params.append((arg, inner))
        first = args.posonlyargs + args.args
        if cls is not None and first and not is_lambda and scope.kind == 'class' \
                and 'staticmethod' not in [_narapy_decorator_name(d) for d in node.decorator_list]:
            self.receivers[inner] = (first[0].arg, cls)
        if is_lambda:
            self.visit(node.body, inner, None)
        else:
            for stmt in node.body:
                self.visit(stmt, inner, None)

    def visit_FunctionDef(self, node, scope, cls):
        self.bind(scope, node.name, 'def')
        self.defs.append((node, scope))
        self.visit_function(node, scope, cls, False)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Lambda(self, node, scope, cls):
        self.visit_function(node, scope, cls, True)

    def visit_comprehension_scope(self, node, scope, cls):
        inner = _NarapyScope('comp', scope)
        for generator in node.generators:
            self.visit(generator.iter, inner, cls)
            self.visit(generator.target, inner, cls)
            for condition in generator.ifs:
                self.visit(condition, inner, cls)
        for part in ('elt', 'key', 'value'):
            child = getattr(node, part, None)
            if child is not None:
                self.visit(child, inner, cls)

    visit_ListComp = visit_SetComp = visit_DictComp = visit_GeneratorExp = visit_comprehension_scope

    # --- フィールドとインスタンス ---
    def note_attribute_store(self, target, scope, cls, weight):
        """`self.x = …` を、そのクラスのフィールドの束縛として数える"""
        if not (isinstance(target, _ast.Attribute) and isinstance(target.value, _ast.Name)):
            return
        receiver = self.receivers.get(scope)
        if receiver is None or receiver[0] != target.value.id:
            return
        info = self.class_infos.get(receiver[1])
        if info is not None:
            info.attrs[target.attr] = info.attrs.get(target.attr, 0) + weight

    def note_instance(self, target, value, scope):
        if isinstance(target, _ast.Name) and isinstance(value, _ast.Call) and isinstance(value.func, _ast.Name):
            self.pending_instances.append((scope, target.id, value.func.id))

    # --- 解決 ---
    def settle(self):
        for scope, name, kind, weight in self.events:
            if name not in scope.globals and name not in scope.nonlocals:
                scope.bindings.setdefault(name, []).append((kind, weight))
        for scope, name, kind, weight in self.events:
            if name in scope.globals:
                self.module.bindings.setdefault(name, []).append((kind, weight))
            elif name in scope.nonlocals:
                owner = self.nonlocal_owner(scope, name) or scope
                owner.bindings.setdefault(name, []).append((kind, weight))
        for scope, name, class_name in self.pending_instances:
            home = self.lookup(scope, name)
            klass = self.lookup(scope, class_name)
            if home is None or klass is None or len(home.bindings.get(name, [])) != 1:
                continue
            decl = self.class_names.get((klass, class_name))
            if decl is not None and len(klass.bindings.get(class_name, [])) == 1:
                self.instance_of[(home, name)] = decl

    def nonlocal_owner(self, scope, name):
        outer = scope.parent
        while outer is not None:
            if outer.kind == 'function' and name in outer.bindings:
                return outer
            outer = outer.parent
        return None

    def lookup(self, scope, name):
        if name in scope.globals:
            return self.module
        if name in scope.nonlocals:
            return self.nonlocal_owner(scope, name)
        current = scope
        while current is not None:
            if (current.kind != 'class' or current is scope) and name in current.bindings:
                return current
            current = current.parent
        return None

    def classify(self, scope, name, node=None):
        kinds = scope.bindings.get(name, [])
        if not kinds:
            return None
        if all(kind == 'module' for kind, _ in kinds):
            return 'module'
        if any(kind in ('def', 'class', 'module') for kind, _ in kinds):
            if len(kinds) == 1 and kinds[0][0] == 'def' and not (node is not None and _narapy_is_property(node)):
                return 'function'
            return None
        return 'mutable' if sum(weight for _, weight in kinds) >= 2 else None


def _narapy_utf16_col(line, byte_offset):
    # ast の col_offset は UTF-8 のバイト位置。Monaco は UTF-16 の文字位置（1 始まり）なので変換する
    prefix = line.encode('utf-8')[:byte_offset].decode('utf-8', 'ignore')
    return len(prefix.encode('utf-16-le')) // 2 + 1


def _narapy_is_builtin_function(name):
    # print / len / range / int など、組み込みの呼び出せるもの（例外クラスと、_ で始まる名前は除く）
    value = getattr(_builtins, name, None)
    # デコレータとして使う property / staticmethod / classmethod は、関数呼び出しではないので除く
    if name.startswith('_') or name in ('property', 'staticmethod', 'classmethod') or not callable(value):
        return False
    return not (isinstance(value, type) and issubclass(value, BaseException))


def _narapy_collect(tree, lines):
    analysis = _NarapyAnalysis(tree)
    marks = []

    def add(line_no, col, end_col, kind):
        marks.append({'line': line_no, 'col': col, 'endCol': end_col, 'kind': kind})

    for node, scope in analysis.uses:
        home = analysis.lookup(scope, node.id)
        kind = analysis.classify(home, node.id) if home is not None else None
        # どこにも束縛されていない名前は、組み込み関数なら実線（import * があるときは上書きされうるので付けない）
        if home is None and isinstance(node.ctx, _ast.Load) and not analysis.star_import \
                and _narapy_is_builtin_function(node.id):
            kind = 'function'
        if kind is not None:
            line = lines[node.lineno - 1]
            add(node.lineno, _narapy_utf16_col(line, node.col_offset), _narapy_utf16_col(line, node.end_col_offset), kind)
    for arg, scope in analysis.params:
        if analysis.classify(scope, arg.arg) == 'mutable':
            line = lines[arg.lineno - 1]
            start = _narapy_utf16_col(line, arg.col_offset)
            add(arg.lineno, start, start + len(arg.arg.encode('utf-16-le')) // 2, 'mutable')
    for node, scope in analysis.defs:
        home = analysis.lookup(scope, node.name)
        if home is None or analysis.classify(home, node.name, node) != 'function':
            continue
        line = lines[node.lineno - 1]
        start = len(line.encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore'))
        found = _re.compile(r'(?:async\s+)?def\s+(' + _re.escape(node.name) + r')').match(line, start)
        if found is not None:
            begin = len(line[:found.start(1)].encode('utf-16-le')) // 2 + 1
            add(node.lineno, begin, begin + len(node.name.encode('utf-16-le')) // 2, 'function')
    marks.extend(_narapy_attribute_marks(analysis, lines))
    marks.extend(_narapy_import_marks(analysis, lines))
    marks.extend(_narapy_param_marks(analysis, lines))
    marks.sort(key=lambda m: (m['line'], m['col']))
    return marks


def _narapy_import_marks(analysis, lines):
    """import 文に書かれたモジュール名と、読み込む名前（別名を含む）"""
    marks = []

    def add(line_no, start, end):
        line = lines[line_no - 1]
        marks.append({'line': line_no, 'col': len(line[:start].encode('utf-16-le')) // 2 + 1,
                      'endCol': len(line[:end].encode('utf-16-le')) // 2 + 1, 'kind': 'module'})

    def char_index(line_no, byte_offset):
        return len(lines[line_no - 1].encode('utf-8')[:byte_offset].decode('utf-8', 'ignore'))

    for node in analysis.import_nodes:
        if isinstance(node, _ast.ImportFrom):
            found = _re.compile(r'from[\s.]*([^\s.(][^\s(]*)(?=\s+import\b)').match(
                lines[node.lineno - 1], char_index(node.lineno, node.col_offset))
            if found is not None:
                add(node.lineno, found.start(1), found.end(1))
        for alias in node.names:
            if alias.name == '*':
                continue
            line = lines[alias.lineno - 1]
            start = char_index(alias.lineno, alias.col_offset)
            # 「名前」か「名前 as 別名」
            found = _re.compile(r'([\w.]+)(?:\s+as\s+(\w+))?').match(line, start)
            if found is not None:
                for group in (1, 2):
                    if found.group(group):
                        add(alias.lineno, found.start(group), found.end(group))
    return marks


def _narapy_param_marks(analysis, lines):
    marks = []

    def add(node, name):
        line = lines[node.lineno - 1]
        col = _narapy_utf16_col(line, node.col_offset)
        # arg ノードの終わりは型注釈まで含むので、名前の長さで決める
        marks.append({'line': node.lineno, 'col': col, 'endCol': col + len(name.encode('utf-16-le')) // 2, 'kind': 'param'})

    for arg, _ in analysis.params:
        if arg.arg not in ('self', 'cls'):
            add(arg, arg.arg)
    for node, scope in analysis.uses:
        home = analysis.lookup(scope, node.id)
        if node.id not in ('self', 'cls') and home is not None \
                and any(kind == 'param' for kind, _ in home.bindings.get(node.id, [])):
            add(node, node.id)
    return marks


def _narapy_attribute_info(analysis, node, scope):
    """`受け手.名前` の受け手が、self か、1 回だけ Class() で作った変数なら、そのクラスの情報を返す"""
    if not isinstance(node.value, _ast.Name):
        return None
    name = node.value.id
    receiver = None
    current = scope
    while current is not None and receiver is None:
        if current in analysis.receivers and analysis.receivers[current][0] == name:
            receiver = analysis.receivers[current][1]
        if current.kind == 'function':
            break
        current = current.parent
    if receiver is not None:
        home = analysis.lookup(scope, name)
        if home is not None and len(home.bindings.get(name, [])) == 1:
            return analysis.class_infos.get(receiver)
        return None
    home = analysis.lookup(scope, name)
    decl = analysis.instance_of.get((home, name)) if home is not None else None
    return analysis.class_infos.get(decl) if decl is not None else None


def _narapy_attribute_marks(analysis, lines):
    marks = []
    for node, scope in analysis.attributes:
        info = _narapy_attribute_info(analysis, node, scope)
        if info is None:
            continue
        if node.attr in info.attrs:
            kind = 'mutable' if info.attrs[node.attr] >= 2 else None
        elif node.attr in info.methods:
            kind = 'function'
        else:
            kind = None
        if kind is None or node.end_lineno != node.lineno:
            continue
        line = lines[node.end_lineno - 1]
        end = _narapy_utf16_col(line, node.end_col_offset)
        marks.append({'line': node.end_lineno, 'col': end - len(node.attr.encode('utf-16-le')) // 2, 'endCol': end, 'kind': kind})
    return marks


def _narapy_name_marks(source):
    lines = source.replace('\r\n', '\n').replace('\r', '\n').split('\n')
    end = len(lines)
    for _ in range(_NARAPY_MAX_RETRY):
        try:
            tree = _ast.parse('\n'.join(lines[:end]))
        except SyntaxError as error:
            # 書きかけの行があっても、エラーより前の読める範囲で返す
            end = min((error.lineno or end) - 1, end - 1)
            if end <= 0:
                break
            continue
        except (ValueError, RecursionError, MemoryError):
            break
        except Exception:
            return _json.dumps({'status': 'failed'})
        try:
            return _json.dumps({'status': 'ok', 'marks': _narapy_collect(tree, lines)})
        except Exception:
            return _json.dumps({'status': 'failed'})
    return _json.dumps({'status': 'syntax_error'})
