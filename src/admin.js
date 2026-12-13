// דף הניהול בעברית
// The Hebrew admin page: sign in, rules, activity, connecting Instagram.

import * as db from './db.js';
import { page, redirect, esc, when } from './html.js';
import { makeSession, sessionIsValid, readCookie, cookie, sameText, randomToken } from './security.js';
import { recentMedia, mediaThumb, loginUrl, tokenFromCode, instagramAccounts, subscribeAccount } from './graph.js';

const SESSION = 'boomerang_session';

const WHAT = {
  comment: 'הגיבה', dm: 'כתבה בפרטי', opened: 'קיבלה הודעת פתיחה', follow_asked: 'התבקשה לעקוב',
  link_sent: 'קיבלה את הקישור ✓', public_reply: 'קיבלה תגובה מתחת', queued: 'ממתינה בתור (הגענו למגבלה לשעה)', error: 'שגיאה',
};

export async function handleAdmin(request, env, url) {
  const path = url.pathname;
  const secret = await db.sessionSecret(env);

  if (path === '/admin/login') return login(request, env, secret);

  if (!(await sessionIsValid(secret, readCookie(request, SESSION)))) return redirect('/admin/login');
  if (request.method === 'POST' && !sameOrigin(request, url)) return new Response('Forbidden', { status: 403 });

  if (path === '/admin' || path === '/admin/') return home(env);
  if (path === '/admin/logout') return redirect('/admin/login', { 'Set-Cookie': cookie(SESSION, '', 0) });
  if (path === '/admin/rule' && request.method === 'GET') return ruleForm(env, url.searchParams.get('id'));
  if (path === '/admin/rule' && request.method === 'POST') return saveRuleFromForm(request, env);
  if (path === '/admin/rule/toggle' && request.method === 'POST') return toggleRule(request, env);
  if (path === '/admin/rule/delete' && request.method === 'POST') return removeRule(request, env);
  if (path.startsWith('/admin/thumb/')) return thumb(env, path.slice('/admin/thumb/'.length));
  if (path === '/admin/connect') return connectStart(env, url);
  if (path === '/admin/connect/done') return connectDone(request, env, url);
  if (path === '/admin/connect/choose' && request.method === 'POST') return connectChoose(request, env);
  return page('לא נמצא', '<h1>הדף לא נמצא</h1><p><a href="/admin">חזרה לדף הניהול</a></p>', { status: 404 });
}

function sameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

// ---------- sign in ----------

async function login(request, env, secret) {
  if (request.method === 'POST') {
    const form = await request.formData();
    if (env.ADMIN_PASSWORD && sameText(form.get('password'), env.ADMIN_PASSWORD)) {
      return redirect('/admin', { 'Set-Cookie': cookie(SESSION, await makeSession(secret), 14 * 86400) });
    }
    await new Promise((r) => setTimeout(r, 800));
    return page('כניסה', loginForm('הסיסמה לא נכונה. אפשר לנסות שוב.'), { status: 401 });
  }
  return page('כניסה', loginForm());
}

function loginForm(error) {
  return `<header class="top"><h1>בומרנג<small>דף הניהול</small></h1></header>
  ${error ? `<div class="note bad">${esc(error)}</div>` : ''}
  <form method="post" class="card">
    <label for="pw">סיסמה</label>
    <input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>
    <div class="actions"><button>כניסה</button></div>
  </form>`;
}

// ---------- home ----------

