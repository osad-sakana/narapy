import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { buildOgpTags } from './src/build/ogpMeta'

const root = fileURLToPath(new URL('.', import.meta.url))

// og:url / og:image は絶対URLが必要。本番ドメインは公開リポジトリに書かず、環境変数 SITE_URL から注入する。
// 対象はメイン画面（index.html）のみ。SITE_URL 未設定なら何も足さない。
function ogpPlugin(): Plugin {
  return {
    name: 'narapy-ogp',
    transformIndexHtml(html, ctx) {
      if (!ctx.filename.endsWith('/index.html')) return html
      const tags = buildOgpTags(process.env.SITE_URL)
      return tags ? html.replace('</head>', `    ${tags}\n  </head>`) : html
    },
  }
}

export default defineConfig({
  // ドメイン直下に配置するため常にルート
  base: '/',

  plugins: [
    tailwindcss(),
    ogpPlugin(),
    // Monaco ワーカーは editor/index.ts で MonacoEnvironment を直接セットして管理する
    // (vite-plugin-monaco-editor のinlineスクリプト注入はCSPに違反するため不使用)
  ],

  server: {
    headers: {
      // SharedArrayBuffer（Pyodide）と WASM スレッドに必要な Cross-Origin 分離ヘッダー
      // S3/CloudFront デプロイ時も同様に設定すること
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      // Content Security Policy
      // unsafe-eval: Monaco Editor / Pyodide が動的コード評価を必要とするため必須
      // blob: / cdn.jsdelivr.net: Pyodide を CDN + Blob URL 経由でロードするため必要
      // connect-src cdn.jsdelivr.net: Pyodide パッケージのダウンロード
      // connect-src files.pythonhosted.org pypi.org: micropip によるパッケージインストール
      // connect-src https:: ?project=<URL> (issue #32) で任意の外部サイトが提供する .narapy を
      // fetch するため。取得先はCORS(Access-Control-Allow-Origin)必須なので任意originへの
      // 送信ではなく読み取りのみが許可される点に注意
      'Content-Security-Policy': [
        "default-src 'self'",
        // blob: はworker内部のdynamic import()にのみ使用 → worker-srcで許可済みのためscript-srcから除外
        "script-src 'self' 'unsafe-eval' cdn.jsdelivr.net",
        "worker-src 'self' blob:",
        "img-src 'self' data: blob:",
        "style-src 'self' 'unsafe-inline' fonts.googleapis.com",
        "font-src 'self' fonts.gstatic.com data:",
        "connect-src 'self' https: cdn.jsdelivr.net files.pythonhosted.org pypi.org",
        "frame-src 'none'",
        "object-src 'none'",
        // 他サイトへ埋め込めるのは講座サイトだけ（本番は CloudFront のヘッダーで同じ値を付ける。docs/deploy.md）
        "frame-ancestors 'self' https://osad-sakana.github.io",
      ].join('; '),
    },
  },

  build: {
    // esnext: main.ts のトップレベル await（initStore / applyUrlLoad）をネイティブESMの
    // トップレベル await としてそのまま出力するために必須（vite-plugin-top-level-await 廃止後、
    // このターゲット設定自体がTLAを合法にする唯一の手段になった）
    target: 'esnext',
    rollupOptions: {
      // /make-url (共有リンク生成ページ, issue #32) / /make-exercise (演習作成ページ, issue #65) / /messages (メッセージ一覧)
      // を静的マルチページとしてビルド対象に含める
      input: {
        main: `${root}index.html`,
        makeUrl: `${root}make-url.html`,
        makeExercise: `${root}make-exercise.html`,
        messages: `${root}messages.html`,
      },
    },
  },

  worker: {
    // iife形式にすることでViteがmodule workerにHMRクライアントを注入しなくなる
    // （module workerへのHMR注入はdocument未定義エラーを起こすため）
    // workers内では top-level await を使わないこと（iife format は TLA 非対応）
    format: 'iife',
  },
})
