# Narapy — Claude Code ガイド

Python学習向けWebアプリのプロトタイプ。フロントエンド完結型アーキテクチャ（サーバー不要）。

## 技術スタック

| レイヤー       | 技術                                                                |
| -------------- | ------------------------------------------------------------------- |
| ビルド         | Vite 6 + TypeScript (Vanilla TS、フレームワークなし)                |
| スタイル       | Tailwind CSS v4（`@tailwindcss/vite` プラグイン、設定ファイル不要） |
| Python実行     | Pyodide v0.27（Web Worker経由）                                     |
| パッケージ管理 | **pnpm のみ**（npm / yarn 禁止）                                    |

## ディレクトリ構造

```
narapy/
├── public/
│   ├── favicon.svg
│   └── exercises/          # 公式演習(.exercise)。?project=/exercises/xxx.exercise で開く
├── src/
│   ├── main.ts             # エントリポイント（各モジュール初期化・Worker通信）
│   ├── editor/             # Monaco エディタ・コード補完・フォントサイズ
│   ├── completion.worker.ts # Pyodide を使ったコード補完 Web Worker
│   ├── runner/             # 実行・Turtle/matplotlib 描画・エラー翻訳
│   ├── pygame/             # pygame-ce 実行（メインスレッドの専用Pyodide・モーダル・ウォッチドッグ。詳細は下記）
│   ├── pyodide/            # Pyodide 連携（Turtle互換モジュール、採点エンジン）
│   ├── pyodide.worker.ts   # Pyodide を動的 import で初期化する Web Worker
│   ├── lib/                # Pyodide ローダーなど共通ユーティリティ
│   ├── explorer/           # ファイルエクスプローラー・アップロード
│   ├── format/             # 整形ボタン(autopep8)。Python側は補完Worker(completion.worker.ts)のPyodideで実行、結果はexecuteEditsの最小差分で反映
│   ├── syntaxChips/        # 構文ハイライト（予約語・記号のチップ＋日本語ラベル。tokenize→scan は DOM/Monaco に触れない純粋関数、Monaco 接続は controller.ts。対象語の網羅は coverage.ts と coverage.test.ts、色は chipColors.ts と style.css の `.narapy-chip-*`（ずれると test が落ちる）。ラベルの重なりは labelOverlap.ts で見積もって省く）
│   ├── names/              # 名前の下線（書き換えられる値＝点線／関数＝実線）。スコープ解決は nameMarks.py（補完Workerの Pyodide で ast を使う）、結果は requester/result/controller。構文エラー時は前の下線を残す
│   ├── typeLabels/         # 変数の上に出す型名（代入と使用の両方）。推論は typeLabels.py（補完Workerの jedi。`int * float` を int とする jedi の誤りは二項演算を差し替えて直し、決まらない型は出さない。エクスプローラーの別ファイルは lib/projectFiles.ts で Worker の /narapy_project へ渡し、jedi の Project として読む。sys.path には入れない）。構文ハイライトと連動
│   ├── inputHint/          # 入力中のヒント（いま書くものを吹き出しで出す。kururi のプレイグラウンドと同じ発想。hint.ts は行頭からカーソルまでを見る純粋関数、Monaco 接続は widget.ts。syntaxChips/controller.ts が isActive を渡して構文ハイライトと連動）
│   ├── lint/               # 字下げの間違いで def が別の場所にある推測（misplacedDef.py。実行前の結果を runner/runHints.ts で実行時エラーにも使う）、() 付け忘れ警告（Python ast を補完Workerで実行→Monaco黄色波線＋実行ログ。講師モードではOFF。issue #93）
│   ├── rules/              # Narapy 規則（issue #127。既定で有効でチェックボックスから切れる。違反は実行不可・提案は実行可）と、常に検知する確実なエラー。Python(補完Worker)は diagnose.py の後に infer→certain→naming→constants→hints→structure→suggest→rules の順で読み込み、接頭辞 _narapy_rl_ / _nm_ / _ty_ / _ce_ / _cn_ / _ht_ / _st_ / _sg_ で衝突を避ける。日本語の文言は describeRule.ts / describeRuntime.ts。誤検知より見逃しを選ぶ
│   ├── messages/           # /messages（エラー・規則のメッセージ一覧と検索）。文言は持たず実際の生成関数に samples.ts の例を渡す。ルールを足したら samples.ts にも足す（catalog.test.ts が落ちる）
│   ├── problems/           # エラー行を見て具体的な説明を作る syntaxAdvice / indentAdvice（入力中と実行時で共有）と、実行ログ上の問題カード（Kururi風。何が／原因／直し方の3段＋コード抜粋）。problemView は純粋関数、DOM は problemPanel.ts。入力中の診断（lint/diagnose*）と実行時エラー（runner/log.ts）の両方が使う。原因文は runner/errorReasons.ts
│   ├── fileio/             # .narapy / .exercise プロジェクト入出力
│   ├── exercise/           # 演習(.exercise)の読込検知・問題文表示・採点結果表示（詳細はdocs/exercise-format.md）
│   ├── urlload/            # URLの #code= / #project= / ?project=<URL> 読み込み
│   ├── makeUrl/            # /make-url（共有リンク生成ページ）のロジック
│   ├── makeExercise/       # /make-exercise（演習リンク生成ページ）のロジック
│   ├── indentViz/          # インデント構造サイドパネル（常時反映・幅リサイズ可。issue #84。logicalLines→parse→chains/highlight→render は純粋関数中心、DOM接続は panel.ts。Scratch風ブロックの形は style.css の .viz-*、塗りの色は style.ts）
│   ├── layout/             # パネルレイアウト（split.js、状態をlocalStorageに永続化）
│   ├── about/              # ライセンス表示
│   ├── theme/              # カラーパレット・テーマ切り替え
│   └── style.css           # Tailwind v4 向けグローバルスタイル
├── index.html              # メイン画面（エディタ + ログ）
├── vite.config.ts
├── tsconfig.json
└── package.json
```

