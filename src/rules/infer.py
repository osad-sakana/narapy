import ast as _ast

# Narapy 規則のための、控えめな型の推論。確定できないときは None を返す。
# 名前の型はスコープを分けず、ファイル内のすべての束縛が同じ型のときだけ確定する。

_NARAPY_TY_CALLS = {
    'int': 'int', 'float': 'float', 'str': 'str', 'bool': 'bool', 'list': 'list', 'dict': 'dict',
    'set': 'set', 'tuple': 'tuple', 'len': 'int', 'input': 'str', 'isinstance': 'bool', 'sorted': 'list',
    'any': 'bool', 'all': 'bool',
}
# 戻り値が None で、レシーバを書き換えるメソッド
_NARAPY_TY_MUTATORS = {
    'list': ('append', 'extend', 'insert', 'remove', 'sort', 'reverse', 'clear'),
    'set': ('add', 'update', 'discard', 'remove', 'clear'),
    'dict': ('update', 'clear'),
}
_NARAPY_TY_STR_PREDICATES = (
    'startswith', 'endswith', 'isdigit', 'isalpha', 'isalnum', 'isupper', 'islower', 'isspace', 'isdecimal', 'isnumeric',
)


def _narapy_ty_mutator_of(value):
    # value が「名前.変更メソッド(...)」なら (名前, メソッド名)
    if isinstance(value, _ast.Call) and isinstance(value.func, _ast.Attribute) \
            and isinstance(value.func.value, _ast.Name):
        return value.func.value.id, value.func.attr
    return None


def _narapy_ty_infer(node, types):
    if isinstance(node, _ast.Constant):
        return type(node.value).__name__
    if isinstance(node, _ast.JoinedStr):
        return 'str'
    for kinds, name in (((_ast.List, _ast.ListComp), 'list'), ((_ast.Dict, _ast.DictComp), 'dict'),
                        ((_ast.Set, _ast.SetComp), 'set'), ((_ast.Tuple,), 'tuple')):
        if isinstance(node, kinds):
            return name
    if isinstance(node, _ast.Name):
        return types.get(node.id)
    if isinstance(node, _ast.Call):
        if isinstance(node.func, _ast.Name):
            return None if node.func.id in types else _NARAPY_TY_CALLS.get(node.func.id)
        if isinstance(node.func, _ast.Attribute) and node.func.attr in _NARAPY_TY_STR_PREDICATES \
                and _narapy_ty_infer(node.func.value, types) == 'str':
            return 'bool'
        if isinstance(node.func, _ast.Attribute) and node.func.attr in ('split', 'rsplit', 'splitlines') \
                and _narapy_ty_infer(node.func.value, types) == 'str':
            return 'list'
        return None
    if isinstance(node, _ast.UnaryOp):
        if isinstance(node.op, _ast.Not):
            return 'bool'
        operand = _narapy_ty_infer(node.operand, types)
        return operand if operand in ('int', 'float') else None
    if isinstance(node, _ast.Compare):
        if all(isinstance(op, (_ast.Is, _ast.IsNot, _ast.In, _ast.NotIn)) for op in node.ops):
            return 'bool'
        # numpy などは比較が bool を返さないので、両辺が基本の型のときだけ
        basic = ('int', 'float', 'str', 'bool', 'NoneType', 'list', 'tuple')
        operands = [node.left, *node.comparators]
        return 'bool' if all(_narapy_ty_infer(o, types) in basic for o in operands) else None
    if isinstance(node, _ast.BoolOp):
        return 'bool' if all(_narapy_ty_infer(v, types) == 'bool' for v in node.values) else None
    if isinstance(node, _ast.BinOp):
        left, right = _narapy_ty_infer(node.left, types), _narapy_ty_infer(node.right, types)
        if left in ('int', 'float') and right in ('int', 'float'):
            return 'float' if isinstance(node.op, _ast.Div) or 'float' in (left, right) else 'int'
        if isinstance(node.op, _ast.Mult):
            # [0] * 5 のような繰り返し
            repeated = {left, right} - {'int'}
            if 'int' in (left, right) and len(repeated) == 1 and repeated <= {'list', 'str', 'tuple'}:
                return repeated.pop()
        return left if left == right and left in ('str', 'list') and isinstance(node.op, _ast.Add) else None
    return None


def _narapy_ty_bindings(tree):
    # 名前 → 代入する式の list。式が分からない束縛（引数・for など）は None
    bindings, handled = {}, set()
    for node in _ast.walk(tree):
        if isinstance(node, (_ast.Assign, _ast.AnnAssign)) and node.value is not None:
            targets = node.targets if isinstance(node, _ast.Assign) else [node.target]
            for target in targets:
                if isinstance(target, _ast.Name):
                    handled.add(id(target))
                    mutator = _narapy_ty_mutator_of(node.value)
                    # a = a.append(1) は別の規則で指摘するので、型の推論には数えない
                    if not (mutator and mutator[0] == target.id):
                        bindings.setdefault(target.id, []).append(node.value)
        elif isinstance(node, _ast.AugAssign) and isinstance(node.target, _ast.Name):
            handled.add(id(node.target))
        elif isinstance(node, _ast.AnnAssign):
            handled.add(id(node.target))
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Store) and id(node) not in handled:
            bindings.setdefault(node.id, []).append(None)
        elif isinstance(node, _ast.arg):
            bindings.setdefault(node.arg, []).append(None)
        elif isinstance(node, (_ast.FunctionDef, _ast.ClassDef, _ast.AsyncFunctionDef)):
            bindings.setdefault(node.name, []).append(None)
        elif isinstance(node, _ast.alias):
            bindings.setdefault((node.asname or node.name).split('.')[0], []).append(None)
        else:
            # match の取り出しと except ... as で入る値
            name = node.rest if isinstance(node, _ast.MatchMapping) else (
                node.name if isinstance(node, (_ast.MatchAs, _ast.MatchStar, _ast.ExceptHandler)) else None)
            if name:
                bindings.setdefault(name, []).append(None)
    return bindings


def _narapy_ty_types(bindings):
    # 別の名前を経由した代入があるので、変化がなくなるまで（上限つきで）繰り返す
    types = {name: None for name in bindings}
    for _ in range(3):
        for name, values in bindings.items():
            found = {None if v is None else _narapy_ty_infer(v, types) for v in values}
            types[name] = found.pop() if len(found) == 1 else None
    return types
