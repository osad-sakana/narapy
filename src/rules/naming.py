import ast as _ast, builtins as _builtins, keyword as _keyword, re as _re

# 名前に関する Narapy 規則（snake_case / PascalCase・組み込みの上書き・__名前__・bool の名前）。
# ctx は rules.py の _NarapyRlContext。

_NARAPY_NM_BOOL_PREFIXES = ('is_', 'has_', 'can_', 'should_')
# credits などは対話実行用に足される名前なので、変数に使ってよい
_NARAPY_NM_BUILTINS = {n for n in dir(_builtins) if not n.startswith('_')} - {'copyright', 'credits', 'license'}
_NARAPY_NM_TYPE_NAMES = ('int', 'str', 'float', 'bool', 'bytes', 'list', 'dict', 'set', 'tuple', 'type')
_NARAPY_NM_TYPE_FACTORIES = ('namedtuple', 'NamedTuple', 'TypedDict', 'TypeVar', 'NewType', 'type', 'Enum')
# Python が用意した特別な名前
_NARAPY_NM_DUNDERS = {
    name for t in (object, int, float, str, bytes, list, dict, set, tuple, slice, property, type, BaseException)
    for name in dir(t) if name.startswith('__')
} | {
    f'__{n}__' for n in (
        'init new del repr str bytes format hash bool len length_hint getitem setitem delitem missing iter next '
        'reversed contains call enter exit aenter aexit await aiter anext get set delete set_name init_subclass '
        'class_getitem mro_entries prepare instancecheck subclasscheck post_init slots all version author doc '
        'name main file match_args fspath copy deepcopy getstate setstate reduce reduce_ex getnewargs index int '
        'float complex round trunc floor ceil neg pos abs invert add sub mul matmul truediv floordiv mod divmod '
        'pow lshift rshift and xor or radd rsub rmul rmatmul rtruediv rfloordiv rmod rdivmod rpow rlshift rrshift '
        'rand rxor ror iadd isub imul imatmul itruediv ifloordiv imod ipow ilshift irshift iand ixor ior lt le eq '
        'ne gt ge getattr setattr delattr getattribute dir sizeof annotations dict weakref module qualname '
        'metaclass builtins spec loader package path cached debug buffer release_buffer '
        'getnewargs_ex wrapped signature license copyright'
    ).split()
}


def _narapy_nm_snake(name):
    spaced = _re.sub(r'([A-Z]+)([A-Z][a-z])', r'\1_\2', name)
    return _re.sub(r'([a-z0-9])([A-Z])', r'\1_\2', spaced).lower()


def _narapy_nm_pascal(name):
    parts = [p for p in name.split('_') if p]
    return ''.join(p[:1].upper() + p[1:] for p in parts)


def _narapy_nm_free(ctx, candidate, attribute=False):
    # 直し方に出す名前が、別の名前とぶつからないときだけ返す
    used = ctx.attribute_names if attribute else ctx.all_names
    taken = candidate in used or candidate in _NARAPY_NM_BUILTINS or _keyword.iskeyword(candidate)
    return '' if taken or not candidate.isidentifier() else candidate


def _narapy_nm_is_upper(name):
    # 日本語の名前は、大文字の定数ではない
    return name == name.upper() and any('A' <= c <= 'Z' for c in name)


def _narapy_nm_needs_snake(name):
    return any('A' <= c <= 'Z' for c in name) and name != name.upper()


def _narapy_nm_is_type(value):
    # list[float] / int | None のような、型を表す式か
    if isinstance(value, _ast.Constant):
        return value.value is None
    if isinstance(value, _ast.BinOp) and isinstance(value.op, _ast.BitOr):
        return _narapy_nm_is_type(value.left) and _narapy_nm_is_type(value.right)
    if isinstance(value, _ast.Subscript):
        value = value.value
    name = value.id if isinstance(value, _ast.Name) else getattr(value, 'attr', '')
    return name in _NARAPY_NM_TYPE_NAMES or name[:1].isupper()


def _narapy_nm_alias_targets(tree):
    found = set()
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Assign) and _narapy_nm_is_type_alias(node.value):
            found.update(id(t) for t in node.targets)
        elif isinstance(node, _ast.AnnAssign) and 'TypeAlias' in _ast.dump(node.annotation):
            found.add(id(node.target))
        elif type(node).__name__ == 'TypeAlias':
            found.add(id(node.name))
    return found


def _narapy_nm_is_type_alias(value):
    if isinstance(value, _ast.Call):
        func = value.func
        called = func.id if isinstance(func, _ast.Name) else getattr(func, 'attr', '')
        return called in _NARAPY_NM_TYPE_FACTORIES
    return _narapy_nm_is_type(value) and not isinstance(value, _ast.Constant)