## 開発コマンド

```bash
# 開発サーバー起動
pnpm dev

# プロダクションビルド
pnpm build

# 型チェック
pnpm typecheck

# テスト実行
pnpm test
```

## アーキテクチャ上の重要事項

### COOP/COEP ヘッダー

`SharedArrayBuffer`（Pyodide に必要）のため `vite.config.ts` の `server.headers` に以下を設定済み。
本番は S3 + CloudFront で配信する。`.github/workflows/deploy.yml` が OIDC でデプロイ用ロールを引き受け、
`dist/` を S3 へ同期して CloudFront のキャッシュを無効化する。ヘッダーは CloudFront の
Response Headers Policy で付与し、`coi-serviceworker.js` は保険として残している（クロスオリジン分離済みなら何もしない）。
`/make-url` などの拡張子なしパスは CloudFront Function（viewer request）が `.html` へ補完する。
ロール ARN・バケット名・ディストリビューション ID は GitHub Variables（`AWS_ROLE_ARN` / `S3_BUCKET` / `CLOUDFRONT_DISTRIBUTION_ID`）。OGP の絶対URL用に `SITE_URL` も Variables で渡す（`src/build/ogpMeta.ts`。未設定なら og:url / og:image を出さない）。
デプロイ・確認・ロールバック・初期構築・トラブルシュートの手順は `docs/deploy.md`。公開リポジトリなので実際の ID や ARN は書かない。

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

### Pyodide Web Worker

`type: 'module'` の Worker では `importScripts()` が禁止。`/* @vite-ignore */` コメント付きの dynamic `import()` で CDN から読み込んでいる。

### ステップ実行トレース（src/pyodide/traceModule.ts, traceRun.ts, src/stepper/, src/trace/）

CPython 標準の `sys.settrace` を使い、実行を1回完走させながら全ステップ（行・変数）を
JSON に記録し、メインスレッド側でスクラブ再生する record-then-replay 方式。

- `sys.settrace()` はそれを呼び出した「現在のフレーム」自体はトレースしない
  （既にアクティブなフレームには局所トレース関数がインストールされないため）。そのため
  settrace の呼び出しと実際にトレースしたいコードの実行を必ず別フレーム（`exec()`）で行う。
