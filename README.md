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

別ドメインのページに埋め込むなら、`wrangler.toml` の `ALLOWED_ORIGINS` にそのドメインを書く（例: `"https://example.com"`）。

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
