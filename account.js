// تسجيل الدخول (Netlify Identity) وشراء النسخة المميزة (YouCan Pay)
(() => {
const ID = '/.netlify/identity', SKEY = 'sls_session';
let session = null, view = 'login', pendingBuy = false, recovering = false;
try { session = JSON.parse(localStorage.getItem(SKEY)); } catch (e) {}
const keep = s => {
  session = s;
  try { s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY); } catch (e) {}
};

async function call(url, { body, form, token, method } = {}) {
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(url, {
    method: method || (body || form ? 'POST' : 'GET'),
    headers,
    body: form ? new URLSearchParams(form) : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error_description || data.msg || data.error || 'خطأ ' + res.status), { status: res.status });
  return data;
}

const setTokens = (t, email) => keep({
  access: t.access_token, refresh: t.refresh_token, email,
  exp: Date.now() + (t.expires_in - 60) * 1000,
});

async function token() {
  if (!session) return null;
  if (Date.now() > session.exp) {
    try {
      setTokens(await call(ID + '/token', { form: { grant_type: 'refresh_token', refresh_token: session.refresh } }), session.email);
    } catch (e) { if (e.status === 400 || e.status === 401) keep(null); return null; }
  }
  return session.access;
}

async function refreshPro() {
  const t = await token();
  let pro = false;
  if (t) { try { pro = (await call('/api/me', { token: t })).pro; } catch (e) {} }
  if (pro !== PRO) { PRO = pro; }
  R();
  return pro;
}

// ---------- الواجهة ----------
document.body.insertAdjacentHTML('beforeend', '<div id="auth" role="dialog" aria-modal="true"></div><div id="pay" role="dialog" aria-modal="true"></div>');
const auth = $('#auth'), pay = $('#pay');

let raf;
function particles() {
  cancelAnimationFrame(raf);
  const c = $('#fx'), g = c.getContext('2d');
  const size = () => { c.width = innerWidth; c.height = innerHeight; };
  size();
  const P = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 2 + .5, v: Math.random() * .0016 + .0004 }));
  (function draw() {
    if (!auth.classList.contains('on')) return;
    if (c.width !== innerWidth) size();
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#7cc8ff'; g.shadowColor = '#3aa7ff'; g.shadowBlur = 8;
    P.forEach(p => {
      p.y -= p.v; if (p.y < 0) { p.y = 1; p.x = Math.random(); }
      g.globalAlpha = Math.min(1, p.y + .2);
      g.beginPath(); g.arc(p.x * c.width, p.y * c.height, p.r, 0, 7); g.fill();
    });
    raf = requestAnimationFrame(draw);
  })();
}

const TEXT = {
  login: ['بوابة اللاعب', 'دخول'], signup: ['لاعب جديد', 'إنشاء الحساب'],
  forgot: ['استرجاع كلمة المرور', 'أرسل رابط الاسترجاع'], reset: ['كلمة مرور جديدة', 'حفظ'],
};

function showAuth(v = 'login') {
  view = v;
  const email = '<input id="au-email" type="email" autocomplete="email" placeholder="البريد الإلكتروني" required dir="ltr">';
  const pass = '<input id="au-pass" type="password" minlength="8" autocomplete="' + (v === 'login' ? 'current-password' : 'new-password') + '" placeholder="كلمة المرور (8 أحرف على الأقل)" required dir="ltr">';
  auth.innerHTML = '<canvas id="fx"></canvas><div class="ring a"></div><div class="ring b"></div><div class="gate"><div class="gate-in">'
    + '<div class="title">[ SYSTEM ]</div><p class="m">' + TEXT[v][0] + '</p>'
    + (v === 'login' || v === 'signup' ? '<div class="tabs"><button data-x="login" class="' + (v === 'login' ? 'on' : '') + '">دخول</button><button data-x="signup" class="' + (v === 'signup' ? 'on' : '') + '">حساب جديد</button></div>' : '')
    + '<form id="au-form">' + (v !== 'reset' ? email : '') + (v !== 'forgot' ? pass : '')
    + '<div class="msg" id="au-msg" role="status"></div><button class="go">' + TEXT[v][1] + '</button></form>'
    + (v === 'login' ? '<button class="link" data-x="forgot">نسيت كلمة المرور؟</button><br>' : '')
    + (v === 'forgot' ? '<button class="link" data-x="login">رجوع</button><br>' : '')
    + (v !== 'reset' ? '<button class="link" data-x="guest">المتابعة كضيف</button>' : '')
    + '</div></div>';
  auth.classList.add('on');
  particles();
  $('#au-form').onsubmit = submit;
}
const hideAuth = () => { auth.classList.remove('on'); auth.innerHTML = ''; };
const say = (t, bad) => { const m = $('#au-msg'); if (m) { m.textContent = t; m.className = 'msg ' + (bad ? 'bad' : 'ok'); } };

function arabic(e) {
  const m = e.message.toLowerCase();
  if (m.includes('no user found') || m.includes('invalid_grant') || m.includes('invalid password')) return 'البريد أو كلمة المرور غير صحيحة';
  if (m.includes('not confirmed')) return 'أكد بريدك أولاً من الرسالة التي وصلتك';
  if (m.includes('already')) return 'هذا البريد مسجل من قبل';
  if (m.includes('signups not allowed')) return 'التسجيل مغلق حالياً';
  if (e.status === 404) return 'تسجيل الدخول غير مفعّل بعد (Netlify Identity)';
  return e.message;
}

async function login(email, password) {
  setTokens(await call(ID + '/token', { form: { grant_type: 'password', username: email, password } }), email);
  await signedIn();
}

async function signedIn() {
  hideAuth(); snd('open'); note('مرحباً أيها اللاعب');
  const pro = await refreshPro();
  if (pendingBuy && !pro) buy();
  pendingBuy = false;
}