async function home(env) {
  const account = await db.getAccount(env);
  const rules = await db.allRules(env);
  const { results: counts } = await env.DB.prepare("SELECT rule_id, COUNT(*) AS n FROM deliveries WHERE stage = 'sent' GROUP BY rule_id").all();
  const sent = Object.fromEntries(counts.map((c) => [c.rule_id, c.n]));
  const { results: recent } = await env.DB.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 30').all();
  const queued = (await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox').first())?.n ?? 0;
  const ruleWords = Object.fromEntries(rules.map((r) => [r.id, r.words]));

  let status;
  if (!account) {
    status = `<div class="note">בומרנג עוד לא מחובר לאינסטגרם. <a class="btn ghost" style="background:var(--cream)" href="/admin/connect">לחבר עכשיו</a></div>`;
  } else {
    const days = Math.floor((account.expiresAt - Date.now()) / 864e5);
    const warn = days < 7;
    status = `<div class="card row"><div class="grow"><strong>מחובר ל-@${esc(account.username)}</strong>
      <div class="small muted">${warn ? `החיבור נגמר בעוד ${Math.max(days, 0)} ימים. כדאי לחבר מחדש.` : 'החיבור מתחדש לבד.'}${queued ? ` · ${queued} הודעות ממתינות בתור` : ''}</div></div>
      <a class="btn ghost" href="/admin/connect">${warn ? 'לחבר מחדש' : 'החלפת חשבון'}</a></div>`;
  }

  const list = rules.length
    ? rules.map((r) => `<div class="card row">
        ${r.media_id ? `<img class="thumb" src="/admin/thumb/${esc(r.media_id)}" alt="">` : '<div class="thumb" style="display:grid;place-items:center;font-weight:800;font-size:13px;text-align:center">כל הפוסטים</div>'}
        <div class="grow">
          <div class="word">${esc(r.words)}</div>
          <div class="small muted">${r.media_label ? esc(r.media_label) + ' · ' : ''}${[r.in_comments ? 'בתגובות' : '', r.in_dms ? 'בפרטי' : ''].filter(Boolean).join(' וגם ')}${r.follow_gate ? ' · רק לעוקבות' : ''}</div>
          <div class="small">${sent[r.id] ?? 0} קיבלו את הקישור ${r.active ? '<span class="pill">פעיל</span>' : '<span class="pill off">כבוי</span>'}</div>
        </div>
        <a class="btn ghost" href="/admin/rule?id=${r.id}">עריכה</a>
      </div>`).join('')
    : '<div class="card muted">עוד אין חוקים. לוחצים על "חוק חדש" ובוחרים מילה ופוסט.</div>';

  const log = recent.length
    ? `<ul class="log">${recent.map((a) => `<li><time>${when(a.at)}</time><span>${a.username ? `@${esc(a.username)} ` : ''}${esc(WHAT[a.what] ?? a.what)}${a.rule_id && ruleWords[a.rule_id] ? ` · "${esc(ruleWords[a.rule_id])}"` : ''}${a.what === 'error' ? `<br><span class="small muted">${esc(a.detail)}</span>` : ''}</span></li>`).join('')}</ul>`
    : '<p class="muted">עוד לא קרה כלום. ברגע שמישהי תגיב מילה, זה יופיע כאן.</p>';

  return page('בומרנג', `<header class="top"><h1>בומרנג</h1>
      <a class="small" href="/admin/logout">יציאה</a></header>
    ${status}
    <h2>החוקים</h2>${list}
    <div class="actions"><a class="btn" href="/admin/rule">+ חוק חדש</a></div>
    <h2>מה קרה לאחרונה</h2><div class="card">${log}</div>`);
}

// ---------- rule form ----------

async function ruleForm(env, id, error) {
  const account = await db.getAccount(env);
  const rule = id ? await db.getRule(env, Number(id)) : null;
  const r = rule ?? {
    words: '', media_id: null, in_comments: 1, in_dms: 1, opening_text: '', opening_button: '',
    link_text: '', link_button: 'לקישור', link_url: '', follow_gate: 0, follow_text: '', follow_retry: '', follow_button: '', public_replies: [], active: 1,
  };

  let media = [];
  let mediaNote = '';
  if (account) {
    try { media = (await recentMedia(env, account)).data ?? []; } catch { mediaNote = 'לא הצלחתי להביא את הפוסטים מאינסטגרם כרגע.'; }
  } else mediaNote = 'כדי לבחור פוסט, צריך קודם לחבר את אינסטגרם.';

  const chosenKnown = !r.media_id || media.some((m) => m.id === r.media_id);
  const picks = [
    `<label class="pick"><input type="radio" name="media_id" value="" ${!r.media_id ? 'checked' : ''}><span class="box"><span class="all">כל הפוסטים, הרילס והסטוריז</span></span></label>`,
    ...(!chosenKnown ? [`<label class="pick"><input type="radio" name="media_id" value="${esc(r.media_id)}" checked><span class="box"><img src="/admin/thumb/${esc(r.media_id)}" alt="${esc(r.media_label)}"></span></label>`] : []),
    ...media.map((m) => `<label class="pick"><input type="radio" name="media_id" value="${esc(m.id)}" ${r.media_id === m.id ? 'checked' : ''}>
      <span class="box"><img src="${esc(m.thumbnail_url || m.media_url || '')}" alt="${esc((m.caption || '').slice(0, 60))}" loading="lazy"></span></label>`),
  ].join('');
  const labels = Object.fromEntries(media.map((m) => [m.id, (m.caption || '').split('\n')[0].slice(0, 50) || (m.media_product_type === 'REELS' ? 'ריל' : 'פוסט')]));

  const replies = [...r.public_replies, '', '', ''].slice(0, Math.max(3, r.public_replies.length));

  return page(rule ? 'עריכת חוק' : 'חוק חדש', `<header class="top"><h1>${rule ? 'עריכת חוק' : 'חוק חדש'}</h1><a class="small" href="/admin">חזרה</a></header>
  ${error ? `<div class="note bad">${esc(error)}</div>` : ''}
  <form method="post" action="/admin/rule">
    ${rule ? `<input type="hidden" name="id" value="${rule.id}">` : ''}
    <input type="hidden" name="labels" value="${esc(JSON.stringify(labels))}">
    <div class="card">
      <label for="words">מילת הקוד<span class="hint">אפשר כמה מילים, עם פסיק ביניהן. לא משנה אם כותבים עם אימוג'י או עם אותיות גדולות.</span></label>
      <input id="words" type="text" name="words" value="${esc(r.words)}" required placeholder="בומרנג">
      <div class="check"><input id="ic" type="checkbox" name="in_comments" ${r.in_comments ? 'checked' : ''}><label for="ic" style="margin:0">כשמגיבים את המילה על פוסט או ריל</label></div>
      <div class="check"><input id="id" type="checkbox" name="in_dms" ${r.in_dms ? 'checked' : ''}><label for="id" style="margin:0">כששולחים את המילה בפרטי, או עונים בה לסטורי</label></div>
    </div>

    <h2>על איזה פוסט?</h2>
    <fieldset class="card"><p class="small muted" style="margin:0 0 10px">${mediaNote || 'בחירה בפוסט אחד, או בכולם.'}</p><div class="grid">${picks}</div></fieldset>

    <h2>ההודעה בפרטי</h2>
    <div class="card">
      <label for="lt">הטקסט של ההודעה עם הקישור</label>
      <textarea id="lt" name="link_text" required placeholder="הנה ה-PDF שהבטחתי 🤍">${esc(r.link_text)}</textarea>
      <label for="lb">מה כתוב על הכפתור<span class="hint">עד 20 תווים</span></label>
      <input id="lb" type="text" name="link_button" maxlength="20" value="${esc(r.link_button)}" required>
      <label for="lu">הקישור</label>
      <input id="lu" type="url" dir="ltr" name="link_url" value="${esc(r.link_url)}" required placeholder="https://drive.google.com/...">
    </div>

    <div class="card">
      <div class="check"><input id="op" type="checkbox" name="use_opening" ${r.opening_text ? 'checked' : ''}><label for="op" style="margin:0">לשלוח קודם הודעת פתיחה עם כפתור<span class="hint">"היי, לשלוח לך את הקישור?" והקישור מגיע אחרי לחיצה. מומלץ: אינסטגרם אוהבת שיחה יותר מקישור ישר.</span></label></div>
      <label for="ot">הודעת הפתיחה</label>
      <textarea id="ot" name="opening_text" placeholder="היי 🤍 ראיתי את התגובה שלך. לשלוח לך את הקישור?">${esc(r.opening_text)}</textarea>
      <label for="ob">הכפתור בהודעת הפתיחה<span class="hint">עד 20 תווים</span></label>
      <input id="ob" type="text" name="opening_button" maxlength="20" value="${esc(r.opening_button)}" placeholder="כן, שלחי לי">
    </div>

    <div class="card">
      <div class="check"><input id="fg" type="checkbox" name="follow_gate" ${r.follow_gate ? 'checked' : ''}><label for="fg" style="margin:0">רק עוקבות יקבלו את הקישור (התניית עוקב)<span class="hint">מי שלא עוקבת מקבלת בקשה לעקוב וכפתור "עקבתי". כשזה כבוי, כל מי שמגיבה מקבלת את הקישור.</span></label></div>
      <label for="ft">ההודעה למי שעוד לא עוקבת</label>
      <textarea id="ft" name="follow_text" placeholder="כמעט 🤍 הקישור נשלח רק לעוקבות. אפשר לעקוב ואז ללחוץ כאן למטה">${esc(r.follow_text)}</textarea>
      <label for="fr">אם עדיין לא עוקבת<span class="hint">נשלח אם לחצה "עקבתי" אבל עוד לא עוקבת. אפשר להשאיר ריק.</span></label>
      <textarea id="fr" name="follow_retry">${esc(r.follow_retry)}</textarea>
      <label for="fb">הכפתור<span class="hint">עד 20 תווים</span></label>
      <input id="fb" type="text" name="follow_button" maxlength="20" value="${esc(r.follow_button)}" placeholder="עקבתי">
    </div>

    <h2>התגובה הקטנה מתחת לתגובה שלה</h2>
    <div class="card">
      <p class="small muted" style="margin-top:0">כל פעם נבחרת אחת מהן, כדי שאינסטגרם לא יחשוב שזה ספאם. אפשר להשאיר ריק.</p>
      ${replies.map((t, i) => `<label for="pr${i}" class="small">נוסח ${i + 1}</label><input id="pr${i}" type="text" name="public_reply" value="${esc(t)}">`).join('')}
    </div>

    <div class="card">
      <div class="check"><input id="ac" type="checkbox" name="active" ${r.active ? 'checked' : ''}><label for="ac" style="margin:0">החוק פעיל</label></div>
    </div>

    <div class="actions"><button>שמירה</button><a class="btn ghost" href="/admin">ביטול</a></div>
  </form>
  ${rule ? `<form method="post" action="/admin/rule/delete" class="actions"><input type="hidden" name="id" value="${rule.id}"><button class="danger">מחיקת החוק</button></form>` : ''}`);
}

async function saveRuleFromForm(request, env) {
  const f = await request.formData();
  const text = (k) => String(f.get(k) ?? '').trim();
  const id = text('id') ? Number(text('id')) : null;
  let labels = {};
  try { labels = JSON.parse(text('labels') || '{}'); } catch { /* none */ }
  const mediaId = text('media_id') || null;
  const existing = id ? await db.getRule(env, id) : null;

  const rule = {
    id,
    words: text('words'),
    media_id: mediaId,
    media_label: mediaId ? labels[mediaId] ?? existing?.media_label ?? 'פוסט' : null,
    media_thumb: null,
    in_comments: f.get('in_comments') ? 1 : 0,
    in_dms: f.get('in_dms') ? 1 : 0,
    opening_text: f.get('use_opening') ? text('opening_text') || null : null,
    opening_button: f.get('use_opening') ? text('opening_button') || null : null,
    link_text: text('link_text'),
    link_button: text('link_button'),
    link_url: text('link_url'),
    follow_gate: f.get('follow_gate') ? 1 : 0,
    follow_text: text('follow_text') || null,
    follow_retry: text('follow_retry') || null,
    follow_button: text('follow_button') || null,
    public_replies: f.getAll('public_reply').map((s) => String(s).trim()).filter(Boolean),
    active: f.get('active') ? 1 : 0,
  };

  const problem =
    !rule.words ? 'חסרה מילת קוד.' :
    !rule.in_comments && !rule.in_dms ? 'צריך לבחור לפחות אחד: בתגובות או בפרטי.' :
    !/^https:\/\//.test(rule.link_url) ? 'הקישור צריך להתחיל ב-https://' :
    !rule.link_text || !rule.link_button ? 'חסר טקסט להודעה או לכפתור.' : null;
  if (problem) return ruleForm(env, id, problem);

  await db.saveRule(env, rule);
  return redirect('/admin');
}

async function toggleRule(request, env) {
  const id = Number((await request.formData()).get('id'));
  const r = await db.getRule(env, id);
  if (r) await db.saveRule(env, { ...r, active: r.active ? 0 : 1 });
  return redirect('/admin');
}

async function removeRule(request, env) {
  await db.deleteRule(env, Number((await request.formData()).get('id')));
  return redirect('/admin');
}

// Instagram image links expire, so the admin page asks for a fresh one each time.
async function thumb(env, mediaId) {
  const account = await db.getAccount(env);
  if (!account || !/^\d+$/.test(mediaId)) return new Response(null, { status: 404 });
  try {
    const m = await mediaThumb(env, account, mediaId);
    const src = m.thumbnail_url || m.media_url;
    return src ? Response.redirect(src, 302) : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
}

// ---------- connecting Instagram ----------

function callbackUrl(url) {
  return `${url.origin}/admin/connect/done`;
}

function connectStart(env, url) {
  if (!env.META_APP_ID || !env.LOGIN_CONFIG_ID) {
    return page('חיבור', '<div class="note bad">חסרים פרטי האפליקציה של מטא בהגדרות השרת.</div><a href="/admin">חזרה</a>');
  }
  const state = randomToken(16);
  return redirect(loginUrl(env, callbackUrl(url), state), { 'Set-Cookie': cookie('boomerang_state', state, 600) });
}

async function connectDone(request, env, url) {
  const state = readCookie(request, 'boomerang_state');
  if (!state || !sameText(state, url.searchParams.get('state'))) return page('חיבור', '<div class="note bad">החיבור לא הושלם. אפשר לנסות שוב.</div><a href="/admin/connect">לנסות שוב</a>');
  const code = url.searchParams.get('code');
  if (!code) return page('חיבור', '<div class="note bad">ביטלת את החיבור, או שמטא לא אישרה אותו.</div><a href="/admin">חזרה</a>');

  const { token, expiresAt } = await tokenFromCode(env, code, callbackUrl(url));
  const accounts = await instagramAccounts(env, token);
  if (accounts.length === 0) {
    return page('חיבור', '<div class="note bad">לא מצאתי חשבון אינסטגרם בחיבור הזה. בחלון של מטא צריך לסמן את חשבון האינסטגרם.</div><a href="/admin/connect">לנסות שוב</a>');
  }
  if (accounts.length === 1) return finishConnect(env, { ig_id: accounts[0].id, username: accounts[0].username, token, expiresAt });

  // Several accounts: keep the token for a few minutes and let her choose.
  await db.setSetting(env, 'pending_login', JSON.stringify({ token, expiresAt, accounts, until: Date.now() + 10 * 60e3 }));
  return page('בחירת חשבון', `<h1>איזה חשבון לחבר?</h1>${accounts.map((a) => `<form method="post" action="/admin/connect/choose" class="card row">
    <input type="hidden" name="id" value="${esc(a.id)}"><div class="grow word">@${esc(a.username)}</div><button>זה</button></form>`).join('')}`,
  { headers: { 'Set-Cookie': cookie('boomerang_state', '', 0) } });
}

async function connectChoose(request, env) {
  const id = String((await request.formData()).get('id'));
  const pending = JSON.parse((await db.getSetting(env, 'pending_login')) || 'null');
  await db.setSetting(env, 'pending_login', 'null');
  const chosen = pending && pending.until > Date.now() && pending.accounts.find((a) => a.id === id);
  if (!chosen) return redirect('/admin/connect');
  return finishConnect(env, { ig_id: chosen.id, username: chosen.username, token: pending.token, expiresAt: pending.expiresAt });
}

async function finishConnect(env, account) {
  await db.saveAccount(env, account);
  let note = '';
  try { await subscribeAccount(env, account); } catch (err) { note = `<p class="small muted">שימי לב: לא הצלחתי להירשם לעדכונים (${esc(err.message)}). כדאי לנסות לחבר שוב.</p>`; }
  return page('מחובר', `<div class="note">מחובר ל-@${esc(account.username)} ✓</div>${note}<a class="btn" href="/admin">לדף הניהול</a>`,
    { headers: { 'Set-Cookie': cookie('boomerang_state', '', 0) } });
}
