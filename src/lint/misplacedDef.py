import ast as _ast, builtins as _builtins

# 字下げの間違いで def が別の場所に入り、呼び出しが失敗するコードを見つける。
# 「呼んでいる名前が見つからない」かつ「同じ名前の def が別の深さにある」ときだけ出し、
# 後から属性を足せる書き方があるときは何も出さない（誤検知より見逃し）。
# 他の Python と同じグローバルへ読み込むので、名前は _narapy_md_ の接頭辞にする。

_NARAPY_MD_DEFS = (_ast.FunctionDef, _ast.AsyncFunctionDef)


def _narapy_md_bindings(tree):
    counts = {}
    for node in _ast.walk(tree):
        names = []
        if isinstance(node, _NARAPY_MD_DEFS + (_ast.ClassDef,)):
            names = [node.name]
        elif isinstance(node, _ast.Name) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            names = [node.id]
        elif isinstance(node, _ast.arg):
            names = [node.arg]
        elif isinstance(node, (_ast.Import, _ast.ImportFrom)):
            names = [(a.asname or a.name).split('.')[0] for a in node.names]
        elif isinstance(node, (_ast.Global, _ast.Nonlocal)):
            names = node.names
        elif isinstance(node, _ast.ExceptHandler) and node.name:
            names = [node.name]
        for name in names:
            counts[name] = counts.get(name, 0) + 1
    return counts


def _narapy_md_dynamic(tree):
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Name) and node.id in ('setattr', 'globals', 'exec', 'eval'):
            return True
        if isinstance(node, _ast.Attribute) and node.attr == '__dict__':
            return True
        if isinstance(node, _ast.ImportFrom) and any(a.name == '*' for a in node.names):
            return True
    return False


def _narapy_md_plain_class(node, counts):
    bases_ok = all(isinstance(b, _ast.Name) and b.id == 'object' for b in node.bases)
    methods = {n.name for n in node.body if isinstance(n, _NARAPY_MD_DEFS)}
    return (bases_ok and not node.keywords and not node.decorator_list and counts.get(node.name) == 1
            and not methods & {'__getattr__', '__getattribute__'})


def _narapy_md_members(node, stored_attributes):
    members = set(stored_attributes)
    for child in node.body:
        if isinstance(child, _NARAPY_MD_DEFS + (_ast.ClassDef,)):
            members.add(child.name)
        for sub in _ast.walk(child) if isinstance(child, (_ast.Assign, _ast.AnnAssign, _ast.If)) else ():
            if isinstance(sub, _ast.Name) and isinstance(sub.ctx, _ast.Store):
                members.add(sub.id)
    return members


def _narapy_md_inner_defs(func):
    # func の中で定義されていて、func 自身は使っていない def（クロージャやデコレータは除く）
    used = {n.id for n in _ast.walk(func) if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Load)}
    stack = list(func.body)
    while stack:
        node = stack.pop(0)
        if isinstance(node, _ast.ClassDef):
            continue
        if isinstance(node, _NARAPY_MD_DEFS) and node.name not in used:
            yield node
        stack.extend(_ast.iter_child_nodes(node))


def _narapy_md_candidates(tree, cls, loaded):
    # クラス cls のメソッドのつもりで書いたと思われる def。名前 -> (def, 場所, 親)
    found = {}
    for method in cls.body:
        if isinstance(method, _NARAPY_MD_DEFS):
            for inner in _narapy_md_inner_defs(method):
                found.setdefault(inner.name, (inner, 'in_method', method))
    for node in tree.body:
        if isinstance(node, _NARAPY_MD_DEFS) and node.name not in loaded:
            params = node.args.posonlyargs + node.args.args
            if params and params[0].arg == 'self':
                found.setdefault(node.name, (node, 'outside_class', cls))
    return found


def _narapy_md_instances(tree, counts):
    # x = Dog() の形で 1 回だけ束縛される変数 -> クラス名
    instances = {}
    for node in _ast.walk(tree):
        if (isinstance(node, _ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], _ast.Name)
                and isinstance(node.value, _ast.Call) and isinstance(node.value.func, _ast.Name)
                and counts.get(node.targets[0].id) == 1):
            instances[node.targets[0].id] = node.value.func.id
    return instances


