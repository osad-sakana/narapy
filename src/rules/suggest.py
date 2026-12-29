import ast as _ast, re as _re, sys as _sys

# Narapy 規則の提案（実行はできる）。ctx は rules.py の _NarapyRlContext。

# import するだけで働くモジュール
_NARAPY_SG_SIDE_EFFECT_IMPORTS = ('this', 'antigravity', 'readline', '__future__')
_NARAPY_SG_VAGUE_NAMES = ('tmp', 'data', 'flag')
_NARAPY_SG_DYNAMIC = ('eval', 'exec', 'locals', 'globals', 'vars')
_NARAPY_SG_MAX_ARGUMENTS = 4
# 繰り返しとして調べる、ひとまとまりの文の数の上限
_NARAPY_SG_MAX_PERIOD = 4


def _narapy_sg_warn(ctx, node, code, **params):
    ctx.add(node, code, severity='warning', **params)


def _narapy_sg_is_read(ctx):
    # import した名前を、どこかで読んでいるかを返す関数
    read = {n.id for n in _ast.walk(ctx.tree) if isinstance(n, _ast.Name)}
    # 文字列の型ヒントや __all__ に書いた名前
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.Constant) and isinstance(node.value, str) and len(node.value) <= 200:
            read |= set(_re.findall(r'\w+', node.value))
    return read.__contains__


def _narapy_sg_check_unused_import(ctx):
    if _narapy_st_imported_elsewhere(ctx) or any(isinstance(n, _ast.Name) and n.id in _NARAPY_SG_DYNAMIC for n in _ast.walk(ctx.tree)):
        return
    is_read = _narapy_sg_is_read(ctx)
    # try の中の import は、入っているかを調べる書き方
    guarded = {id(n) for t in _ast.walk(ctx.tree) if isinstance(t, _ast.Try) for n in _ast.walk(t)}
    for node in _ast.walk(ctx.tree):
        if not isinstance(node, (_ast.Import, _ast.ImportFrom)) or id(node) in guarded:
            continue
        for alias in node.names:
            # import a.b は、サブモジュールを読み込むために書くことがある
            if isinstance(node, _ast.Import) and '.' in alias.name and not alias.asname:
                continue
            module = alias.name if isinstance(node, _ast.Import) else node.module or ''
            top = module.split('.')[0]
            # 外部のライブラリは、import だけで働くものがある
            if top not in _sys.stdlib_module_names or top in _NARAPY_SG_SIDE_EFFECT_IMPORTS or alias.name == '*':
                continue
            name = (alias.asname or alias.name).split('.')[0]
            if not is_read(name):
                _narapy_sg_warn(ctx, alias, 'unused_import', name=name)


def _narapy_sg_unused_in(ctx, func):
    nodes = list(_ast.walk(func))
    if any(isinstance(n, _ast.Name) and n.id in _NARAPY_SG_DYNAMIC for n in nodes):
        return
    used = {n.id for n in nodes if isinstance(n, _ast.Name) and not isinstance(n.ctx, _ast.Store)}
    used |= {name for n in nodes if isinstance(n, (_ast.Global, _ast.Nonlocal)) for name in n.names}
    for node in sorted(_narapy_ce_own_nodes(func.body), key=lambda n: getattr(n, 'lineno', 0)):
        if not isinstance(node, (_ast.Assign, _ast.AnnAssign)) or node.value is None:
            continue
        targets = node.targets if isinstance(node, _ast.Assign) else [node.target]
        for target in targets:
            if isinstance(target, _ast.Name) and target.id not in used and not target.id.startswith('_'):
                used.add(target.id)
                calls = any(isinstance(n, _ast.Call) for n in _ast.walk(node.value))
                _narapy_sg_warn(ctx, target, 'unused_variable', name=target.id, call='yes' if calls else '',
                                annotated='yes' if isinstance(node, _ast.AnnAssign) else '')


