import ast as _ast, builtins as _builtins, difflib as _difflib, json as _json, symtable as _symtable, warnings as _warnings

# 入力中のコードを実行せずに調べ、初心者がよく踏む誤りを返す。
#   syntax: compile() が返す構文・インデントなどのエラー（Python は 1 件しか返さない）
#   undefined_name: どこにも束縛されていない名前（symtable と ast）
#   unused_comparison: 値を使っていない比較（== を代入のつもりで書いた可能性）
#   call_arguments: 同じファイルの def を呼ぶときの、引数の足りなさ・多すぎ（実行すれば必ず TypeError）
# 補完 Worker は他の Python（missingCall.py など）と同じグローバルへ読み込むので、公開する関数以外は
# _narapy_dg_ / _NARAPY_DG_ の接頭辞にして、他のファイルの同名の関数を上書きしないようにする。
# 日本語の文言は TS 側で付ける。ここは種類と位置だけを返す。
# 誤検知より見逃しを選ぶ（import * ・どこかで束縛される名前は出さない）。

_NARAPY_DG_MAX_DIAGNOSTICS = 50
# builtins には無いが、対話実行でふつうに使える名前
_NARAPY_DG_EXTRA_NAMES = {
    'exit', 'quit', 'copyright', 'credits', 'license', 'help',
    '__file__', '__builtins__', '__doc__', '__spec__', '__loader__', '__package__',
}
_NARAPY_DG_FLAGS = _ast.PyCF_ALLOW_TOP_LEVEL_AWAIT


def _narapy_dg_utf16_col(line, code_points):
    # code_points は行頭からの文字数（コードポイント）。Monaco は UTF-16 の文字位置（1 始まり）
    return len(line[:code_points].encode('utf-16-le', 'surrogatepass')) // 2 + 1


def _narapy_dg_ok(diagnostics):
    return _json.dumps({'status': 'ok', 'diagnostics': diagnostics})


def _narapy_dg_line(lines, number):
    if not lines:
        return 1, ''
    number = min(max(number, 1), len(lines))
    return number, lines[number - 1]


def _narapy_dg_syntax(error, lines):
    line_no, line = _narapy_dg_line(lines, error.lineno or 1)
    msg = error.msg or ''
    offset = error.offset if isinstance(error.offset, int) and error.offset > 0 else 1
    start = _narapy_dg_utf16_col(line, offset - 1)
    end_offset = getattr(error, 'end_offset', None)
    same_line = getattr(error, 'end_lineno', line_no) == line_no
    if msg.startswith('unexpected indent'):
        # 余分な字下げは、行頭の空白全体に波線を引く
        start = 1
        end = _narapy_dg_utf16_col(line, len(line) - len(line.lstrip(' \t')))
    elif same_line and isinstance(end_offset, int) and end_offset > offset:
        end = _narapy_dg_utf16_col(line, end_offset - 1)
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
        'sourceLine': line,
    }


def _narapy_dg_node_span(node, lines):
    line_no, line = _narapy_dg_line(lines, node.lineno)
    start = _narapy_dg_utf16_col(line, len(line.encode('utf-8')[:node.col_offset].decode('utf-8', 'ignore')))
    end_line = getattr(node, 'end_lineno', node.lineno)
    if end_line == node.lineno:
        end_text = line.encode('utf-8')[:node.end_col_offset].decode('utf-8', 'ignore')
        end = _narapy_dg_utf16_col(line, len(end_text))
    else:
        end = _narapy_dg_utf16_col(line, len(line))
    return line_no, start, max(end, start + 1)


def _narapy_dg_walk_tables(table):
    yield table
    for child in table.get_children():
        yield from _narapy_dg_walk_tables(child)


def _narapy_dg_bound_names(source, tree):
    # どこかのスコープで束縛される名前。スコープは区別しない（見逃しを選ぶ）。
    # star は import * があるか
    bound, referenced, star = set(), set(), False
    root = _symtable.symtable(source, '<exec>', 'exec')
    for table in _narapy_dg_walk_tables(root):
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


def _narapy_dg_similar(name, candidates):
    # 大文字・小文字だけが違う名前を先に探す（Len や PRINT は類似度では見つからない）
    others = [c for c in candidates if c != name]
    same = [c for c in others if c.casefold() == name.casefold()]
    if same:
        return same if len(same) == 1 else []
    return _difflib.get_close_matches(name, others, 1, 0.7)


def _narapy_dg_undefined_names(source, tree, lines):
    try:
        bound, referenced, star = _narapy_dg_bound_names(source, tree)
    except Exception:
        return []
    if star:
        return []
    known = set(dir(_builtins)) | _NARAPY_DG_EXTRA_NAMES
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
            line_no, start, end = _narapy_dg_node_span(node, lines)
            matches = _narapy_dg_similar(node.id, candidates)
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