def _narapy_md_uses(tree, cls, instances):
    # クラス cls のメンバーを使っている場所。(名前, 行)
    for method in cls.body:
        if not isinstance(method, _NARAPY_MD_DEFS) or not method.args.args:
            continue
        this = method.args.args[0].arg
        for node in _ast.walk(method):
            if (isinstance(node, _ast.Attribute) and isinstance(node.ctx, _ast.Load)
                    and isinstance(node.value, _ast.Name) and node.value.id == this == 'self'):
                yield node.attr, node.lineno
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id == cls.name:
            yield '__init__', node.lineno
        if not (isinstance(node, _ast.Attribute) and isinstance(node.ctx, _ast.Load)):
            continue
        value = node.value
        direct = isinstance(value, _ast.Call) and isinstance(value.func, _ast.Name) and value.func.id == cls.name
        if direct or (isinstance(value, _ast.Name) and instances.get(value.id) == cls.name):
            yield node.attr, node.lineno


def _narapy_md_record(node, place, parent, use_line, lines, **extra):
    line = lines[node.lineno - 1]
    start = line.find(node.name, line.find('def') + 3)
    utf16 = lambda count: len(line[:count].encode('utf-16-le', 'surrogatepass')) // 2 + 1
    return {
        'kind': 'misplaced_def', 'severity': 'warning', 'place': place, 'name': node.name,
        'line': node.lineno, 'col': utf16(start), 'endLine': node.lineno, 'endCol': utf16(start + len(node.name)),
        'parentName': parent.name, 'parentLine': parent.lineno, 'useLine': use_line,
        'currentIndent': node.col_offset, **extra,
    }


def _narapy_md_methods(tree, lines, counts):
    stored = {n.attr for n in _ast.walk(tree) if isinstance(n, _ast.Attribute) and isinstance(n.ctx, _ast.Store)}
    loaded = {n.id for n in _ast.walk(tree) if isinstance(n, _ast.Name) and isinstance(n.ctx, _ast.Load)}
    instances = _narapy_md_instances(tree, counts)
    found, seen = [], set()
    for cls in tree.body:
        if not (isinstance(cls, _ast.ClassDef) and _narapy_md_plain_class(cls, counts)):
            continue
        members = _narapy_md_members(cls, stored)
        candidates = _narapy_md_candidates(tree, cls, loaded)
        indent = next((n.col_offset for n in cls.body if isinstance(n, _NARAPY_MD_DEFS)), cls.col_offset + 4)
        for name, use_line in sorted(_narapy_md_uses(tree, cls, instances), key=lambda u: u[1]):
            if name in members or name not in candidates or candidates[name][0] in seen:
                continue
            node, place, parent = candidates[name]
            seen.add(node)
            found.append(_narapy_md_record(node, place, parent, use_line, lines,
                                           className=cls.name, expectedIndent=indent))
    return found


def _narapy_md_functions(tree, lines, counts):
    found, seen = [], set()
    for outer in tree.body:
        if not isinstance(outer, _NARAPY_MD_DEFS):
            continue
        inside = set(_ast.walk(outer))
        for inner in _narapy_md_inner_defs(outer):
            name = inner.name
            if counts.get(name) != 1 or name in seen or hasattr(_builtins, name):
                continue
            uses = [n.lineno for n in _ast.walk(tree)
                    if isinstance(n, _ast.Name) and n.id == name and isinstance(n.ctx, _ast.Load) and n not in inside]
            if uses:
                seen.add(name)
                found.append(_narapy_md_record(inner, 'in_function', outer, min(uses), lines,
                                               expectedIndent=outer.col_offset))
    return found


def _narapy_md_find(tree, lines):
    try:
        if _narapy_md_dynamic(tree):
            return []
        counts = _narapy_md_bindings(tree)
        return _narapy_md_methods(tree, lines, counts) + _narapy_md_functions(tree, lines, counts)
    except Exception:
        return []
