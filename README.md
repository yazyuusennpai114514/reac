# 画像選択CAPTCHA（Cloudflare Workers版）

## デプロイ

```
npm install
npx wrangler login
npx wrangler secret put CAPTCHA_SECRET        # 長いランダム値。例: openssl rand -hex 32
npx wrangler secret put CAPTCHA_SITE_SECRET   # 別サーバーから /captcha/siteverify を使うときだけ
npm run deploy
```

デプロイすると `https://image-captcha.（あなたのサブドメイン）.workers.dev` で動く。独自ドメインにするなら `wrangler.toml` に `routes` を足す。

`CAPTCHA_SECRET` を入れ忘れると、API は 500（`CAPTCHA_SECRET is not set`）を返す。

## 自分のフォームに組み込む

```html
<form>
  ...
  <div data-captcha></div>
</form>
<script src="https://（WorkerのURL）/captcha/widget.js"></script>
```

認証に成功すると、フォームに `captcha_token` が入る。**フォームを受け取るサーバーで、必ず検証すること。**

```
POST https://（WorkerのURL）/captcha/siteverify
{"secret": "（CAPTCHA_SITE_SECRET）", "token": "（captcha_token）"}
→ {"success": true}
```

トークンは5分で期限切れ、1回使ったら無効。

別ドメインのページに埋め込むなら、`wrangler.toml` の `ALLOWED_ORIGINS` を設定する。`"*"` ならどのサイトからでも使える。特定のサイトだけにしたいときは `"https://example.com,https://www.example.com"` のように書く。埋め込み例は `embed-example.html`。

## ローカルで試す

```
cp .dev.vars.example .dev.vars
npm run dev        # http://127.0.0.1:8787
npm test           # 別ターミナルで。レート制限のテストを含むので、続けて2回やると失敗する（約10分で解除）
```

## 問題と画像を変える

1. `images/` に画像を置き、`config.json` の `images` と `questions` を編集
2. `src/images.js` に import を追加（画像を増やしたときだけ。`config.json` の images と同じ名前で）
3. `npm run deploy`

## Node版との違い

- 問題・使用済みトークン・レート制限は Durable Object（`CaptchaState`）に保存。Workersは複数インスタンスで動くので、メモリでは「1回きり」を守れないため
- 画像はWorkerに同梱していて、公開URLでは配信しない（問題ごとのURL経由のみ）
- IPは `CF-Connecting-IP` を使う

## 注意

- Durable Objectは1つ（`global`）にまとめてある。小〜中規模なら十分だけど、アクセスが非常に多い場合は、問題IDの先頭でDOを分ける（シャーディング）必要がある
- レート制限のカウンタはDOのメモリ上にあるので、DOが再起動すると消える
- Durable Objectの料金・無料枠の上限はCloudflareの最新の公式ドキュメントで確認すること
- `CAPTCHA_TEST` は本番に設定しない（正解を返すテスト用の口が開く）
- 画像が27枚しかないので、全部覚えられたら突破される。重要な場面ではTurnstileなどと併用を

## サイトに入る前の確認（入場ゲート）

送信時ではなく、サイトを開いた時点で確認する。2つの方式がある。

### 方式A：Workerを入口にする（本当に中身を守れる）

確認が済んでいない人には確認ページだけを返し、済んだ人にだけ本来のサイトを見せる。ボットはHTMLも取れない。

`wrangler.toml` の `[vars]` を変える。

| 設定 | 内容 |
|---|---|
| `GATE_ENABLED = "1"` | 入場ゲートを有効にする（デモ画面と `/submit`・`/demo/secret` は無効になる） |
| `GATE_ORIGIN` | 守りたいサイトのURL。**ドメインをCloudflareで管理していて、Workerをそのドメインに割り当てる（ルート方式）なら空のまま** |
| `GATE_TTL_HOURS` | 一度確認した人を通す時間（既定12時間） |

- **ルート方式（おすすめ）**：サイトのドメインがCloudflareにあるなら、Workerのルートを `example.com/*` にする。確認済みなら、そのまま本来のサイトに通す。
- **プロキシ方式**：`GATE_ORIGIN` に守りたいサイトのURLを入れる。ただし、元のサイトのURLを直接開かれると素通りになる。

確認が済むと、署名つきの `captcha_pass` Cookie（HttpOnly）が発行される。パスのCookieは本来のサイトには渡さない。

### 方式B：HTMLに1行入れるだけ（軽いタイプ）

```html
<head>
  <script src="https://（WorkerのURL）/captcha/gate.js"></script>
</head>
```

