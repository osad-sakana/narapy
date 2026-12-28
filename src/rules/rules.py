import ast as _ast, json as _json, re as _re, sys as _sys

# Narapy 規則（Python では動くが、みんなが守っている書き方の約束）の検査と、
# 入力中の診断（diagnose.py）への合流。infer.py / naming.py / certain.py を使う。
# 日本語の文言は TS 側で付ける。ここは規則の種類・名前・位置だけを返す。
# 違反があると実行できないので、確定できないときは指摘しない。

_NARAPY_RL_CONSTANT = _re.compile(r'[A-Z][A-Z0-9_]+')
# 「_」で始まるが、外から使ってよい名前（namedtuple と Enum）
_NARAPY_RL_NAMEDTUPLE = ('_replace', '_asdict', '_fields', '_make', '_field_defaults', '_value_', '_name_', '_exit')
_NARAPY_RL_HINTS = ('int', 'float', 'str', 'bool', 'list', 'dict', 'set', 'tuple')
_NARAPY_RL_SCOPES = (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef)


class _NarapyRlContext:
    def __init__(self, tree, lines):
        self.tree, self.lines, self.found = tree, lines, []
        self.bindings = _narapy_ty_bindings(tree)
        self.types = _narapy_ty_types(self.bindings)
        self.imported = {
            (n.asname or n.name).split('.')[0] for n in _ast.walk(tree) if isinstance(n, _ast.alias)
        }
        # 各ノードがどの def / class の直下にあるか（モジュール直下は None）
        self.scope_of = {}
        self._map_scopes(tree, None)
        self.all_names = set(self.bindings)
        self.first_store = {}
        for node in _ast.walk(tree):
            if isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Store):
                self.first_store.setdefault(node.id, (node, self.scope_of.get(id(node))))

    def _map_scopes(self, node, scope):
        for child in _ast.iter_child_nodes(node):
            self.scope_of[id(child)] = scope
            self._map_scopes(child, child if isinstance(child, _NARAPY_RL_SCOPES) else scope)

    def add(self, node, code, severity='error', **params):
        line_no, start, end = _narapy_dg_node_span(node, self.lines)
        # def / class は本体まで含むので、波線は名前の行だけにする
        if isinstance(node, (*_NARAPY_RL_SCOPES, _ast.ExceptHandler)):
            line_no, line = _narapy_dg_line(self.lines, node.lineno)
            end = _narapy_dg_utf16_col(line, len(line.rstrip()))
        self.found.append({
            'kind': 'rule', 'severity': severity, 'line': line_no, 'col': start,
            'endLine': line_no, 'endCol': max(end, start + 1), 'code': code, 'params': params,
        })


def _narapy_rl_stored_names(statement):
    if isinstance(statement, _ast.AnnAssign) and statement.value is None:
        return
    stack = [statement]
    while stack:
        node = stack.pop()
        if isinstance(node, (_ast.stmt, _ast.excepthandler, _ast.match_case)) and node is not statement:
            continue
        if isinstance(node, (*_NARAPY_RL_SCOPES, _ast.Lambda, _ast.ListComp, _ast.SetComp,
                             _ast.DictComp, _ast.GeneratorExp)):
            continue
        if isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Store):
            yield node
        stack.extend(_ast.iter_child_nodes(node))


def _narapy_rl_leaves(body):
    if body and isinstance(body[-1], (_ast.With, _ast.AsyncWith)):
        return _narapy_rl_leaves(body[-1].body)
    return bool(body) and isinstance(body[-1], (_ast.Return, _ast.Raise, _ast.Break, _ast.Continue))


def _narapy_rl_merge(bound, results):
    # 分岐の後で確実に代入されているのは、先へ進むすべての分岐で代入した名前だけ
    remaining = [result for body, result in results if not _narapy_rl_leaves(body)]
    return bound.union(frozenset.intersection(*remaining)) if remaining else bound


