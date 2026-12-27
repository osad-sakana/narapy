import ast as _ast, json as _json, time as _time

import jedi as _jedi
from jedi.inference import syntax_tree as _jedi_syntax
from jedi.inference.base_value import NO_VALUES as _NO_VALUES

# 変数（代入する箇所と使う箇所）の型を jedi で推論する。学習用なので、間違った型を出すより何も出さない側に倒す。
_NARAPY_TYPE_MAX = 1000
_NARAPY_TYPE_BUDGET_SEC = 1.0
_NARAPY_ARITHMETIC = {'+', '-', '*', '/', '//', '%', '**'}


def _narapy_int_like(value):
    try:
        return not value.is_class() and value.name.string_name in ('int', 'bool')
    except Exception:
        return False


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
        return part(state, context, left, operator, right)

    def patched_whole(context, left_values, operator, right_values):
        op = str(getattr(operator, 'value', operator))
        if op in _NARAPY_ARITHMETIC and not (left_values and right_values):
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
    if name == 'int' and not _NARAPY_JEDI_PATCHED:
        return None
    return 'None' if name == 'NoneType' else name


def _narapy_type_labels(source):
    source = source.replace('\r\n', '\n').replace('\r', '\n')
    try:
        tree = _ast.parse(source)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return _json.dumps({'status': 'syntax_error'})
    lines = source.split('\n')
    script = _jedi.Script(code=source)
    deadline = _time.monotonic() + _NARAPY_TYPE_BUDGET_SEC
    labels = []
    for node in _narapy_targets(tree):
        if _time.monotonic() >= deadline:
            break
        # ast の列は UTF-8 のバイト、jedi は文字数、Monaco は UTF-16（1 始まり）
        head = lines[node.lineno - 1].encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore')
        inferred = _narapy_single_type(script, node.lineno, len(head))
        if inferred is None:
            continue
        col = len(head.encode('utf-16-le')) // 2 + 1
        labels.append({'line': node.lineno, 'col': col,
                       'endCol': col + len(node.id.encode('utf-16-le')) // 2,
                       'name': node.id, 'type': inferred})
    return _json.dumps({'status': 'ok', 'labels': labels})
