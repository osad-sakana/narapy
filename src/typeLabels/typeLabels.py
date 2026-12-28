import ast as _ast, json as _json, time as _time

import jedi as _jedi
from jedi.inference import syntax_tree as _jedi_syntax
from jedi.inference.base_value import NO_VALUES as _NO_VALUES

# 変数（代入する箇所と使う箇所）の型を jedi で推論する。学習用なので、間違った型を出すより何も出さない側に倒す。
_NARAPY_TYPE_MAX = 1000
_NARAPY_TYPE_BUDGET_SEC = 1.0
# エクスプローラーの別ファイルを置く場所（completion.worker.ts の PROJECT_DIR と同じ）
_NARAPY_PROJECT_DIR = '/narapy_project'
_NARAPY_ARITHMETIC = {'+', '-', '*', '/', '//', '%', '**'}


def _narapy_int_like(value):
    try:
        return not value.is_class() and value.name.string_name in ('int', 'bool')
    except Exception:
        return False


# 「不明にする」規則は補完の候補を減らすので、型名を出す推論の間だけ有効にする
_narapy_strict = False


def _narapy_non_negative(value):
    try:
        number = value.get_safe_value(default=None)
    except Exception:
        return False
    return isinstance(number, int) and number >= 0


def _narapy_patch_jedi():
    """jedi は `int * float` を左辺だけ見て int と推論するので、右辺の逆演算を使うように直す。
    片方の型が分からない四則演算は、もう片方の型にせず「不明」にする。直せなければ False"""
    if getattr(_jedi_syntax, '_narapy_patched', False):
        return True
    try:
        part = _jedi_syntax._infer_comparison_part
        whole = _jedi_syntax._infer_comparison
        reverse_names = _jedi_syntax.reverse_operator_to_magic_method
    except AttributeError:
        return False

    def patched_part(state, context, left, operator, right):
        op = str(getattr(operator, 'value', operator))
        if op in _NARAPY_ARITHMETIC and _narapy_int_like(left) and not _narapy_int_like(right):
            name = reverse_names.get(op)
            if name is None:
                return _NO_VALUES
            return right.py__getattribute__(name).execute_with_values(left)
        # int ** 負の数は float になる
        if _narapy_strict and op == '**' and _narapy_int_like(left) and not _narapy_non_negative(right):
            return _NO_VALUES
        return part(state, context, left, operator, right)

    def patched_whole(context, left_values, operator, right_values):
        op = str(getattr(operator, 'value', operator))
        if _narapy_strict and op in _NARAPY_ARITHMETIC and not (left_values and right_values):
            return _NO_VALUES
        return whole(context, left_values, operator, right_values)

    _jedi_syntax._infer_comparison_part = patched_part
    _jedi_syntax._infer_comparison = patched_whole
    _jedi_syntax._narapy_patched = True
    return True


_NARAPY_JEDI_PATCHED = _narapy_patch_jedi()


def _narapy_targets(tree):
    # self / cls は書き方の決まりごとなので出さない
    found = [n for n in _ast.walk(tree)
             if isinstance(n, _ast.Name) and not isinstance(n.ctx, _ast.Del) and n.id not in ('self', 'cls')]
    return sorted(found, key=lambda n: (n.lineno, n.col_offset))[:_NARAPY_TYPE_MAX]


_NARAPY_COMPREHENSIONS = (_ast.ListComp, _ast.SetComp, _ast.GeneratorExp, _ast.DictComp)


def _narapy_loops(tree):
    """(ループ変数, 回す対象, ループの中身) を、外側のループから順に返す"""
    for node in _ast.walk(tree):
        if isinstance(node, (_ast.For, _ast.AsyncFor)):
            yield node.target, node.iter, node.body
        elif isinstance(node, _NARAPY_COMPREHENSIONS):
            parts = [getattr(node, name) for name in ('elt', 'key', 'value') if hasattr(node, name)]
            for index, loop in enumerate(node.generators):
                yield loop.target, loop.iter, parts + loop.ifs + node.generators[index + 1:]


def _narapy_names(nodes):
    return [n for node in nodes for n in _ast.walk(node) if isinstance(n, _ast.Name)]


def _narapy_loop_roles(tree, places):
    """ループ変数には、宣言でもループの中で使う箇所でも、型の代わりに役割を出す。
    中で代入し直す変数は、型が変わりうるので使う箇所では型を出す"""
    roles = {}
    for target, iterable, body in _narapy_loops(tree):
        is_range = isinstance(iterable, _ast.Call) and isinstance(iterable.func, _ast.Name) and iterable.func.id == 'range'
        role = 'narapy_loop_count' if is_range else 'narapy_iterator'
        targets = [n for n in _narapy_names([target]) if isinstance(n.ctx, _ast.Store)]
        inside = _narapy_names(body)
        reassigned = {n.id for n in inside if isinstance(n.ctx, _ast.Store)}
        for declared in targets:
            roles[declared] = role
            for use in inside:
                if (use.id == declared.id and use.id not in reassigned and isinstance(use.ctx, _ast.Load)
                        and places[use][0] is places[declared][0]):
                    roles[use] = role
    return roles


# これより要素が多いタプルは、ラベルが長くなるので中身を出さない
_NARAPY_TUPLE_MAX = 4