確認が済むまでページ全体を隠して、確認画面を重ねる。ただし**ブラウザ側だけの仕組み**なので、JavaScriptを動かさないボットはHTMLをそのまま読める。見た目のゲートとして使うこと。

テストは `test-gate.mjs` の冒頭のコメントを参照。

## 他の人のサイトで使う（どのドメインでも）

Workerを入口にする方式は、そのドメインをCloudflareで管理している人しか使えない。他のサイトでは、次の方式で使う。

### ① 見た目だけでいいなら：HTML1行（方式B）

```html
<script src="https://（WorkerのURL）/captcha/gate.js"></script>
```

### ② 本当に中身を守りたいなら：自分のサーバーで確認する

どんなサーバー（PHP・Node・Pythonなど）でも使える。流れは3つ。

1. 確認済みのCookie（`captcha_pass`）がないときは、中身の代わりに**確認ページだけ**を返す。`data-cookie` をつけた `gate.js` を読み込む
2. 確認に成功すると、`gate.js` がそのサイト自身のCookieに入場パスを保存して、リロードする
3. Cookieがあるときは、サーバーが `/captcha/passverify` で確かめて、正しければ本来の中身を返す

**PHPの例**（ページの一番上に置く）

```php
<?php
function captcha_ok() {
  $pass = $_COOKIE['captcha_pass'] ?? '';
  if ($pass === '') return false;
  $ch = curl_init('https://（WorkerのURL）/captcha/passverify');
  curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
    CURLOPT_POSTFIELDS => json_encode([
      'secret' => 'このサイト用のCAPTCHA_SITE_SECRET',
      'pass'   => $pass,
      'host'   => strtolower(strtok($_SERVER['HTTP_HOST'], ':')),
    ]),
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 3,
  ]);
  $res = json_decode(curl_exec($ch), true);
  return !empty($res['success']);
}
if (!captcha_ok()) {
  http_response_code(403);
  echo '<!doctype html><meta charset="utf-8"><title>確認</title>'
     . '<script src="https://（WorkerのURL）/captcha/gate.js" data-cookie></script>';
  exit;
}
// ここから下に、本来のページ
```

**Node（Express）の例**

```js
async function captchaOk(req) {
  const m = /(?:^|;\s*)captcha_pass=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const r = await fetch('https://（WorkerのURL）/captcha/passverify', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.CAPTCHA_SITE_SECRET, pass: m[1], host: req.hostname })
  });
  return (await r.json()).success === true;
}
app.use(async (req, res, next) => {
  if (await captchaOk(req)) return next();
  res.status(403).send('<!doctype html><meta charset="utf-8"><title>確認</title>' +
    '<script src="https://（WorkerのURL）/captcha/gate.js" data-cookie></script>');
});
```

**メモ**

- 毎回 `passverify` を呼ぶと遅くなる。確認結果を、同じCookie値ごとに1〜5分ほどサーバー側でキャッシュするとよい
- 入場パスは**ホスト名に結びつく**ので、あるサイトで取ったパスを別のサイトでは使い回せない
- `CAPTCHA_SITE_SECRET` は**カンマ区切りで複数**登録できる（例：`siteA-xxxx,siteB-yyyy`）。サイトごとに別の合言葉を渡しておくと、問題のあるサイトの分だけ消して止められる。合言葉はそのサイトのサーバーにだけ置き、HTMLには書かない
- Workerの `ALLOWED_ORIGINS` は `"*"` のままにする（他のドメインのページから呼ぶため）

## 成功した状態を保持しない（毎回確認する）

`wrangler.toml`（ゲート用は `wrangler.gate.toml`）の `GATE_REMEMBER` で切り替える。

| 設定 | 動き |
|---|---|
| `"1"` | 一度確認した人は、`GATE_TTL_HOURS`（既定12時間）のあいだ確認なしで入れる |
| `"0"` | **保持しない**。ページを開くたびに確認が出る |

`"0"` のときの仕組み:

- **HTML1行（gate.js）**：確認に成功しても、ブラウザに何も保存しない。開き直すとまた確認が出る
- **Workerを入口にする方式**：入場パスは `GATE_ONCE_SECONDS`（既定30秒）だけ有効で、**ページ本体の読み込みで使い切る**。同じパスでリロードすると、また確認になる。ページに必要な画像・CSSなどは、この30秒のあいだは読める
- **他サイトのサーバー方式**：`/captcha/passverify` に `"consume": true` を付けて呼ぶと、そのパスは1回だけ成功する。ページ本体を返すときだけ `consume: true` で確認し、画像などには付けない