- `co_filename` は `compile()` 時に指定したファイル名がそのまま使われる。ユーザーコードは
  仮想パス（`traceRun.ts` の `TRACE_FILENAME`）で compile し、'call' イベントでこのファイル名
  との**完全一致**を判定する（MVPでは単一ファイルのみ追跡。他ファイルはimportしても追跡対象外
  になり、誤って現在のファイルの行としてハイライトされることを防ぐ）。
- ステップ数の上限（800）に達すると `sys.settrace(None)` して残りを全速で完走させる
  （`while True:` などの無限ループでもブラウザが固まらないようにするため）。CPython 3.12の
  PEP 709（内包表記のインライン化）により、内包表記1行の反復ごとに'line'イベントが発生する
  ため、大きめの内包表記（`[x*x for x in range(10000)]`等）だけで上限を使い切り、以降の行が
  記録されないことがある（既知の制約。将来的に「同一行の連続反復を1ステップに畳む」等の対応
  が必要）。
- 停止操作（`gracefulStop`、KeyboardInterrupt 注入）は Worker を終了させないため、settrace が
  残ったまま次の実行に持ち込まれるおそれがある。Python 側の `finally` に加えて、
  `pyodide.worker.ts` の `onmessage` 冒頭で毎回 `sys.settrace(None)` を呼ぶ防御を入れている。
  これを削除しないこと（削除すると以降の通常実行が静かに数十倍遅くなる）。
- トレーサ内部（`_Recorder` 等）は `_narapy_trace` という独立モジュールとして
  `sys.modules` に登録し、`__main__`（`pyodide.globals`）を汚さない。一方ユーザーコードは
  `__main__` の `globals()` で `exec` する（`customInput` を差し込んだ `input` 等の既存の
  グローバル状態を保つため）。新しい namespace で exec しないこと。
- トレース対象のコードは `exec()` 経由で実行するため、top-level `await` は使えない
  （通常実行の `runPythonAsync` とは異なる制約）。
- Pyodide 初期化直後（ユーザーコードを一度も実行する前）の globals のキー集合
  （`pyodide.worker.ts` の `pristineGlobalNames`）を記録し、`input` や `_pyodide_core` などの
  フレームワーク注入名をユーザー変数と区別して除外している。実行時点の `globals().keys()` を
  使うと、直前の通常実行で定義したユーザー変数まで消えてしまうため使わないこと。
- `EXTRACT_FIGS_CODE` / `EXTRACT_TURTLE_CODE`（`pyodide.worker.ts`）は import・一時変数を
  すべて関数内に閉じ込めること。トップレベルに置くと `__main__` に残り、次回以降のステップ
  実行の変数一覧にトレーサ自身の内部状態（`_sys`/`_out`等）が混入する。関数名自体は "__" で
  始まり終わるため `traceModule.ts` の除外フィルタに含まれる。
- 値の `repr()` は `reprlib.Repr` の独自サブクラス（`_NarapyRepr`）を使う。素の `repr()` は
  巨大なコレクションで全長を構築してから切るため計算コストに上限が無い。`reprlib.Repr` 標準の
  `repr_dict`/`repr_set`/`repr_frozenset` も `islice` の前に全要素を並べ替えるため実質 O(n) の
  ままで、`Counter`/`OrderedDict`/`defaultdict` 等の dict/set サブクラスは `repr_instance` 経由で
  同じ問題を起こす。`_NarapyRepr` はこれらを `itertools.islice` で直接打ち切ることで回避している
  ため、このクラスの実装を素の `reprlib.Repr` に戻さないこと。`repr_instance` の判定は
  `collections.abc.Mapping`/`MappingView`/`Set` を使い、`isinstance(x, dict)` のような厳密な型
  判定や「要素数が閾値を超える場合のみ迂回」というサイズガードを**復活させないこと**
  （dict.keys()等のビュー・UserDict・キー数少値巨大なdefaultdictを再び取りこぼす上、
  自己参照するCounter（`v=Counter(); v['self']=v`）でPyodideランタイムごと即死する
  再現可能なバグも再発する。`Counter.__repr__` は毎回新しい dict を作るため CPython の循環
  参照検出（`Py_ReprEnter`）が効かず、素の `repr()` に落ちるとWASM上でJSスタックが尽きる）。
  既知のトレードオフ: このため `defaultdict` は `default_factory` の表示（`<class 'int'>`等）を
  失い、`Counter` の変数パネル表示順は挿入順（`print()` の most_common 順とは異なる）。