def _narapy_rl_reassign_block(ctx, body, bound, outer):
    # bound はここまでに必ず代入された定数
    for statement in body:
        for node in _narapy_rl_stored_names(statement):
            if not _NARAPY_RL_CONSTANT.fullmatch(node.id):
                continue
            if node.id in bound or node.id in outer:
                ctx.add(node, 'const_reassign', name=node.id)
            bound = bound | {node.id}
        if isinstance(statement, _NARAPY_RL_SCOPES):
            continue

        def run(block, start=bound):
            return block, _narapy_rl_reassign_block(ctx, block, start, outer)

        if isinstance(statement, _ast.If):
            bound = _narapy_rl_merge(bound, [run(statement.body), run(statement.orelse)])
        elif isinstance(statement, _ast.Match):
            bound = _narapy_rl_merge(bound, [run(case.body) for case in statement.cases] + [([], bound)])
        elif isinstance(statement, _ast.Try):
            results = [run(statement.body + statement.orelse), *[run(h.body) for h in statement.handlers]]
            bound = run(statement.finalbody, _narapy_rl_merge(bound, results))[1]
        elif isinstance(statement, (_ast.With, _ast.AsyncWith)):
            bound = run(statement.body)[1]
        elif isinstance(statement, (_ast.For, _ast.AsyncFor, _ast.While)):
            # ループは 1 回も回らないことがある
            run(statement.body)
            run(statement.orelse)
    return bound


def _narapy_rl_check_reassign(ctx):
    module = _narapy_rl_reassign_block(ctx, ctx.tree.body, frozenset(), frozenset())
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _NARAPY_RL_SCOPES):
            # global 宣言した定数への代入は、モジュールの定数の再代入
            declared = {n for s in _ast.walk(node) if isinstance(s, _ast.Global) for n in s.names}
            _narapy_rl_reassign_block(ctx, node.body, frozenset(), module & declared)


def _narapy_rl_check_const_mutation(ctx):
    local = {
        n.id for n in _ast.walk(ctx.tree)
        if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Store) and ctx.scope_of.get(id(n)) is not None
    } | {n.arg for n in _ast.walk(ctx.tree) if isinstance(n, _ast.arg)}

    def is_constant(node):
        return isinstance(node, _ast.Name) and _NARAPY_RL_CONSTANT.fullmatch(node.id) \
            and node.id not in local and ctx.types.get(node.id) in _NARAPY_TY_MUTATORS

    for node in _ast.walk(ctx.tree):
        mutator = _narapy_ty_mutator_of(node)
        if mutator and is_constant(node.func.value):
            kind = ctx.types[mutator[0]]
            if mutator[1] in _NARAPY_TY_MUTATORS[kind] or mutator[1] in ('pop', 'popitem', 'setdefault'):
                ctx.add(node, 'const_mutate', name=mutator[0])
        elif isinstance(node, _ast.Subscript) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            # GRID[0][1] = 5 も GRID の中身の変更
            root = node.value
            while isinstance(root, _ast.Subscript):
                root = root.value
            if is_constant(root):
                ctx.add(node, 'const_mutate', name=root.id)


def _narapy_rl_members(cls):
    names = {s.name for s in cls.body if isinstance(s, _NARAPY_RL_SCOPES)}
    # 第 1 引数（self / cls など）と、このクラスで作ったオブジェクトを入れた変数
    own = {'self', 'cls', cls.name}
    own |= {s.args.args[0].arg for s in cls.body
            if isinstance(s, (_ast.FunctionDef, _ast.AsyncFunctionDef)) and s.args.args}
    for node in _ast.walk(cls):
        if isinstance(node, _ast.Assign) and isinstance(node.value, _ast.Call):
            func = node.value.func
            made = isinstance(func, _ast.Name) and func.id in ('cls', cls.name) \
                or isinstance(func, _ast.Attribute) and func.attr == '__new__'
            if made:
                own |= {t.id for t in node.targets if isinstance(t, _ast.Name)}
    for node in _ast.walk(cls):
        # enemy._hp = 0 のような、ほかのオブジェクトへの代入は自分のメンバではない
        if isinstance(node, _ast.Attribute) and isinstance(node.ctx, _ast.Store) \
                and isinstance(node.value, _ast.Name) and node.value.id in own:
            names.add(node.attr)
        elif isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Store):
            names.add(node.id)
    return names


