import ast as _ast

# 型ヒントと合わない値の検査。ctx は rules.py の _NarapyRlContext。

_NARAPY_RL_HINTS = ('int', 'float', 'str', 'bool', 'list', 'dict', 'set', 'tuple')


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


def _narapy_ht_is_self_attribute(node):
    return isinstance(node, _ast.Attribute) and isinstance(node.value, _ast.Name) and node.value.id == 'self'


def _narapy_ht_key(ctx, node, target):
    # ヒントと代入を結び付ける鍵。名前は同じ def の中、self.x は同じクラスの中
    scope = ctx.scope_of.get(id(node))
    if isinstance(target, _ast.Name):
        return id(scope), target.id
    if not _narapy_ht_is_self_attribute(target):
        return None
    while scope is not None and not isinstance(scope, _ast.ClassDef):
        scope = ctx.scope_of.get(id(scope))
    return (id(scope), 'self.' + target.attr) if scope is not None else None


def _narapy_ht_label(target):
    return target.id if isinstance(target, _ast.Name) else 'self.' + target.attr


def _narapy_rl_check_hints(ctx):
    hints, seen = {}, {}
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.AnnAssign):
            key = _narapy_ht_key(ctx, node, node.target)
            if key is not None:
                hints[key] = node.annotation
                seen.setdefault(key, set()).add(_ast.dump(node.annotation))
                label = _narapy_ht_label(node.target)
                _narapy_rl_check_value(ctx, label, node.annotation, node.value, 'variable')
                _narapy_ht_check_elements(ctx, label, node.annotation, node.value)
        elif isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            _narapy_ht_check_function(ctx, node)
    hints = {key: hint for key, hint in hints.items() if len(seen[key]) == 1}
    _narapy_ht_check_updates(ctx, hints)
    _narapy_ht_check_calls(ctx)


def _narapy_ht_check_function(ctx, node):
    args = node.args.posonlyargs + node.args.args
    defaults = list(zip(args[len(args) - len(node.args.defaults):], node.args.defaults))
    defaults += list(zip(node.args.kwonlyargs, node.args.kw_defaults))
    for arg, default in defaults:
        is_none = isinstance(default, _ast.Constant) and default.value is None
        if arg.annotation is not None and default is not None and not is_none:
            _narapy_rl_check_value(ctx, arg.arg, arg.annotation, default, 'argument')
    for ret in (_narapy_nm_returns(node) or []) if node.returns else []:
        _narapy_rl_check_value(ctx, node.name, node.returns, ret.value, 'return')
    _narapy_ht_check_missing_return(ctx, node)


def _narapy_ht_is_placeholder(statement):
    if isinstance(statement, _ast.Pass):
        return True
    return isinstance(statement, _ast.Expr) and isinstance(statement.value, _ast.Constant)


def _narapy_ht_may_not_return(ctx, func):
    # 分岐の中まで追わず、戻ってこないかもしれないものが 1 つでもあれば指摘しない
    for node in _ast.walk(func):
        if isinstance(node, (_ast.Raise, _ast.While, _ast.Assert, _ast.Await)) or _narapy_ce_is_exit(node):
            return True
        # 自作や import した関数、メソッドは、例外を出して終わるかもしれない
        if isinstance(node, _ast.Call) \
                and not (isinstance(node.func, _ast.Name) and node.func.id not in ctx.bindings):
            return True
        if isinstance(node, _ast.For) and not _narapy_ht_is_finite(ctx, node.iter):
            return True
    return False


def _narapy_ht_is_finite(ctx, iterable):
    if isinstance(iterable, (_ast.List, _ast.Tuple)):
        return True
    if isinstance(iterable, _ast.Name):
        return ctx.types.get(iterable.id) in ('list', 'tuple', 'str', 'dict', 'set')
    return isinstance(iterable, _ast.Call) and isinstance(iterable.func, _ast.Name) and iterable.func.id == 'range'


def _narapy_ht_check_missing_return(ctx, node):
    expected = None if node.returns is None else _narapy_rl_hint_types(node.returns)
    # 中身がこれから（pass や ...）の関数と、ライブラリが呼び方を決めるものは除く
    if expected is None or 'NoneType' in expected or node.decorator_list \
            or _narapy_nm_overridable(ctx.scope_of.get(id(node))) \
            or all(_narapy_ht_is_placeholder(s) for s in node.body):
        return
    returns = _narapy_nm_returns(node)
    if returns is None or any(r.value is not None for r in returns):
        return
    # 戻ってこないことがある関数は、return が無くてもよい
    if _narapy_ht_may_not_return(ctx, node):
        return
    ctx.add(node, 'type_hint', name=node.name, where='return', actual='NoneType',
            expected=_ast.unparse(node.returns))