def _narapy_tuple_items(name):
    """タプルの中身の型。1 つでも決まらなければ None（中身を出さない）"""
    try:
        values = list(name._name.infer())
        if len(values) != 1 or getattr(values[0], 'array_type', None) != 'tuple':
            return None
        # `tuple[int, ...]` のような注釈は要素数が分からないので、書かれたタプルだけを対象にする
        if type(values[0]).__name__ != 'SequenceLiteralValue':
            return None
        items = []
        for lazy in values[0].py__iter__():
            found = list(lazy.infer())
            kinds = {v.name.string_name for v in found}
            if len(kinds) != 1 or any(v.is_class() or v.is_function() or v.is_module() for v in found):
                return None
            kind = kinds.pop()
            if kind == 'int' and not _NARAPY_JEDI_PATCHED:
                return None
            items.append('None' if kind == 'NoneType' else kind)
            if len(items) > _NARAPY_TUPLE_MAX:
                return None
        return items or None
    except Exception:
        return None


def _narapy_single_type(script, line, col):
    try:
        # jedi は 1 つの Script で推論できる回数に上限があり、長いコードの後半が出なくなるので、毎回戻す
        script._inference_state.reset_recursion_limitations()
        script._inference_state.inferred_element_counts.clear()
        found = script.infer(line, col)
    except Exception:
        return None
    if not found or any(n.type != 'instance' for n in found):
        return None
    names = {n.name for n in found}
    if len(names) != 1:
        return None
    name = names.pop()
    if name == 'tuple':
        items = [_narapy_tuple_items(n) for n in found]
        if items[0] and all(i == items[0] for i in items):
            return 'tuple(%s)' % ','.join(items[0])
    if name == 'int' and not _NARAPY_JEDI_PATCHED:
        return None
    return 'None' if name == 'NoneType' else name


class _NarapyFlow(_ast.NodeVisitor):
    """名前ごとに、どのスコープのどのループの中にあるかを集める"""

    def __init__(self):
        self.scope = None
        self.loops = ()
        self.places = {}  # Name ノード -> (スコープ, 外側のループ)
        self.stores = {}  # (スコープ, 名前) -> 代入の Name ノード

    def visit_Name(self, node):
        self.places[node] = (self.scope, self.loops)
        if isinstance(node.ctx, _ast.Store):
            self.stores.setdefault((self.scope, node.id), []).append(node)

    def visit_scope(self, node):
        outer = self.scope, self.loops
        self.scope, self.loops = node, ()
        self.generic_visit(node)
        self.scope, self.loops = outer

    visit_FunctionDef = visit_AsyncFunctionDef = visit_ClassDef = visit_Lambda = visit_scope

    def visit_loop(self, node):
        outer = self.loops
        self.loops = outer + (node,)
        self.generic_visit(node)
        self.loops = outer

    visit_For = visit_AsyncFor = visit_While = visit_loop


def _narapy_resolve(node, flow, infer):
    """jedi はループの後ろの代入や、型の分からない分岐を黙って捨てるので、代入側と突き合わせる"""
    found = infer(node)
    if found is None:
        return None
    scope, loops = flow.places[node]
    stores = flow.stores.get((scope, node.id), [])
    if found == 'None':
        others = stores
    elif isinstance(node.ctx, _ast.Load):
        others = [s for s in stores if any(loop in flow.places[s][1] for loop in loops)]
    else:
        others = []
    return found if all(infer(other) == found for other in others) else None


def _narapy_type_labels(source):
    global _narapy_strict
    source = source.replace('\r\n', '\n').replace('\r', '\n')
    try:
        tree = _ast.parse(source)
        flow = _NarapyFlow()
        flow.visit(tree)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return _json.dumps({'status': 'syntax_error'})
    lines = source.split('\n')
    script = _jedi.Script(code=source, project=_jedi.Project(_NARAPY_PROJECT_DIR, added_sys_path=[_NARAPY_PROJECT_DIR]))
    deadline = _time.monotonic() + _NARAPY_TYPE_BUDGET_SEC
    cache = {}

    def head_of(node):
        # ast の列は UTF-8 のバイト、jedi は文字数、Monaco は UTF-16（1 始まり）
        return lines[node.lineno - 1].encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore')

    def infer(node):
        if node not in cache:
            # 時間切れの後は不明にする（突き合わせができないものも出さない）
            late = _time.monotonic() >= deadline
            cache[node] = None if late else _narapy_single_type(script, node.lineno, len(head_of(node)))
        return cache[node]

    labels = []
    _narapy_strict = True
    try:
        roles = _narapy_loop_roles(tree, flow.places)
        for node in _narapy_targets(tree):
            inferred = roles.get(node) or _narapy_resolve(node, flow, infer)
            if inferred is None:
                continue
            col = len(head_of(node).encode('utf-16-le')) // 2 + 1
            labels.append({'line': node.lineno, 'col': col,
                           'endCol': col + len(node.id.encode('utf-16-le')) // 2,
                           'name': node.id, 'type': inferred})
    finally:
        _narapy_strict = False
    # 初回は解析に時間がかかり途中で切れることがあるので、呼び出し側がもう一度頼めるように知らせる
    return _json.dumps({'status': 'ok', 'labels': labels, 'partial': _time.monotonic() >= deadline})