def _narapy_rl_family_members(cls, classes, seen=()):
    # 親クラスも含むメンバ。ファイル外の親があって分からないときは None
    members = _narapy_rl_members(cls)
    for base in cls.bases:
        name = base.id if isinstance(base, _ast.Name) else None
        if name == 'object':
            continue
        if name not in classes or name in seen:
            return None
        inherited = _narapy_rl_family_members(classes[name], classes, (*seen, name))
        if inherited is None:
            return None
        members |= inherited
    return members


def _narapy_rl_check_private(ctx):
    allowed = set()
    classes = {n.name: n for n in _ast.walk(ctx.tree) if isinstance(n, _ast.ClassDef)}
    for cls in _ast.walk(ctx.tree):
        if isinstance(cls, _ast.ClassDef):
            members = _narapy_rl_family_members(cls, classes)
            allowed |= {
                id(n) for n in _ast.walk(cls)
                if isinstance(n, _ast.Attribute) and (members is None or n.attr in members)
            }
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.ImportFrom):
            for alias in node.names:
                if alias.name.startswith('_') and not (alias.name.startswith('__') and alias.name.endswith('__')):
                    ctx.add(alias, 'private_import', name=alias.name, module=node.module or '.')
        if not isinstance(node, _ast.Attribute) or not node.attr.startswith('_') or (node.attr.startswith('__') and node.attr.endswith('__')) \
                or node.attr in _NARAPY_RL_NAMEDTUPLE or id(node) in allowed:
            continue
        owner = node.value
        if isinstance(owner, _ast.Name) and owner.id in ('self', 'cls'):
            continue
        if isinstance(owner, _ast.Call) and isinstance(owner.func, _ast.Name) and owner.func.id == 'super':
            continue
        ctx.add(node, 'private_access', name=node.attr, owner=owner.id if isinstance(owner, _ast.Name) else '')


def _narapy_rl_hint_types(annotation):
    # ヒントが許す型の集合。判断できないヒントは None
    if isinstance(annotation, _ast.Constant) and annotation.value is None:
        return {'NoneType'}
    if isinstance(annotation, _ast.BinOp) and isinstance(annotation.op, _ast.BitOr):
        left, right = _narapy_rl_hint_types(annotation.left), _narapy_rl_hint_types(annotation.right)
        return None if left is None or right is None else left | right
    base = annotation.value if isinstance(annotation, _ast.Subscript) else annotation
    name = base.id if isinstance(base, _ast.Name) else None
    if name == 'Optional' and isinstance(annotation, _ast.Subscript):
        inner = _narapy_rl_hint_types(annotation.slice)
        return None if inner is None else inner | {'NoneType'}
    if name not in _NARAPY_RL_HINTS:
        return None
    return {name} | ({'int', 'bool'} if name == 'float' else {'bool'} if name == 'int' else set())


def _narapy_rl_check_value(ctx, name, annotation, value, where):
    expected = _narapy_rl_hint_types(annotation)
    actual = None if value is None else _narapy_ty_infer(value, ctx.types)
    # ... は「あとで書く」の印
    if expected is None or actual is None or actual == 'ellipsis' or actual in expected:
        return
    ctx.add(value, 'type_hint', name=name, where=where, actual=actual,
            expected=_ast.unparse(annotation))


def _narapy_rl_check_hints(ctx):
    hints = {}
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.AnnAssign) and isinstance(node.target, _ast.Name):
            hints[(id(ctx.scope_of.get(id(node))), node.target.id)] = node.annotation
            _narapy_rl_check_value(ctx, node.target.id, node.annotation, node.value, 'variable')
        elif isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            args = node.args.posonlyargs + node.args.args
            defaults = list(zip(args[len(args) - len(node.args.defaults):], node.args.defaults))
            defaults += list(zip(node.args.kwonlyargs, node.args.kw_defaults))
            for arg, default in defaults:
                is_none = isinstance(default, _ast.Constant) and default.value is None
                if arg.annotation is not None and default is not None and not is_none:
                    _narapy_rl_check_value(ctx, arg.arg, arg.annotation, default, 'argument')
            for ret in (_narapy_nm_returns(node) or []) if node.returns else []:
                _narapy_rl_check_value(ctx, node.name, node.returns, ret.value, 'return')
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.Assign):
            for target in node.targets:
                if isinstance(target, _ast.Name):
                    hint = hints.get((id(ctx.scope_of.get(id(node))), target.id))
                    if hint is not None:
                        _narapy_rl_check_value(ctx, target.id, hint, node.value, 'variable')