- 標準出力（print）はステップの進行に同期させている。トレース対象コードの実行中は
  `contextlib.redirect_stdout()` で `sys.stdout` を `_Recorder` 内の `io.StringIO` へ差し替え、
  既存の pyodide stdout コールバック（実行ログへのライブ配信）を経由させない。各ステップを
  記録するたびにバッファの差分を `TraceStep.stdout` として持たせ、UI 側
  （`trace/session.ts` の `cumulativeStdout()`）は先頭から現在のステップまでの `stdout` を
  連結して「ここまでの出力」として表示する。ステップ上限による打ち切り後に全速実行された
  分の出力はどのステップにも紐付かないため、`TraceResult.trailingStdout` として別枠で持ち、
  最終ステップに到達したときだけ末尾へ付け足す。通常実行（`mode !== 'trace'`）は redirect_stdout
  の対象外で、従来どおり実行ログへライブ配信される。
- MVP では関数呼び出しスタックの可視化・実行中の turtle 段階描画は対象外
  （turtle/matplotlib の描画結果は通常実行と同様、完了後にモーダルで表示される）。

### pygame-ce の実行（src/pygame/、issue #73 / #74）

`import pygame` を含むコードの**通常実行だけ**は Worker ではなく、メインスレッドの専用 Pyodide
（`pygameRunner.ts`）で全画面モーダル（`pygameModal.ts`）内の canvas に描画する。
通常実行の Worker とは別インスタンスで、pygame-ce は Pyodide v0.27.0 同梱の 2.4.1。

- **Worker では動かさない**。SDL は canvas と DOM を要求し、Worker で `set_mode` すると異常終了して
  実行ボタンも復帰しなくなる。そのためステップ実行・採点は `detect.ts` の `routeRun()` で
  pygame 使用コードを実行前に弾き、理由をログへ出す。新しい実行モードを足すときは必ず `routeRun` を通すこと。
- **同期ループ（`await` なしの `while True:`）は JSPI の `run_sync` で動かす**。`pythonSources.ts` が
  `pygame.display.flip/update`・`event.get/pump/poll/wait`・`Clock.tick`・`time.sleep`・`pygame.time.wait/delay` を
  パッチし、呼ばれるたびにブラウザへ制御を返す（5ms に 1 回へ間引き、`tick` は必ず返す）。
  - ゲームは必ず `runPythonAsync` 経由で開始する。`asyncio.ensure_future` した Task 内では
    `run_sync` が使える保証がない。`can_run_sync()` は呼び出しのたびに確認する（非対応なら元の関数と同じ挙動）。
  - JSPI 非対応ブラウザ（Firefox・Safari 等）は `session.syncLoop === false` となり、
    `await asyncio.sleep(0)` でループを回す従来の書き方が必要。固まったときの案内もモード別に出し分ける。
  - `Clock` は C 型で属性を差し替えられないため、`tick` だけ制御を返す委譲クラスで置き換えている。
- **停止は停止フラグ（`__narapy_pygame_stop__`）で行う**。JS が立て、パッチ済み関数が見て
  `KeyboardInterrupt` を投げる。await で止まっている非同期ループには `Task.cancel()` を併用する。
  **停止操作で interrupt buffer（SIGINT）を使わないこと**: yield 中の SIGINT は Pyodide の
  イベントループ内部（`webloop`）や `cancel()` 自身の `runPython` に当たって例外になり、
  モーダルが閉じなくなる。`cancel()` は失敗してもモーダルを閉じられるよう例外を投げない。
