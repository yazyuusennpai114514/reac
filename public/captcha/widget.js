/* 画像選択CAPTCHA ウィジェット
 * 使い方: <div data-captcha></div> を<form>の中に置き、このスクリプトを読み込むだけ。
 * 認証に成功すると、フォームに <input type="hidden" name="captcha_token"> が入る。
 */
(function () {
  var script = document.currentScript || (function () {
    var s = document.querySelectorAll('script[src$="widget.js"]');
    return s[s.length - 1];
  })();
  var BASE = new URL(script.src, location.href).origin;

  var css = '.cx{max-width:420px;border:1px solid #cdd5df;border-radius:10px;padding:14px;background:#fff;color:#17202e;font:15px/1.6 system-ui,"Hiragino Sans","Yu Gothic",sans-serif}' +
    '.cx *{box-sizing:border-box}.cx-q{font-weight:700;margin:0 0 10px}' +
    '.cx-g{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}' +
    '.cx-g button{position:relative;padding:0;aspect-ratio:1;border:0;background:#cdd5df;border-radius:6px;cursor:pointer;overflow:hidden}' +
    '.cx-g img{width:100%;height:100%;object-fit:cover;display:block}' +
    '.cx-g button[aria-pressed="true"]{outline:4px solid #0b6e7a;outline-offset:-4px}' +
    '.cx-g button[aria-pressed="true"]::after{content:"\\2713";position:absolute;top:6px;left:6px;width:22px;height:22px;border-radius:50%;background:#0b6e7a;color:#fff;font-weight:900;font-size:14px;line-height:22px;text-align:center}' +
    '.cx-r{display:flex;gap:8px;margin-top:12px}.cx-r button{font:inherit;padding:8px 12px;border-radius:6px;border:1px solid #cdd5df;background:transparent;color:inherit;cursor:pointer}' +
    '.cx-r .cx-go{flex:1;background:#0b6e7a;border-color:#0b6e7a;color:#fff;font-weight:700}' +
    '.cx-m{min-height:1.4em;margin:8px 0 0;font-size:13px;color:#c2342b;font-weight:700}' +
    '.cx-ok{display:flex;align-items:center;gap:10px;font-weight:700;color:#1a7f4b}' +
    '.cx-ok span{display:grid;place-items:center;width:30px;height:30px;border:2px solid #1a7f4b;border-radius:50%}' +
    '@media(prefers-color-scheme:dark){.cx{background:#18212c;color:#e8edf3;border-color:#2e3a49}.cx-g button{background:#2e3a49}.cx-r button{border-color:#2e3a49}}';
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function api(path, opt) {
    return fetch(BASE + path, opt).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j }; });
    });
  }

  function mount(el) {
    var form = el.closest('form');
    var hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = 'captcha_token';
    (form || el).appendChild(hidden);
    el.classList.add('cx');
    var timer;

    function say(t) { el.innerHTML = ''; el.appendChild(h('p', 'cx-q', t)); }

    function load(msg) {
      clearTimeout(timer);
      hidden.value = '';
      say('読み込み中…');
      api('/captcha/challenge').then(function (r) {
        if (r.status === 429) return say('試行回数が多すぎます。しばらくしてからもう一度お試しください。');
        if (r.status !== 200) return say('読み込めませんでした。');
        render(r.body, msg);
      }).catch(function () { say('読み込めませんでした。'); });
    }

    function render(c, msg) {
      var picked = [];
      el.innerHTML = '';
      el.appendChild(h('p', 'cx-q', c.prompt));
      var grid = h('div', 'cx-g');
      for (var i = 0; i < c.count; i++) {
        (function (i) {
          var b = h('button');
          b.type = 'button';
          b.setAttribute('aria-pressed', 'false');
          b.setAttribute('aria-label', '画像 ' + (i + 1));
          var img = document.createElement('img');
          img.alt = '';
          img.src = BASE + '/captcha/img/' + c.id + '/' + i;
          b.appendChild(img);
          b.addEventListener('click', function () {
            var k = picked.indexOf(i);
            if (k > -1) { picked.splice(k, 1); b.setAttribute('aria-pressed', 'false'); }
            else { picked.push(i); b.setAttribute('aria-pressed', 'true'); }
          });
          grid.appendChild(b);
        })(i);
      }
      el.appendChild(grid);
      var row = h('div', 'cx-r');
      var again = h('button', '', '問題を変える'); again.type = 'button';
      var go = h('button', 'cx-go', '確認する'); go.type = 'button';
      row.appendChild(again); row.appendChild(go);
      el.appendChild(row);
      var m = h('p', 'cx-m', msg || '');
      m.setAttribute('role', 'status');
      el.appendChild(m);

      again.addEventListener('click', function () { load(); });
      go.addEventListener('click', function () {
        go.disabled = true;
        api('/captcha/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: c.id, selected: picked })
        }).then(function (r) {
          if (r.body.ok) return done(r.body);
          if (r.status === 429) return say('試行回数が多すぎます。しばらくしてからもう一度お試しください。');
          load('違います。新しい問題に切り替えました。');
        }).catch(function () { load('通信に失敗しました。'); });
      });
    }

    function done(res) {
      hidden.value = res.token;
      el.innerHTML = '';
      var ok = h('div', 'cx-ok');
      ok.appendChild(h('span', '', '✓'));
      ok.appendChild(h('div', '', '確認できました'));
      el.appendChild(ok);
      el.dispatchEvent(new CustomEvent('captcha:verified', { bubbles: true, detail: { token: res.token } }));
      // トークンの期限が切れる前に、自動で新しい問題に戻す
      timer = setTimeout(function () { if (el.isConnected) load(); }, Math.max(10, res.ttl - 15) * 1000);
    }

    load();
  }

  function init() {
    var list = document.querySelectorAll('[data-captcha]');
    for (var i = 0; i < list.length; i++) mount(list[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