def _narapy_dg_unused_comparisons(tree, lines):
    found = []
    for node in _ast.walk(tree):
        if isinstance(node, _ast.Expr) and isinstance(node.value, _ast.Compare):
            line_no, start, end = _narapy_dg_node_span(node.value, lines)
            found.append({
                'kind': 'unused_comparison',
                'severity': 'warning',
                'line': line_no,
                'col': start,
                'endLine': line_no,
                'endCol': end,
            })
    return found


def _narapy_dg_binding_counts(tree):
    # 名前ごとの「束縛の数」と、def の数。クラス内の def・デコレータ付き def は
    # 呼び出しの形を決められないので、別の束縛として数える（その名前は検査しない）
    others, defs = {}, {}

    def bump(table, name):
        table[name] = table.get(name, 0) + 1

    def visit(node, in_class):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            if in_class or node.decorator_list:
                bump(others, node.name)
            else:
                bump(defs, node.name)
        elif isinstance(node, _ast.ClassDef):
            bump(others, node.name)
        elif isinstance(node, _ast.Name) and isinstance(node.ctx, (_ast.Store, _ast.Del)):
            bump(others, node.id)
        elif isinstance(node, _ast.arg):
            bump(others, node.arg)
        elif isinstance(node, (_ast.Import, _ast.ImportFrom)):
            for alias in node.names:
                bump(others, (alias.asname or alias.name).split('.')[0])
        elif isinstance(node, (_ast.Global, _ast.Nonlocal)):
            for name in node.names:
                bump(others, name)
        elif isinstance(node, _ast.ExceptHandler) and node.name:
            bump(others, node.name)
        for child in _ast.iter_child_nodes(node):
            visit(child, isinstance(node, _ast.ClassDef))

    visit(tree, False)
    return others, defs


def _narapy_dg_call_problem(func, call):
    # 呼び出し call が def func の引数に合わないとき、診断の中身を返す。合うなら None
    if any(isinstance(a, _ast.Starred) for a in call.args) or any(k.arg is None for k in call.keywords):
        return None
    args = func.args
    positional = [a.arg for a in args.posonlyargs + args.args]
    posonly = {a.arg for a in args.posonlyargs}
    given_keywords = {k.arg for k in call.keywords}
    given = len(call.args)
    if given > len(positional) and args.vararg is None:
        return {'problem': 'too_many', 'expected': len(positional), 'given': given}
    required_from = len(positional) - len(args.defaults)
    missing = [
        name for i, name in enumerate(positional)
        if i >= given and i < required_from and not (name in given_keywords and name not in posonly)
    ]
    missing += [
        a.arg for a, default in zip(args.kwonlyargs, args.kw_defaults)
        if default is None and a.arg not in given_keywords
    ]
    return {'problem': 'missing', 'missing': missing} if missing else None


def _narapy_dg_call_arguments(tree, lines):
    others, defs = _narapy_dg_binding_counts(tree)
    functions = {}
    for node in _ast.walk(tree):
        if isinstance(node, (_ast.FunctionDef, _ast.AsyncFunctionDef)):
            if defs.get(node.name) == 1 and node.name not in others:
                functions[node.name] = node
    found = []
    for node in _ast.walk(tree):
        if not (isinstance(node, _ast.Call) and isinstance(node.func, _ast.Name) and node.func.id in functions):
            continue
        problem = _narapy_dg_call_problem(functions[node.func.id], node)
        if problem is None:
            continue
        line_no, start, end = _narapy_dg_node_span(node, lines)
        found.append({
            'kind': 'call_arguments',
            'severity': 'error',
            'line': line_no,
            'col': start,
            'endLine': line_no,
            'endCol': end,
            'name': node.func.id,
            **problem,
        })
    return found


def _narapy_diagnose(source):
    try:
        lines = source.replace('\r\n', '\n').replace('\r', '\n').split('\n')
        source = '\n'.join(lines)
        with _warnings.catch_warnings():
            _warnings.simplefilter('ignore')
            try:
                compile(source, '<exec>', 'exec', _NARAPY_DG_FLAGS, dont_inherit=True)
                tree = compile(source, '<exec>', 'exec', _NARAPY_DG_FLAGS | _ast.PyCF_ONLY_AST, dont_inherit=True)
            except SyntaxError as error:
                return _narapy_dg_ok([_narapy_dg_syntax(error, lines)])
        found = (
            _narapy_dg_undefined_names(source, tree, lines)
            + _narapy_dg_unused_comparisons(tree, lines)
            + _narapy_dg_call_arguments(tree, lines)
            + _narapy_md_find(tree, lines)
        )
        found.sort(key=lambda d: (d['line'], d['col']))
        return _narapy_dg_ok(found[:_NARAPY_DG_MAX_DIAGNOSTICS])
    except Exception:
        return _json.dumps({'status': 'failed'})