def _narapy_ht_element_types(annotation):
    # list[int] の int。それ以外は None
    if isinstance(annotation, _ast.Subscript) and isinstance(annotation.value, _ast.Name) \
            and annotation.value.id == 'list':
        return _narapy_rl_hint_types(annotation.slice)
    return None


def _narapy_ht_check_element(ctx, name, annotation, value):
    expected = _narapy_ht_element_types(annotation)
    actual = _narapy_ty_infer(value, ctx.types)
    if expected is None or actual is None or actual == 'ellipsis' or actual in expected:
        return
    ctx.add(value, 'type_hint', name=name, where='element', actual=actual,
            expected=_ast.unparse(annotation.slice))


def _narapy_ht_check_elements(ctx, name, annotation, value):
    if isinstance(value, _ast.List):
        for element in value.elts:
            _narapy_ht_check_element(ctx, name, annotation, element)


def _narapy_ht_check_updates(ctx, hints):
    for node in _ast.walk(ctx.tree):
        if isinstance(node, _ast.Assign):
            for target in node.targets:
                key = _narapy_ht_key(ctx, node, target)
                if key in hints:
                    _narapy_rl_check_value(ctx, _narapy_ht_label(target), hints[key], node.value, 'variable')
        elif isinstance(node, _ast.AugAssign):
            _narapy_ht_check_augmented(ctx, node, hints.get(_narapy_ht_key(ctx, node, node.target)))
        elif isinstance(node, _ast.Call) and isinstance(node.func, _ast.Attribute) \
                and node.func.attr == 'append' and len(node.args) == 1:
            key = _narapy_ht_key(ctx, node, node.func.value)
            if key in hints:
                label = _narapy_ht_label(node.func.value)
                _narapy_ht_check_element(ctx, label, hints[key], node.args[0])


def _narapy_ht_check_augmented(ctx, node, annotation):
    # 数と文字列の += だけを調べる。list の += などは中身を足すので型は変わらない
    expected = None if annotation is None else _narapy_rl_hint_types(annotation)
    if expected is None or not expected <= {'int', 'float', 'str', 'bool'}:
        return
    value = _narapy_ty_infer(node.value, ctx.types)
    numbers = ('int', 'float', 'bool')
    bitwise = isinstance(node.op, (_ast.BitAnd, _ast.BitOr, _ast.BitXor))
    if bitwise and expected == {'bool'} and value == 'bool':
        return
    if expected <= set(numbers) and value in numbers:
        div = isinstance(node.op, _ast.Div)
        actual = 'float' if div or value == 'float' else 'int'
    elif expected == {'str'} and value is not None and value != 'str' and isinstance(node.op, _ast.Add):
        actual = value
    else:
        return
    if actual not in expected:
        ctx.add(node.value, 'type_hint', name=_narapy_ht_label(node.target), where='variable', actual=actual,
                expected=_ast.unparse(annotation))


def _narapy_ht_none_defaults(args):
    positional = args.posonlyargs + args.args
    pairs = list(zip(positional[len(positional) - len(args.defaults):], args.defaults))
    pairs += list(zip(args.kwonlyargs, args.kw_defaults))
    return {a.arg for a, d in pairs if isinstance(d, _ast.Constant) and d.value is None}


def _narapy_ht_check_calls(ctx):
    # 同じファイルの関数のうち、名前が 1 つの定義だけを指すものの呼び出し
    functions = {
        s.name: s for s in ctx.tree.body
        if isinstance(s, _ast.FunctionDef) and not s.decorator_list and len(ctx.bindings.get(s.name, ())) == 1
    }
    for node in _ast.walk(ctx.tree):
        if not (isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id in functions):
            continue
        args = functions[node.func.id].args
        positional = args.posonlyargs + args.args
        pairs = []
        for param, value in zip(positional, node.args):
            if isinstance(value, _ast.Starred):
                break
            pairs.append((param, value))
        named = {p.arg: p for p in args.args + args.kwonlyargs}
        pairs += [(named[k.arg], k.value) for k in node.keywords if k.arg in named]
        optional = _narapy_ht_none_defaults(args)
        for param, value in pairs:
            passes_none = isinstance(value, _ast.Constant) and value.value is None and param.arg in optional
            if param.annotation is not None and not passes_none:
                _narapy_rl_check_value(ctx, param.arg, param.annotation, value, 'argument')