def _narapy_nm_fixed_args(ctx, func):
    # 継承したメソッドや特別なメソッドの引数名は、呼ぶ側が決めている
    if not isinstance(func, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
        return False
    is_special = func.name.startswith('__') and func.name != '__init__'
    return is_special or _narapy_nm_overridable(ctx.scope_of.get(id(func)))


def _narapy_nm_definitions(ctx):
    # (node, name, kind, scope)。kind は variable / argument / function / class / import
    for node in _ast.walk(ctx.tree):
        scope = ctx.scope_of.get(id(node))
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            yield node, node.name, 'function', scope
        elif isinstance(node, _ast.ClassDef):
            yield node, node.name, 'class', scope
        elif isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Store):
            yield node, node.id, 'variable', scope
        elif isinstance(node, _ast.arg) and not _narapy_nm_fixed_args(ctx, scope):
            yield node, node.arg, 'argument', scope
        elif isinstance(node, _ast.alias) and node.asname:
            yield node, node.asname, 'import', scope


def _narapy_nm_overridable(scope):
    # 継承したクラスのメンバは、ライブラリが決めた名前を上書きしている可能性がある
    return isinstance(scope, _ast.ClassDef) and any(
        not (isinstance(b, _ast.Name) and b.id == 'object') for b in scope.bases)


def _narapy_nm_check_case(ctx):
    aliases = _narapy_nm_alias_targets(ctx.tree)
    seen = set()
    for node, name, kind, scope in _narapy_nm_definitions(ctx):
        bare = name.strip('_')
        if name in seen or not bare or kind == 'import' or _narapy_nm_overridable(scope) or id(node) in aliases:
            continue
        if kind == 'class':
            if bare[0].islower() or '_' in bare:
                seen.add(name)
                ctx.add(node, 'pascal_case', name=name, suggestion=_narapy_nm_free(ctx, _narapy_nm_pascal(name)))
        elif _narapy_nm_needs_snake(name) and name not in ctx.imported:
            seen.add(name)
            ctx.add(node, 'snake_case', name=name, suggestion=_narapy_nm_free(
                ctx, _narapy_nm_snake(name), _narapy_nm_is_member(ctx, node)))
    for node in _ast.walk(ctx.tree):
        # self.myScore のような属性
        if isinstance(node, _ast.Attribute) and isinstance(node.ctx, _ast.Store) \
                and isinstance(node.value, _ast.Name) and node.value.id == 'self' \
                and node.attr not in seen and _narapy_nm_needs_snake(node.attr.strip('_')):
            method = ctx.scope_of.get(id(node))
            while method is not None and not isinstance(method, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
                method = ctx.scope_of.get(id(method))
            if not _narapy_nm_overridable(ctx.scope_of.get(id(method))):
                seen.add(node.attr)
                ctx.add(node, 'snake_case', name=node.attr,
                        suggestion=_narapy_nm_free(ctx, _narapy_nm_snake(node.attr), attribute=True))


def _narapy_nm_check_shadow(ctx):
    seen = set()
    for node, name, kind, scope in _narapy_nm_definitions(ctx):
        # クラス名や大文字を含む名前は、書き方の規則で指摘する（直し方の案が 2 つにならないように）
        renamed_by_case = name[:1].islower() if kind == 'class' else kind != 'import' and _narapy_nm_needs_snake(name)
        # クラスの中のメソッドや属性は、組み込みを隠さない
        if name in _NARAPY_NM_BUILTINS and name not in seen and not renamed_by_case \
                and not isinstance(scope, _ast.ClassDef):
            seen.add(name)
            ctx.add(node, 'shadow_builtin', name=name, suggestion=_narapy_nm_free(ctx, f'my_{name}'))


def _narapy_nm_check_dunder(ctx):
    seen = set()
    definitions = [(n, name) for n, name, kind, _ in _narapy_nm_definitions(ctx) if kind != 'import']
    definitions += [
        (n, n.attr) for n in _ast.walk(ctx.tree)
        if isinstance(n, _ast.Attribute) and isinstance(n.ctx, _ast.Store)
    ]
    for node, name in definitions:
        if len(name) > 4 and name.startswith('__') and name.endswith('__') \
                and name not in _NARAPY_NM_DUNDERS and name not in seen:
            seen.add(name)
            ctx.add(node, 'dunder', name=name, suggestion=_narapy_nm_free(
                ctx, name.strip('_'), isinstance(node, _ast.Attribute)))


def _narapy_nm_returns(func):
    stack, found = list(func.body), []
    while stack:
        node = stack.pop()
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef, _ast.Lambda)):
            continue
        if isinstance(node, (_ast.Yield, _ast.YieldFrom)):
            return None
        if isinstance(node, _ast.Return):
            found.append(node)
        stack.extend(_ast.iter_child_nodes(node))
    return found


def _narapy_nm_is_bool_argument(arg, default):
    if isinstance(arg.annotation, _ast.Name) and arg.annotation.id == 'bool':
        return True
    return arg.annotation is None and isinstance(default, _ast.Constant) and isinstance(default.value, bool)