def _narapy_sg_check_unused_variable(ctx):
    # モジュール直下の変数は、開始コードの「score = 85」のように後で使う途中のことがある
    for func in _ast.walk(ctx.tree):
        if isinstance(func, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            _narapy_sg_unused_in(ctx, func)


def _narapy_sg_is_add(node):
    return isinstance(node, _ast.BinOp) and isinstance(node.op, _ast.Add)


def _narapy_sg_check_concat(ctx):
    if 'str' in ctx.bindings:
        return
    inner = set()
    for node in _ast.walk(ctx.tree):
        if not _narapy_sg_is_add(node) or id(node) in inner:
            continue
        stack, leaves = [node], []
        while stack:
            current = stack.pop()
            if _narapy_sg_is_add(current):
                inner.add(id(current))
                stack += [current.left, current.right]
            else:
                leaves.append(current)
        has_text = any(isinstance(v, _ast.Constant) and isinstance(v.value, str) for v in leaves)
        has_call = any(
            isinstance(v, _ast.Call) and isinstance(v.func, _ast.Name) and v.func.id == 'str'
            and len(v.args) == 1 and not v.keywords for v in leaves)
        if has_text and has_call:
            _narapy_sg_warn(ctx, node, 'string_concat')


def _narapy_sg_type_argument(ctx, node):
    # type(x) の x。それ以外は None
    if isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id == 'type' \
            and 'type' not in ctx.bindings and len(node.args) == 1 and not node.keywords:
        return node.args[0]
    return None


def _narapy_sg_check_isinstance(ctx):
    types = {n for n in _NARAPY_NM_TYPE_NAMES if n not in ctx.bindings and n != 'type'}
    types |= {n.name for n in _ast.walk(ctx.tree) if isinstance(n, _ast.ClassDef)}
    for node in _ast.walk(ctx.tree):
        if not (isinstance(node, _ast.Compare) and len(node.ops) == 1
                and isinstance(node.ops[0], (_ast.Eq, _ast.NotEq))):
            continue
        for call, kind in ((node.left, node.comparators[0]), (node.comparators[0], node.left)):
            argument = _narapy_sg_type_argument(ctx, call)
            if argument is not None and isinstance(kind, _ast.Name) and kind.id in types:
                fixed = _ast.Call(_ast.Name('isinstance'), [argument, kind], [])
                if isinstance(node.ops[0], _ast.NotEq):
                    fixed = _ast.UnaryOp(_ast.Not(), fixed)
                text = _ast.unparse(fixed)
                _narapy_sg_warn(ctx, node, 'isinstance_check', suggestion=text if len(text) <= 40 else '')
                break


def _narapy_sg_check_arguments(ctx):
    for func in _ast.walk(ctx.tree):
        if not isinstance(func, (_ast.FunctionDef, _ast.AsyncFunctionDef)) or _narapy_nm_fixed_args(ctx, func):
            continue
        args = func.args.posonlyargs + func.args.args + func.args.kwonlyargs
        static = any(isinstance(d, _ast.Name) and d.id == 'staticmethod' for d in func.decorator_list)
        # メソッドの self / cls は数えない
        method = isinstance(ctx.scope_of.get(id(func)), _ast.ClassDef) and not static
        count = len(args) - (1 if method and args else 0)
        if count > _NARAPY_SG_MAX_ARGUMENTS:
            _narapy_sg_warn(ctx, func, 'too_many_arguments', name=func.name, count=str(count))


def _narapy_sg_swapped(ctx, name):
    # tmp = a / a = b / b = tmp の入れ替え
    assigns = [n for n in _ast.walk(ctx.tree) if isinstance(n, _ast.Assign)]
    places = (_ast.Name, _ast.Subscript, _ast.Attribute)
    saves = any(isinstance(t, _ast.Name) and t.id == name for n in assigns
                if isinstance(n.value, places) for t in n.targets)
    restores = any(isinstance(n.value, _ast.Name) and n.value.id == name for n in assigns)
    return saves and restores


def _narapy_sg_check_vague_name(ctx):
    seen = set()
    for node, name, kind, scope in _narapy_nm_definitions(ctx):
        if name not in _NARAPY_SG_VAGUE_NAMES or name in seen or kind != 'variable' \
                or isinstance(scope, _ast.ClassDef):
            continue
        seen.add(name)
        # True / False の flag は、bool_name が指摘する
        if ctx.types.get(name) != 'bool' and not _narapy_sg_swapped(ctx, name):
            _narapy_sg_warn(ctx, node, 'vague_name', name=name)


def _narapy_sg_repeatable(node):
    if isinstance(node, _ast.AugAssign):
        return True
    if not (isinstance(node, _ast.Expr) and isinstance(node.value, _ast.Call)):
        return False
    call = node.value
    # 空行を出す print() の繰り返しは、そのままでよい
    return bool(call.args or call.keywords) or not (isinstance(call.func, _ast.Name) and call.func.id == 'print')


def _narapy_sg_runs(keys, period):
    # keys[i] == keys[i + period] が続く区間を (始まり, 長さ) で返す
    start = None
    for index in range(len(keys) - period + 1):
        same = index + period < len(keys) and keys[index] is not None and keys[index] == keys[index + period]
        if same and start is None:
            start = index
        elif not same and start is not None:
            yield start, index - start
            start = None


def _narapy_sg_check_repeat_block(ctx, block):
    keys = [_ast.dump(s) if _narapy_sg_repeatable(s) else None for s in block]
    covered = set()
    for period in range(1, _NARAPY_SG_MAX_PERIOD + 1):
        for start, length in _narapy_sg_runs(keys, period):
            # 3 回以上続くものだけ
            if length < 2 * period or start in covered:
                continue
            covered.update(range(start, start + length + period))
            _narapy_sg_warn(ctx, block[start], 'repeated_code', count=str((length + period) // period))


def _narapy_sg_check_repeat(ctx):
    for node in _ast.walk(ctx.tree):
        for field in ('body', 'orelse', 'finalbody'):
            block = getattr(node, field, None)
            if isinstance(block, list) and len(block) >= 3:
                _narapy_sg_check_repeat_block(ctx, block)


_NARAPY_SG_CHECKS = (
    _narapy_sg_check_unused_import, _narapy_sg_check_unused_variable, _narapy_sg_check_concat,
    _narapy_sg_check_isinstance, _narapy_sg_check_arguments, _narapy_sg_check_vague_name,
    _narapy_sg_check_repeat,
)
