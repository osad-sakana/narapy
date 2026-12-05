import ast as _ast, builtins as _builtins, difflib as _difflib, json as _json, symtable as _symtable, warnings as _warnings

# 入力中のコードを実行せずに調べ、初心者がよく踏む誤りを返す。
#   syntax: compile() が返す構文・インデントなどのエラー（Python は 1 件しか返さない）
#   undefined_name: どこにも束縛されていない名前（symtable と ast）
#   unused_comparison: 値を使っていない比較（== を代入のつもりで書いた可能性）
# 日本語の文言は TS 側で付ける。ここは種類と位置だけを返す。
# 誤検知より見逃しを選ぶ（import * ・どこかで束縛される名前は出さない）。

_NARAPY_MAX_DIAGNOSTICS = 50
# builtins には無いが、対話実行でふつうに使える名前
_NARAPY_EXTRA_NAMES = {
    'exit', 'quit', 'copyright', 'credits', 'license', 'help',
    '__file__', '__builtins__', '__doc__', '__spec__', '__loader__', '__package__',
}
_NARAPY_FLAGS = _ast.PyCF_ALLOW_TOP_LEVEL_AWAIT


def _narapy_utf16_col(line, code_points):
    # code_points は行頭からの文字数（コードポイント）。Monaco は UTF-16 の文字位置（1 始まり）
    return len(line[:code_points].encode('utf-16-le', 'surrogatepass')) // 2 + 1


def _narapy_ok(diagnostics):
    return _json.dumps({'status': 'ok', 'diagnostics': diagnostics})


def _narapy_line(lines, number):
    if not lines:
        return 1, ''
    number = min(max(number, 1), len(lines))
    return number, lines[number - 1]


def _narapy_syntax(error, lines):
    line_no, line = _narapy_line(lines, error.lineno or 1)
    msg = error.msg or ''
    offset = error.offset if isinstance(error.offset, int) and error.offset > 0 else 1
    start = _narapy_utf16_col(line, offset - 1)
    end_offset = getattr(error, 'end_offset', None)
    same_line = getattr(error, 'end_lineno', line_no) == line_no
    if msg.startswith('unexpected indent'):
        # 余分な字下げは、行頭の空白全体に波線を引く
        start = 1
        end = _narapy_utf16_col(line, len(line) - len(line.lstrip(' \t')))
    elif same_line and isinstance(end_offset, int) and end_offset > offset:
        end = _narapy_utf16_col(line, end_offset - 1)
    else:
        end = start + 1
    end = max(end, start + 1)
    return {
        'kind': 'syntax',
        'severity': 'error',
        'line': line_no,
        'col': start,
        'endLine': line_no,
        'endCol': end,
        'errorType': type(error).__name__,
        'msg': msg,
    }


def _narapy_node_span(node, lines):
    line_no, line = _narapy_line(lines, node.lineno)
    start = _narapy_utf16_col(line, len(line.encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore')))
    end_line = getattr(node, 'end_lineno', node.lineno)
    if end_line == node.lineno:
        end_text = line.encode('utf-8')[:node.end_col_offset].decode('utf-8', 'ignore')
        end = _narapy_utf16_col(line, len(end_text))
    else:
        end = _narapy_utf16_col(line, len(line))
    return line_no, start, max(end, start + 1)


def _narapy_walk_tables(table):
    yield table
    for child in table.get_children():
        yield from _narapy_walk_tables(child)


def _narapy_bound_names(source, tree):
    # どこかのスコープで束縛される名前。スコープは区別しない（見逃しを選ぶ）。
    # star は import * があるか
    bound, referenced, star = set(), set(), False
    root = _symtable.symtable(source, '<exec>', 'exec')
    for table in _narapy_walk_tables(root):
        for symbol in table.get_symbols():
            name = symbol.get_name()
            if symbol.is_referenced():
                referenced.add(name)
            if (symbol.is_assigned() or symbol.is_imported() or symbol.is_parameter()
                    or symbol.is_namespace() or symbol.is_declared_global()):
                bound.add(name)
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Name) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            bound.add(node.id)
        elif isinstance(node, _ast.ImportFrom):
            star = star or any(alias.name == '*' for alias in node.names)
        elif isinstance(node, (_ast.Global, _ast.Nonlocal)):
            bound.update(node.names)
    return bound, referenced, star


def _narapy_undefined_names(source, tree, lines):
    try:
        bound, referenced, star = _narapy_bound_names(source, tree)
    except Exception:
        return []
    if star:
        return []
    known = set(dir(_builtins)) | _NARAPY_EXTRA_NAMES
    missing = {
        name for name in referenced
        if name not in bound and name not in known and not (name.startswith('__') and name.endswith('__'))
    }
    if not missing:
        return []
    candidates = sorted((bound | set(dir(_builtins))) - {'__builtins__'})
    found = []
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Name) and isinstance(node.ctx, _ast.Load) and node.id in missing:
            line_no, start, end = _narapy_node_span(node, lines)
            matches = _difflib.get_close_matches(node.id, [c for c in candidates if c != node.id], 1, 0.7)
            found.append({
                'kind': 'undefined_name',
                'severity': 'error',
                'line': line_no,
                'col': start,
                'endLine': line_no,
                'endCol': end,
                'name': node.id,
                'suggestion': matches[0] if matches else None,
            })
    return found


def _narapy_unused_comparisons(tree, lines):
    found = []
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Expr) and isinstance(node.value, _ast.Compare):
            line_no, start, end = _narapy_node_span(node.value, lines)
            found.append({
                'kind': 'unused_comparison',
                'severity': 'warning',
                'line': line_no,
                'col': start,
                'endLine': line_no,
                'endCol': end,
            })
    return found


def _narapy_diagnose(source):
    try:
        lines = source.replace('\r\n', '\n').replace('\r', '\n').split('\n')
        source = '\n'.join(lines)
        with _warnings.catch_warnings():
            _warnings.simplefilter('ignore')
            try:
                compile(source, '<exec>', 'exec', _NARAPY_FLAGS, dont_inherit=True)
                tree = compile(source, '<exec>', 'exec', _NARAPY_FLAGS | _ast.PyCF_ONLY_AST, dont_inherit=True)
            except SyntaxError as error:
                return _narapy_ok([_narapy_syntax(error, lines)])
        found = _narapy_undefined_names(source, tree, lines) + _narapy_unused_comparisons(tree, lines)
        found.sort(key=lambda d: (d['line'], d['col']))
        return _narapy_ok(found[:_NARAPY_MAX_DIAGNOSTICS])
    except Exception:
        return _json.dumps({'status': 'failed'})
