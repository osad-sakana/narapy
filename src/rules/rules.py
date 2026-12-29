import ast as _ast, json as _json, sys as _sys

# Narapy 規則（Python では動くが、みんなが守っている書き方の約束）の検査と、
# 入力中の診断（diagnose.py）への合流。infer.py / naming.py / certain.py / constants.py / hints.py /
# structure.py / suggest.py を使う。
# 日本語の文言は TS 側で付ける。ここは規則の種類・名前・位置だけを返す。
# 違反があると実行できないので、確定できないときは指摘しない。

# 「_」で始まるが、外から使ってよい名前（namedtuple と Enum）
_NARAPY_RL_NAMEDTUPLE = ('_replace', '_asdict', '_fields', '_make', '_field_defaults', '_value_', '_name_', '_exit')
_NARAPY_RL_SCOPES = (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef)
_NARAPY_RL_CONTAINERS = ('deque', 'defaultdict', 'Counter', 'OrderedDict')


class _NarapyRlContext:
    def __init__(self, tree, lines, path='', files=None):
        self.tree, self.lines, self.found = tree, lines, []
        # files はエクスプローラー上の .py（パス → 中身）
        self.path, self.files = path, files or {}
        self.bindings = _narapy_ty_bindings(tree)
        self.types = _narapy_ty_types(self.bindings)
        self.imported = {
            (n.asname or n.name).split('.')[0] for n in _ast.walk(tree) if isinstance(n, _ast.alias)
        }
        # 各ノードがどの def / class の直下にあるか（モジュール直下は None）
        self.scope_of = {}
        self._map_scopes(tree, None)
        self.containers = {
            a.name for n in _ast.walk(tree) if isinstance(n, _ast.ImportFrom) and n.module == 'collections'
            for a in n.names if a.name in _NARAPY_RL_CONTAINERS and not a.asname
        }
        # 直し方の名前の案がぶつからないようにする。変数は変数と、属性は属性やメソッドと比べる
        self.all_names = set(self.bindings)
        self.attribute_names = {n.attr for n in _ast.walk(tree) if isinstance(n, _ast.Attribute)}
        self.attribute_names |= {n.name for n in _ast.walk(tree) if isinstance(n, _NARAPY_RL_SCOPES)}
        self.attribute_names |= {
            n.id for n in _ast.walk(tree) if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Store)
            and isinstance(self.scope_of.get(id(n)), _ast.ClassDef)
        }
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


def _narapy_rl_is_mutable_display(node, containers):
    if isinstance(node, (_ast.List, _ast.Dict, _ast.Set, _ast.ListComp, _ast.DictComp, _ast.SetComp)):
        return True
    if isinstance(node, _ast.BinOp) and isinstance(node.op, _ast.Mult):
        return isinstance(node.left, _ast.List) or isinstance(node.right, _ast.List)
    if not isinstance(node, _ast.Call):
        return False
    func = node.func
    if isinstance(func, _ast.Attribute):
        return isinstance(func.value, _ast.Name) and func.value.id == 'collections' \
            and func.attr in _NARAPY_RL_CONTAINERS
    if not isinstance(func, _ast.Name):
        return False
    return func.id in ('list', 'dict', 'set') or func.id in containers


def _narapy_rl_check_result_none(ctx, node):
    # words = input().split().sort() のような、式の結果の list を並べ替えた値の代入
    value = node.value
    if isinstance(value, _ast.Call) and isinstance(value.func, _ast.Attribute) \
            and not isinstance(value.func.value, (_ast.Name, _ast.Attribute)) \
            and value.func.attr in _NARAPY_TY_MUTATORS['list'] \
            and _narapy_ty_infer(value.func.value, ctx.types) == 'list':
        ctx.add(value, 'assign_none', name=_ast.unparse(value.func.value), method=value.func.attr)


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


def _narapy_rl_module_file(ctx, node):
    # from X import * が読むプロジェクト内のファイル。ライブラリや見つからないものは None
    parts = node.module.split('.') if node.module else []
    if node.level:
        folders = ctx.path.split('/')[:-1]
        if node.level > len(folders):
            return None
        parts = folders[:len(folders) - (node.level - 1)] + parts
    elif parts[0] in _sys.stdlib_module_names:
        return None
    base = '/'.join(parts)
    candidates = (f'{base}/__init__.py', f'{base}.py') if base else ('__init__.py',)
    return next((name for name in candidates if name in ctx.files), None)