def _narapy_rl_is_mutable_display(node):
    if isinstance(node, (_ast.List, _ast.Dict, _ast.Set, _ast.ListComp, _ast.DictComp, _ast.SetComp)):
        return True
    return isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id in ('list', 'dict', 'set')


def _narapy_rl_check_attribute_none(ctx, node):
    # self.items = self.items.append(1)
    value, targets = node.value, node.targets if isinstance(node, _ast.Assign) else [node.target]
    if not (isinstance(value, _ast.Call) and isinstance(value.func, _ast.Attribute)
            and value.func.attr in ('append', 'extend', 'insert', 'sort', 'reverse')
            and isinstance(value.func.value, _ast.Attribute)):
        return
    owner = _ast.unparse(value.func.value)
    if not any(isinstance(t, _ast.Attribute) and _ast.unparse(t) == owner for t in targets):
        return
    # 自作クラスの insert などは値を返すので、その属性がほかでは list だけのときに限る
    others = [
        n.value for n in _ast.walk(ctx.tree)
        if isinstance(n, (_ast.Assign, _ast.AnnAssign)) and n is not node and n.value is not None
        and any(_ast.unparse(t) == owner for t in (n.targets if isinstance(n, _ast.Assign) else [n.target]))
    ]
    if others and all(_narapy_ty_infer(v, ctx.types) == 'list' for v in others):
        ctx.add(value, 'assign_none', name=owner, method=value.func.attr)


def _narapy_rl_check_statements(ctx):
    for node in _ast.walk(ctx.tree):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.Lambda)):
            args = node.args.posonlyargs + node.args.args
            pairs = list(zip(args[len(args) - len(node.args.defaults):], node.args.defaults))
            for arg, default in pairs + list(zip(node.args.kwonlyargs, node.args.kw_defaults)):
                if default is not None and _narapy_rl_is_mutable_display(default):
                    ctx.add(default, 'mutable_default', name=arg.arg)
        elif isinstance(node, (_ast.Assign, _ast.AnnAssign)) and node.value is not None:
            mutator = _narapy_ty_mutator_of(node.value)
            if mutator and mutator[1] in _NARAPY_TY_MUTATORS.get(ctx.types.get(mutator[0]), ()):
                ctx.add(node.value, 'assign_none', name=mutator[0], method=mutator[1])
            _narapy_rl_check_attribute_none(ctx, node)
        elif isinstance(node, _ast.ImportFrom) and any(a.name == '*' for a in node.names):
            ctx.add(node, 'star_import', module=node.module or '.')
        elif isinstance(node, _ast.ExceptHandler) and node.type is None:
            ctx.add(node, 'bare_except')
        elif isinstance(node, _ast.Compare):
            _narapy_rl_check_compare(ctx, node)


def _narapy_rl_check_compare(ctx, node):
    operands = [node.left, *node.comparators]
    for i, op in enumerate(node.ops):
        if not isinstance(op, (_ast.Eq, _ast.NotEq)):
            continue
        left, right = operands[i], operands[i + 1]
        for literal, other in ((right, left), (left, right)):
            if isinstance(literal, _ast.Constant) and (literal.value is None or isinstance(literal.value, bool)):
                negated = isinstance(op, _ast.NotEq)
                if literal.value is None:
                    fixed = _ast.Compare(other, [_ast.IsNot() if negated else _ast.Is()], [literal])
                else:
                    fixed = other if literal.value != negated else _ast.UnaryOp(_ast.Not(), other)
                # 式から組み立てて、かっこが必要な所を保つ。長い式は提案を出さない
                better = _ast.unparse(fixed)
                # a == b == False のような連ねた比較は、直すと意味が変わりうる
                better = better if len(better) <= 40 and len(node.ops) == 1 else ''
                ctx.add(node, 'compare_literal', value=repr(literal.value),
                        op='!=' if negated else '==', suggestion=better)
                break


