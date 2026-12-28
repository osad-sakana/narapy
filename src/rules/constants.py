import ast as _ast, re as _re

# 定数（大文字の名前）の再代入と中身の変更の検査。ctx は rules.py の _NarapyRlContext。

_NARAPY_RL_CONSTANT = _re.compile(r'_*[A-Z][A-Z0-9_]+')
# 属性を最初に決める場所。ここでの代入は再代入にしない
_NARAPY_CN_INITIALIZERS = ('__init__', '__new__', '__post_init__', 'setUp')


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


def _narapy_cn_wraps(ctx, statement, name):
    # GUI = GUI() や GUI = GUI.Window() のように、同じ名前を包み直す代入
    if not (isinstance(statement, _ast.Assign) and isinstance(statement.value, _ast.Call)):
        return False
    root = statement.value.func
    # NAME = NAME.upper() は値の作り直しなので、除くのは import した名前だけ
    if isinstance(root, _ast.Attribute) and name not in ctx.imported:
        return False
    while isinstance(root, _ast.Attribute):
        root = root.value
    return isinstance(root, _ast.Name) and root.id == name


def _narapy_rl_reassign_block(ctx, body, bound, outer):
    # bound はここまでに必ず代入された定数
    for statement in body:
        # import した定数も、代入し直せば再代入
        if isinstance(statement, (_ast.Import, _ast.ImportFrom)):
            names = {(a.asname or a.name).split('.')[0] for a in statement.names}
            bound = bound | {n for n in names if _NARAPY_RL_CONSTANT.fullmatch(n)}
        for node in _narapy_rl_stored_names(statement):
            if not _NARAPY_RL_CONSTANT.fullmatch(node.id):
                continue
            wraps = _narapy_cn_wraps(ctx, statement, node.id)
            if (node.id in bound or node.id in outer) and not wraps:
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
    _narapy_cn_check_attribute_reassign(ctx)


def _narapy_cn_targets(statement):
    if isinstance(statement, _ast.Assign):
        return statement.targets
    if isinstance(statement, _ast.AugAssign):
        return [statement.target]
    return [statement.target] if isinstance(statement, _ast.AnnAssign) and statement.value is not None else []


def _narapy_cn_own_walk(node):
    # 内側のクラスは、別のクラスとして調べる
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        stack.extend(c for c in _ast.iter_child_nodes(current) if not isinstance(c, _ast.ClassDef))


def _narapy_cn_attributes(cls):
    # クラスの定数: 名前 → 入れる式の list。クラス本体と __init__ などで決めたもの
    found, later = {}, []
    for statement in cls.body:
        for target in _narapy_cn_targets(statement):
            if isinstance(target, _ast.Name) and _NARAPY_RL_CONSTANT.fullmatch(target.id):
                found.setdefault(target.id, []).append(statement.value)
    for method in _narapy_cn_methods(cls):
        for node in _narapy_cn_own_walk(method):
            for target in _narapy_cn_targets(node):
                if isinstance(target, _ast.Attribute) and isinstance(target.value, _ast.Name) \
                        and target.value.id == 'self' and _NARAPY_RL_CONSTANT.fullmatch(target.attr):
                    if method.name in _NARAPY_CN_INITIALIZERS:
                        found.setdefault(target.attr, []).append(node.value)
                    else:
                        later.append((target.attr, node.value))
    # self.DATA, self.n = q, 1 のように分割代入したものは、中身が分からない
    for node in _ast.walk(cls):
        if isinstance(node, (_ast.Tuple, _ast.List)) and isinstance(node.ctx, _ast.Store):
            for element in node.elts:
                if isinstance(element, _ast.Attribute) and element.attr in found:
                    found[element.attr].append(None)
    for name, value in later:
        if name in found:
            found[name].append(value)
    # 最初が None のものは、後で入れるための仮置き
    return {name: values for name, values in found.items()
            if not (isinstance(values[0], _ast.Constant) and values[0].value is None)}


def _narapy_cn_classes(ctx):
    classes = [n for n in _ast.walk(ctx.tree) if isinstance(n, _ast.ClassDef)]
    names = [n.name for n in classes]
    return [(n, _narapy_cn_attributes(n), names.count(n.name) == 1) for n in classes]