def _narapy_rl_is_constant_statement(statement):
    if isinstance(statement, _ast.Import):
        return True
    if isinstance(statement, _ast.ImportFrom):
        return all(a.name != '*' for a in statement.names)
    if isinstance(statement, _ast.Expr):
        return isinstance(statement.value, _ast.Constant)
    if isinstance(statement, _ast.Assign):
        targets = statement.targets
    elif isinstance(statement, _ast.AnnAssign):
        targets = [statement.target]
    else:
        return False
    names = [e for t in targets for e in (t.elts if isinstance(t, (_ast.Tuple, _ast.List)) else [t])]
    names = [n.value if isinstance(n, _ast.Starred) else n for n in names]
    return all(isinstance(n, _ast.Name) and (n.id == '__all__' or _narapy_nm_is_upper(n.id)) for n in names)


def _narapy_rl_check_star(ctx, node):
    module = '.' * node.level + (node.module or '')
    file = _narapy_rl_module_file(ctx, node)
    if file is None:
        ctx.add(node, 'star_import', module=module)
        return
    try:
        body = _ast.parse(ctx.files[file]).body
    except (SyntaxError, ValueError, MemoryError, RecursionError):
        ctx.add(node, 'star_import', module=module)
        return
    other = next((s for s in body if not _narapy_rl_is_constant_statement(s)), None)
    if other is not None:
        ctx.add(node, 'star_import', module=module, file=file, line=str(other.lineno))


def _narapy_rl_check_statements(ctx):
    for node in _ast.walk(ctx.tree):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.Lambda)):
            args = node.args.posonlyargs + node.args.args
            pairs = list(zip(args[len(args) - len(node.args.defaults):], node.args.defaults))
            for arg, default in pairs + list(zip(node.args.kwonlyargs, node.args.kw_defaults)):
                if default is not None and _narapy_rl_is_mutable_display(default, ctx.containers):
                    ctx.add(default, 'mutable_default', name=arg.arg)
        elif isinstance(node, (_ast.Assign, _ast.AnnAssign)) and node.value is not None:
            mutator = _narapy_ty_mutator_of(node.value)
            if mutator and mutator[1] in _NARAPY_TY_MUTATORS.get(ctx.types.get(mutator[0]), ()):
                ctx.add(node.value, 'assign_none', name=mutator[0], method=mutator[1])
            _narapy_rl_check_attribute_none(ctx, node)
            _narapy_rl_check_result_none(ctx, node)
        elif isinstance(node, _ast.ImportFrom) and any(a.name == '*' for a in node.names):
            _narapy_rl_check_star(ctx, node)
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
            previous = None
            for statement in block:
                # ブロックの最初の文は、同じ行の前に「if x:」や「else:」などがあれば 2 つ目
                same_line = statement.lineno == previous.end_lineno if previous else \
                    bool(_narapy_rl_before(ctx, statement).strip())
                if same_line and statement.lineno not in seen:
                    seen.add(statement.lineno)
                    ctx.add(statement, 'multi_statement', severity='warning')
                previous = statement


def _narapy_rl_before(ctx, node):
    # 行の中で、node より前に書いてある部分（col_offset は UTF-8 のバイト位置）
    line = ctx.lines[node.lineno - 1] if node.lineno <= len(ctx.lines) else ''
    return line.encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore')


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


def _narapy_rl_check(tree, lines, path, files):
    ctx = _NarapyRlContext(tree, lines, path, files)
    checks = (
        _narapy_rl_check_reassign, _narapy_rl_check_const_mutation, _narapy_rl_check_private,
        _narapy_rl_check_hints, _narapy_rl_check_statements, _narapy_rl_check_lines,
        _narapy_nm_check_case, _narapy_nm_check_shadow, _narapy_nm_check_dunder, _narapy_nm_check_bool,
        lambda c: _narapy_rl_check_filename(c, path),
        *_NARAPY_ST_CHECKS, *_NARAPY_SG_CHECKS,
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


def _narapy_check_source(source, rules_on, path, files_json='{}'):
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
            rule_found, rule_failed = _narapy_rl_check(tree, lines, path, _json.loads(files_json))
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