- **実行は直列化する**（`pygameRunner.ts` の `runQueue`）。モーダルを閉じても停止は協調的・非同期なので、
  古い実行が生きている間に次の実行が FS・canvas・停止フラグへ触ると 2 つのゲームが混ざる。
  - 起動前にモーダルが閉じられた実行は起動しない（`shouldAbort`）。起動してから `cancel` しても、
    `await` しかしないコードは停止フラグを見ないため止まらず、順番待ちを塞ぐ。
  - 停止後 `STOP_TIMEOUT_MS`（5 秒）たっても前の実行が終わらない場合（`try: ... except: pass` が停止を
    握りつぶす等）は、その Pyodide を見限って作り直す。古いインスタンスの出力・通知は `instanceId`（世代）の
    不一致で遮断する。待ち続けると以降の実行がすべて止まる。
  - 停止フラグ検知時は、例外を投げる前に `run_sync` で制御を返す。`except:` に握りつぶされてもタブが固まらない。
- **ウォッチドッグ**（`watchdog.ts` / `watchdog.worker.ts` / `stallMonitor.ts`）が、yield しないループ
  （`while True: pass` 等）でメインスレッドが固まったときの唯一の復帰手段。メインスレッドの心拍を
  別 Worker が SharedArrayBuffer 越しに監視し、5 秒止まったら interrupt buffer に SIGINT を書く
  （ブロック中のコードを止めるのが目的なので、ここでだけ interrupt buffer を使う）。
  - ウォッチドッグ Worker は**実行を始める前に起動完了（`ready`）を待つ**。メインスレッドが固まった後では
    Worker の起動が間に合わず、監視が一度も働かない。
  - タブ非表示中は計測を止めず**閾値を 90 秒に延ばす**。止めると、非表示中に固まったとき
    「表示に戻った」通知を処理できず永久に復帰できなくなる（90 秒はバックグラウンドタイマーの
    1 分に 1 回の間引きより長い）。
- ユーザーコードは通常実行と同じファイル名 `<exec>` で compile する。`errorTranslator` が
  `File "<exec>", line N` から行番号を抽出するため、別名だとラッパー側の行番号を拾ってしまう。
- エクスプローラー上のファイル（画像・フォント・`.py`）は `fsSync.ts` が `/home/pyodide` へ書き込む。
  メインスレッドの Pyodide は実行をまたいで FS が残るため、前回書いて今回無くなったファイルを削除し、
  直下の `.py` は `sys.modules` から外して編集後の内容が再 import されるようにしている。
- SDL は `document.title` を書き換えるので、モーダル表示中は `MutationObserver` で元のタイトルへ戻し、
  `set_caption` の内容はモーダルのタイトルに表示する。`Escape` はゲームのキー入力に使えるよう閉じる操作にしない。

### ビルドターゲット（`esnext`）

`vite-plugin-top-level-await` を廃止したため、`vite.config.ts` の `build.target: 'esnext'` が
`src/main.ts` のトップレベル `await`（`initStore()` / `applyUrlLoad()`）をネイティブESMのトップレベル
awaitとしてそのまま出力する唯一の手段になっている。`target` を下げるとビルドが壊れる。

### カラーパレットとテーマ

配色の単一の真実は `src/theme/palette.ts`（`DARK_PALETTE` / `LIGHT_PALETTE`）。
`src/style.css` が同じ値を `@theme`（ダーク＝既定）と `:root[data-theme='light']` /
`@media (prefers-color-scheme: light) :root:not([data-theme])` にミラーし、
Tailwind ユーティリティ（`bg-panel` / `text-muted` / `border-line` …）を生成する。

- **CSS から TS は import できない**ため、この 2 箇所の重複だけは避けられない。
  ずれると `src/theme/palette.test.ts` が落ちる（両方を必ず同時に直すこと）。
- Monaco のテーマ定義は CSS 変数を解釈できず **hex を要求する**。
  リファレンスの oklch 値は hex に変換して `palette.ts` に持っている。oklch を書かないこと。
- テーマ選択は `src/theme/index.ts`。`system` のときは `data-theme` 属性を**外し**、
  CSS のメディアクエリに任せる（CSP でインラインスクリプトを禁止しているため、
  JS 実行前のちらつきを CSS だけで防ぐ必要がある）。
- Monaco には `onThemeChange()` で通知して `setTheme()` させる。

## コーディング規約

- イミュータブルパターンを徹底（オブジェクトの直接変更禁止）
- ファイルは 800 行以内、関数は 50 行以内
- `console.log` は残さない
- コメントは「なぜ」が自明でない箇所のみ
- 1作業ごとにコミットすること
