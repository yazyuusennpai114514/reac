// 使い方: 別ターミナルで `npm run dev` を起動してから `npm test`
// （正解の取得にテスト用エンドポイントを使うので、.dev.vars に CAPTCHA_TEST=1 が必要）
import assert from 'node:assert';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const wait = ms => new Promise(r => setTimeout(r, ms));
const call = async (path, body) => {
  const r = await fetch(BASE + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const t = await r.text();
  let b; try { b = JSON.parse(t); } catch { b = t; }
  return { s: r.status, b };
};
const answerOf = async id => (await call('/captcha/_test/answer/' + id)).b.answer;

// 1. 静的ファイル
let r = await fetch(BASE + '/');
assert.strictEqual(r.status, 200);
r = await fetch(BASE + '/captcha/widget.js');
assert.strictEqual(r.status, 200);
console.log('ok  デモ画面とwidget.jsの配信');

// 2. 問題と画像
let c = (await call('/captcha/challenge')).b;
assert(c.id && c.prompt && c.count === 9, 'challenge shape');
const img = await fetch(BASE + '/captcha/img/' + c.id + '/0');
assert.strictEqual(img.status, 200);
assert.strictEqual(img.headers.get('content-type'), 'image/jpeg');
assert.strictEqual((await fetch(BASE + '/img/00.jpg')).status, 404, 'images must not be public');
console.log('ok  問題の発行・画像配信（画像の直接URLは404）');

// 3. 速すぎる回答は不正解
let ans = await answerOf(c.id);
r = await call('/captcha/verify', { id: c.id, selected: ans });
assert.strictEqual(r.b.ok, false);
console.log('ok  速すぎる回答を拒否');

// 4. 間違い → 不正解、問題は使い捨て
c = (await call('/captcha/challenge')).b;
ans = await answerOf(c.id);
await wait(900);
r = await call('/captcha/verify', { id: c.id, selected: [] });
assert.strictEqual(r.b.ok, false);
r = await call('/captcha/verify', { id: c.id, selected: ans });
assert.strictEqual(r.b.ok, false, 'challenge must be single use');
console.log('ok  不正解・問題の使い捨て');

// 5. 正解 → トークン → 送信 → 再利用・改ざんは拒否
c = (await call('/captcha/challenge')).b;
ans = await answerOf(c.id);
await wait(900);
r = await call('/captcha/verify', { id: c.id, selected: ans });
assert.strictEqual(r.b.ok, true);
const token = r.b.token;
r = await call('/submit', { message: 'hello', captcha_token: token });
assert.strictEqual(r.s, 200);
r = await call('/submit', { message: 'hello', captcha_token: token });
assert.strictEqual(r.s, 403, 'token must be single use');
r = await call('/submit', { message: 'x', captcha_token: token.slice(0, -2) + 'xx' });
assert.strictEqual(r.s, 403, 'forged token');
console.log('ok  正解・トークン発行・1回限り・改ざん拒否');

// 6. siteverify（別サーバーからの検証）
c = (await call('/captcha/challenge')).b;
ans = await answerOf(c.id);
await wait(900);
const tok = (await call('/captcha/verify', { id: c.id, selected: ans })).b.token;
r = await call('/captcha/siteverify', { secret: 'wrong', token: tok });
assert.strictEqual(r.s, 403);
r = await call('/captcha/siteverify', { secret: process.env.SITE_SECRET || 'dev-site-secret', token: tok });
assert.deepStrictEqual(r.b, { success: true });
r = await call('/captcha/siteverify', { secret: process.env.SITE_SECRET || 'dev-site-secret', token: tok });
assert.deepStrictEqual(r.b, { success: false });
console.log('ok  siteverify');

// 7. 失敗が続くとレート制限（最後に実行。止まった後は約10分で解除）
let limited = false;
for (let i = 0; i < 14 && !limited; i++) {
  const cc = (await call('/captcha/challenge')).b;
  if (cc.error === 'rate_limited') { limited = true; break; }
  const v = await call('/captcha/verify', { id: cc.id, selected: [] });
  if (v.s === 429) limited = true;
}
assert(limited, 'rate limit');
console.log('ok  レート制限');
console.log('\nすべて成功');