def _narapy_rl_check_lines(ctx):
    # 1 行に複数の文（提案）
    seen = set()
    for node in _ast.walk(ctx.tree):
        blocks = [getattr(node, field, None) for field in ('body', 'orelse', 'finalbody')]
        for block in blocks:
            if not isinstance(block, list) or not block or not isinstance(block[0], _ast.stmt):
                continue
            previous = node if isinstance(node, _ast.stmt) else None
            for statement in block:
                same_line = previous is not None and (
                    statement.lineno == (previous.lineno if previous is node else previous.end_lineno))
                if same_line and statement.lineno not in seen:
                    seen.add(statement.lineno)
                    ctx.add(statement, 'multi_statement', severity='warning')
                previous = statement


def _narapy_rl_check_filename(ctx, path):
    name = path.rsplit('/', 1)[-1].removesuffix('.py')
    # test.py は演習で使うので除く
    if name in _sys.stdlib_module_names and name != 'test':
        line = ctx.lines[0] if ctx.lines else ''
        ctx.found.append({
            'kind': 'rule', 'severity': 'error', 'line': 1, 'col': 1, 'endLine': 1,
            'endCol': max(_narapy_dg_utf16_col(line, len(line)), 2),
            'code': 'stdlib_filename', 'params': {'name': name},
        })


def _narapy_rl_check(tree, lines, path):
    ctx = _NarapyRlContext(tree, lines)
    checks = (
        _narapy_rl_check_reassign, _narapy_rl_check_const_mutation, _narapy_rl_check_private,
        _narapy_rl_check_hints, _narapy_rl_check_statements, _narapy_rl_check_lines,
        _narapy_nm_check_case, _narapy_nm_check_shadow, _narapy_nm_check_dunder, _narapy_nm_check_bool,
        lambda c: _narapy_rl_check_filename(c, path),
    )
    failed = []
    for check in checks:
        # 1 つの検査が失敗しても、ほかの検査と文法の診断は残す
        try:
            check(ctx)
        except Exception as error:
            failed.append(f'{check.__name__}: {error!r}')
    return ctx.found, failed


def _narapy_rl_runtime(tree, lines, failed):
    try:
        found = _narapy_ce_find(tree)
    except Exception as error:
        failed.append(f'certain: {error!r}')
        return []
    if found is None:
        return []
    node, code, error_type, params = found
    line_no, start, end = _narapy_dg_node_span(node, lines)
    return [{
        'kind': 'runtime_error', 'severity': 'error', 'line': line_no, 'col': start,
        'endLine': line_no, 'endCol': end, 'code': code, 'errorType': error_type, 'params': params,
    }]


def _narapy_check_source(source, rules_on, path):
    result = _json.loads(_narapy_diagnose(source))
    if result['status'] != 'ok' or any(d['kind'] == 'syntax' for d in result['diagnostics']):
        return _json.dumps(result)
    try:
        normalized = source.replace('\r\n', '\n').replace('\r', '\n')
        tree = _ast.parse(normalized)
        lines = normalized.split('\n')
    except Exception:
        return _json.dumps(result)
    failed = []
    found = result['diagnostics'] + _narapy_rl_runtime(tree, lines, failed)
    if rules_on:
        try:
            rule_found, rule_failed = _narapy_rl_check(tree, lines, path)
            found += rule_found
            failed += rule_failed
        except Exception as error:
            failed.append(f'rules: {error!r}')
    # 件数の上限で切るときに、実行を止める問題が警告に押し出されないようにする
    found.sort(key=lambda d: (d['severity'] != 'error', d['line'], d['col']))
    found = found[:_NARAPY_DG_MAX_DIAGNOSTICS]
    found.sort(key=lambda d: (d['line'], d['col']))
    # failed は画面では使わず、テストで検査の故障に気づくためのもの
    return _json.dumps({'status': 'ok', 'diagnostics': found, 'failed': failed})