def _narapy_cn_methods(cls):
    return [s for s in cls.body if isinstance(s, (_ast.FunctionDef, _ast.AsyncFunctionDef))]


def _narapy_cn_check_attribute_reassign(ctx):
    classes = _narapy_cn_classes(ctx)
    for cls, names, _ in classes:
        for method in _narapy_cn_methods(cls):
            for node in _narapy_cn_own_walk(method):
                for target in _narapy_cn_targets(node):
                    first = method.name in _NARAPY_CN_INITIALIZERS and not isinstance(node, _ast.AugAssign)
                    if isinstance(target, _ast.Attribute) and isinstance(target.value, _ast.Name) \
                            and target.value.id == 'self' and target.attr in names and not first:
                        ctx.add(target, 'const_reassign', name=target.attr)
    named = {cls.name: names for cls, names, unique in classes if unique}
    for node in _ast.walk(ctx.tree):
        for target in _narapy_cn_targets(node):
            if isinstance(target, _ast.Attribute) and isinstance(target.value, _ast.Name) \
                    and target.attr in named.get(target.value.id, ()):
                ctx.add(target, 'const_reassign', name=target.attr)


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
        elif _narapy_cn_shuffled(ctx, node) is not None and is_constant(node.args[0]) \
                and ctx.types[node.args[0].id] == 'list':
            ctx.add(node, 'const_mutate', name=node.args[0].id)
        elif isinstance(node, _ast.Subscript) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            # GRID[0][1] = 5 も GRID の中身の変更
            root = node.value
            while isinstance(root, _ast.Subscript):
                root = root.value
            if is_constant(root):
                ctx.add(node, 'const_mutate', name=root.id)
    _narapy_cn_check_attribute_mutation(ctx)


def _narapy_cn_shuffled(ctx, node):
    # random.shuffle(X) は X の中身を並べ替える
    if not isinstance(node, _ast.Call) or len(node.args) != 1:
        return None
    func = node.func
    if isinstance(func, _ast.Attribute):
        is_random = isinstance(func.value, _ast.Name) and func.value.id == 'random' and func.attr == 'shuffle'
        return node if is_random and 'random' in ctx.imported else None
    if not (isinstance(func, _ast.Name) and func.id == 'shuffle'):
        return None
    imported = any(
        isinstance(n, _ast.ImportFrom) and n.module == 'random'
        and any(a.name == 'shuffle' and not a.asname for a in n.names) for n in _ast.walk(ctx.tree))
    return node if imported else None


def _narapy_cn_check_attribute_mutation(ctx):
    # self.COLORS.append(...) / A.SIZES["w"] = 1。中身の型が分かる定数だけ
    classes = _narapy_cn_classes(ctx)
    for cls, names, unique in classes:
        kinds = {}
        for name, values in names.items():
            found = {None if v is None else _narapy_ty_infer(v, ctx.types) for v in values}
            kinds[name] = found.pop() if len(found) == 1 else None
        for method in _narapy_cn_methods(cls):
            if method.name in _NARAPY_CN_INITIALIZERS:
                continue
            for node in _narapy_cn_own_walk(method):
                owners = ('self', cls.name) if unique else ('self',)
                _narapy_cn_check_mutation_of(ctx, node, owners, kinds)


def _narapy_cn_check_mutation_of(ctx, node, owners, kinds):
    def kind_of(target):
        if isinstance(target, _ast.Attribute) and isinstance(target.value, _ast.Name) and target.value.id in owners:
            return kinds.get(target.attr)
        return None

    if isinstance(node, _ast.Call) and isinstance(node.func, _ast.Attribute):
        kind = kind_of(node.func.value)
        if kind in _NARAPY_TY_MUTATORS \
                and node.func.attr in (*_NARAPY_TY_MUTATORS[kind], 'pop', 'popitem', 'setdefault'):
            ctx.add(node, 'const_mutate', name=node.func.value.attr)
    elif isinstance(node, _ast.Subscript) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
        if kind_of(node.value) in ('list', 'dict'):
            ctx.add(node, 'const_mutate', name=node.value.attr)
