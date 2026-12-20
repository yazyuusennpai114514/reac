/* 入場ゲート（HTMLに1行入れるだけの軽いタイプ）
 * <head> の中にこれを入れる:  <script src="https://（WorkerのURL）/captcha/gate.js"></script>
 * 確認が済むまでページ全体を隠して、確認ページを重ねて表示する。
 * 注意: ブラウザ側だけの仕組みなので、JavaScriptを動かさないボットは止められない。
 *       本当に中身を守りたいときは、次のどちらかを使うこと。
 *         ・Worker経由で配信する方式（GATE_ENABLED）
 *         ・自分のサーバーで確認済みかを調べる方式: <script src=".../gate.js" data-cookie></script>
 *           確認に成功するとサイト自身のCookie(captcha_pass)に入場パスを保存してリロードする。
 *           サーバー側で /captcha/passverify を呼び、パスがあるときだけ中身を返す。
 */
(function () {
  var script = document.currentScript;
  var BASE = new URL(script.src, location.href).origin;
  var KEY = 'captcha_pass';
  var cookieMode = script.hasAttribute('data-cookie');
  var HOST = location.hostname;

  var hide = document.createElement('style');
  hide.textContent = 'html{visibility:hidden!important}';
  document.head.appendChild(hide);

  var pass = null;
  if (!cookieMode) { try { pass = localStorage.getItem(KEY); } catch (e) {} }

  function reveal(overlay) {
    hide.remove();
    if (overlay) overlay.remove();
    document.documentElement.style.overflow = '';
  }

  function check() {
    if (!pass) return Promise.resolve(false);
    return fetch(BASE + '/captcha/check?pass=' + encodeURIComponent(pass) + '&host=' + encodeURIComponent(HOST))
      .then(function (r) { return r.json(); })
      .then(function (j) { return !!j.ok; })
      .catch(function () { return false; });
  }

  function show() {
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;visibility:visible;display:grid;place-items:center;padding:20px;' +
      'background:rgba(15,21,29,.92);font-family:system-ui,"Hiragino Sans","Yu Gothic",sans-serif;overflow:auto';
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;max-width:440px;color:#fff';
    var h = document.createElement('div');
    h.textContent = 'サイトに入る前の確認';
    h.style.cssText = 'font-size:20px;font-weight:700;margin-bottom:4px';
    var p = document.createElement('div');
    p.textContent = 'ロボットではないことを確認します。';
    p.style.cssText = 'font-size:14px;opacity:.8;margin-bottom:14px';
    var mountPoint = document.createElement('div');
    mountPoint.setAttribute('data-captcha', '');
    box.appendChild(h); box.appendChild(p); box.appendChild(mountPoint);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = 'hidden';

    overlay.addEventListener('captcha:verified', function (e) {
      fetch(BASE + '/captcha/pass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: e.detail.token, return: 'token', host: HOST })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok) return;
        if (cookieMode) {
          document.cookie = KEY + '=' + j.pass + '; Path=/; Max-Age=' + j.ttl + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
          location.reload();
          return;
        }
        // サーバーが「保持しない」設定なら、何も保存しない（次に開くとまた確認が出る）
        if (j.remember !== false) { try { localStorage.setItem(KEY, j.pass); } catch (err) {} }
        reveal(overlay);
      });
    });

    var w = document.createElement('script');
    w.src = BASE + '/captcha/widget.js';
    document.body.appendChild(w);
  }

  function ready(fn) {
    if (document.body) fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }

  check().then(function (ok) {
    if (ok) return reveal();
    ready(show);
  });
})();