async function submit(ev) {
  ev.preventDefault();
  const btn = ev.target.querySelector('.go'), email = $('#au-email')?.value.trim(), password = $('#au-pass')?.value;
  btn.disabled = true; say('...جارٍ الاتصال بالنظام');
  try {
    if (view === 'login') await login(email, password);
    else if (view === 'signup') {
      const u = await call(ID + '/signup', { body: { email, password } });
      if (u.confirmed_at) await login(email, password);
      else say('أرسلنا رابط التأكيد إلى بريدك. افتحه ثم ادخل.');
    } else if (view === 'forgot') {
      await call(ID + '/recover', { body: { email } });
      say('إن كان البريد مسجلاً فسيصلك رابط الاسترجاع.');
    } else {
      await call(ID + '/user', { method: 'PUT', token: await token(), body: { password } });
      recovering = false;
      await signedIn();
    }
  } catch (e) { say(arabic(e), true); }
  btn.disabled = false;
}

// ---------- الدفع ----------
const loadYp = () => window.yp ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://youcanpay.com/yp.js'; s.onload = ok;
  s.onerror = () => { s.remove(); no(new Error('تعذر تحميل نموذج الدفع')); };
  document.head.appendChild(s);
});

const closePay = () => { pay.classList.remove('on'); pay.innerHTML = ''; };
const sheet = h => { pay.innerHTML = '<div class="gate"><div class="gate-in">' + h + '<button class="link" data-x="closepay">إغلاق</button></div></div>'; pay.classList.add('on'); };

window.paywall = why => sheet('<div class="big">👑</div><h3>النسخة المميزة</h3>' + (why ? '<p class="bad">' + esc(why) + '</p>' : '')
  + '<ul class="perks"><li>✦ مهارات بلا حدود</li><li>✦ مهام بلا حدود</li><li>✦ كل الإعدادات</li><li>✦ السجل الكامل</li></ul>'
  + '<p class="m">7 دولارات — دفعة واحدة</p><button class="go" data-x="buy">شراء الآن</button>');

async function buy() {
  if (!(await token())) { closePay(); pendingBuy = true; showAuth('login'); return; }
  sheet('<h3>الدفع الآمن — 7$</h3><div id="yp-box">...</div><div class="msg" id="pay-msg" role="status"></div><button class="go" id="pay-go" disabled>ادفع 7$</button>');
  const msg = (t, bad) => { const m = $('#pay-msg'); if (m) { m.textContent = t; m.className = 'msg ' + (bad ? 'bad' : 'ok'); } };
  try {
    const data = await call('/api/checkout', { method: 'POST', token: await token() });
    if (data.pro) { closePay(); await refreshPro(); return; }
    await loadYp();
    if (!$('#yp-box')) return;
    $('#yp-box').textContent = '';
    const form = window.yp(data.publicKey, { locale: 'ar' }).elements({ token: data.token, container: '#yp-box', gateways: ['credit-card'] });
    await form.mount();
    const go = $('#pay-go');
    if (!go) return;
    go.disabled = false;
    go.onclick = async () => {
      go.disabled = true; msg('...جارٍ الدفع');
      const result = await form.confirm();
      if (result.status !== 'succeeded') { msg(result.error?.message || 'لم ينجح الدفع', true); go.disabled = false; return; }
      msg('تم الدفع، ننتظر تأكيد الخادم...');
      for (let i = 0; i < 20; i++) {
        if (await refreshPro()) { closePay(); snd('lvl'); note('تم تفعيل النسخة المميزة 👑'); return; }
        await new Promise(r => setTimeout(r, 2000));
      }
      msg('الدفع تم لكن التأكيد تأخر. لا تدفع مرة أخرى، حدّث الصفحة بعد دقائق.', true);
    };
  } catch (e) { msg(e.message, true); }
}

window.accountMenu = () => {
  if (!session) return showAuth('login');
  sheet('<h3>حسابي</h3><p dir="ltr">' + esc(session.email) + '</p><p>' + (PRO ? '👑 النسخة المميزة' : 'النسخة المجانية') + '</p>'
    + (PRO ? '' : '<button class="go" data-x="buy">الترقية — 7$</button>') + '<button class="go" data-x="logout">تسجيل الخروج</button>');
};

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-x]');
  if (!b) return;
  const x = b.dataset.x;
  if (x === 'login' || x === 'signup' || x === 'forgot') showAuth(x);
  else if (x === 'guest') { pendingBuy = false; hideAuth(); }
  else if (x === 'closepay') closePay();
  else if (x === 'buy') buy();
  else if (x === 'logout') {
    const t = await token();
    if (t) call(ID + '/logout', { method: 'POST', token: t }).catch(() => {});
    keep(null); closePay(); PRO = false; R(); showAuth('login');
  }
});

// ---------- البداية: روابط البريد ثم الجلسة ----------
(async () => {
  const m = location.hash.match(/(confirmation|recovery)_token=([^&]+)/);
  if (m) {
    history.replaceState(null, '', location.pathname);
    $('#boot').classList.remove('on');
    try {
      const t = await call(ID + '/verify', { body: { type: m[1] === 'recovery' ? 'recovery' : 'signup', token: m[2] } });
      setTokens(t, '');
      session.email = (await call(ID + '/user', { token: t.access_token })).email;
      keep(session);
      if (m[1] === 'recovery') { recovering = true; showAuth('reset'); }
      else await signedIn();
      return;
    } catch (e) { showAuth('login'); say('الرابط غير صالح أو انتهت صلاحيته', true); return; }
  }
  if (!(await token())) showAuth('login');
  else await refreshPro();
})();
})();