def _narapy_nm_bool_arguments(ctx):
    for func in _ast.walk(ctx.tree):
        if not isinstance(func, (_ast.FunctionDef, _ast.AsyncFunctionDef)) or _narapy_nm_fixed_args(ctx, func):
            continue
        args = func.args.posonlyargs + func.args.args
        defaults = [None] * (len(args) - len(func.args.defaults)) + func.args.defaults
        for arg, default in [*zip(args, defaults), *zip(func.args.kwonlyargs, func.args.kw_defaults)]:
            if _narapy_nm_is_bool_argument(arg, default):
                yield arg, arg.arg, 'argument'


def _narapy_nm_unpacked_bools(ctx):
    # alive, dead = True, False
    for node in _ast.walk(ctx.tree):
        if not (isinstance(node, _ast.Assign) and isinstance(node.value, _ast.Tuple)):
            continue
        for target in node.targets:
            if isinstance(target, _ast.Tuple) and len(target.elts) == len(node.value.elts):
                for name, value in zip(target.elts, node.value.elts):
                    if isinstance(name, _ast.Name) and _narapy_ty_infer(value, ctx.types) == 'bool' \
                            and ctx.bindings.get(name.id) == [None] \
                            and not _narapy_nm_overridable(ctx.scope_of.get(id(node))):
                        yield name, name.id, 'variable'


def _narapy_nm_returns_bool(ctx, func):
    returns = _narapy_nm_returns(func)
    if not returns or any(r.value is None for r in returns):
        return False
    if isinstance(func.returns, _ast.Name) and func.returns.id == 'bool':
        return True
    return all(_narapy_ty_infer(r.value, ctx.types) == 'bool' for r in returns)


def _narapy_nm_bool_candidates(ctx):
    # bool と確定できる (node, name, target)
    for name, values in ctx.bindings.items():
        if ctx.types.get(name) == 'bool' and name in ctx.first_store:
            node, scope = ctx.first_store[name]
            if not _narapy_nm_overridable(scope):
                yield node, name, 'variable'
    attributes = {}
    for node in _ast.walk(ctx.tree):
        if isinstance(node, (_ast.Assign, _ast.AnnAssign)) and node.value is not None:
            targets = node.targets if isinstance(node, _ast.Assign) else [node.target]
            for t in targets:
                method = ctx.scope_of.get(id(node))
                if isinstance(t, _ast.Attribute) and isinstance(t.value, _ast.Name) and t.value.id == 'self' \
                        and not _narapy_nm_overridable(ctx.scope_of.get(id(method))):
                    attributes.setdefault(t.attr, []).append((t, node.value))
    for name, found in attributes.items():
        if all(_narapy_ty_infer(value, ctx.types) == 'bool' for _, value in found):
            yield found[0][0], name, 'variable'
    for node in _ast.walk(ctx.tree):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)) \
                and all(isinstance(d, _ast.Name) and d.id == 'property' for d in node.decorator_list) \
                and not _narapy_nm_overridable(ctx.scope_of.get(id(node))) and _narapy_nm_returns_bool(ctx, node):
            # property は値として読むので、直し方の文は変数と同じにする
            yield node, node.name, 'variable' if node.decorator_list else 'function'
    yield from _narapy_nm_bool_arguments(ctx)
    yield from _narapy_nm_unpacked_bools(ctx)


def _narapy_nm_is_member(ctx, node):
    # self.x やメソッドのように、「名前.属性」の形で使うもの
    if isinstance(node, _ast.Attribute):
        return True
    return isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.Name)) \
        and isinstance(ctx.scope_of.get(id(node)), _ast.ClassDef)


def _narapy_nm_check_bool(ctx):
    seen = set()
    for node, name, target in _narapy_nm_bool_candidates(ctx):
        bare = name.lstrip('_')
        if not bare or name in seen or (name.startswith('__') and name.endswith('__')):
            continue
        seen.add(name)
        # isAlive は snake_case にすれば足りるので、直したあとの名前で接頭辞を調べる
        snake = _narapy_nm_snake(bare)
        if _re.match(r'(not|no|cannot|was|are|did)_', snake):
            # is_ を足すと不自然な名前になるので、案は出さない
            ctx.add(node, 'bool_name', name=name, target=target, suggestion='')
        elif not snake.startswith(_NARAPY_NM_BOOL_PREFIXES):
            member = _narapy_nm_is_member(ctx, node)

            def candidate(prefix):
                word = f'{prefix.upper()}_{bare}' if _narapy_nm_is_upper(bare) else f'{prefix}_{snake}'
                return _narapy_nm_free(ctx, name[:len(name) - len(bare)] + word, member)

            # 指示（するかどうか）なら should_ が自然なので、値の名前には両方の案を出す
            ctx.add(node, 'bool_name', name=name, target=target, suggestion=candidate('is'),
                    should='' if target == 'function' else candidate('should'))
        elif _re.match(r'(is|has|can|should)_not_', snake) and not _narapy_nm_needs_snake(name):
            positive = snake.replace('_not_', '_', 1)
            positive = positive.upper() if _narapy_nm_is_upper(bare) else positive
            ctx.add(node, 'negative_bool', severity='warning', name=name,
                    suggestion=_narapy_nm_free(
                        ctx, name[:len(name) - len(bare)] + positive, _narapy_nm_is_member(ctx, node)))
