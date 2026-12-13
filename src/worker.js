// בומרנג: הודעה אוטומטית בפרטי למי שמגיבה מילה
// Boomerang: an automatic private message for anyone who comments a word.
// Runs on Cloudflare Workers, so it works when the computer is off.

import * as db from './db.js';
import { webhookIsGenuine, sameText } from './security.js';
import { readEvents, handleEvents, drainOutbox } from './flow.js';
import { handleAdmin } from './admin.js';
import { longLived } from './graph.js';
import { page, redirect, esc } from './html.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/webhook') return await webhook(request, env, ctx, url);
      if (url.pathname.startsWith('/admin')) return await handleAdmin(request, env, url);
      if (url.pathname === '/privacy') return privacy(env);
      if (url.pathname === '/data-deletion') return dataDeletion(env);
      if (url.pathname === '/') return redirect('/admin');
      return new Response('Not found', { status: 404 });
    } catch (err) {
      console.error(err);
      return page('שגיאה', `<div class="note bad">משהו השתבש: ${esc(err.message)}</div><a href="/admin">חזרה</a>`, { status: 500 });
    }
  },

  // Every few minutes: send what waited, renew the connection, tidy up.
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await drainOutbox(env);
      await renewConnection(env);
      if (new Date().getUTCMinutes() < 5) await db.cleanup(env);
    })());
  },
};

async function webhook(request, env, ctx, url) {
  // Meta checks the address once, when the webhook is set up.
  if (request.method === 'GET') {
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && sameText(url.searchParams.get('hub.verify_token'), env.VERIFY_TOKEN);
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('Forbidden', { status: 403 });
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const raw = await request.arrayBuffer();
  if (!(await webhookIsGenuine(raw, request.headers.get('X-Hub-Signature-256'), env.META_APP_SECRET))) {
    return new Response('Bad signature', { status: 401 });
  }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response('Bad JSON', { status: 400 }); }

  // Answer Meta right away and do the work in the background.
  ctx.waitUntil((async () => {
    const account = await db.getAccount(env);
    const events = readEvents(body, account?.ig_id);
    if (events.length) await handleEvents(env, events);
  })().catch((err) => console.error('webhook', err)));
  return new Response('EVENT_RECEIVED');
}

// The connection to Instagram lasts about 60 days. Renew it when 10 days are left.
async function renewConnection(env) {
  const account = await db.getAccount(env);
  if (!account || account.expiresAt - Date.now() > 10 * 864e5) return;
  const last = Number(await db.getSetting(env, 'last_renew_try')) || 0;
  if (Date.now() - last < 12 * 36e5) return;
  await db.setSetting(env, 'last_renew_try', Date.now());
  try {
    const fresh = await longLived(env, account.token);
    await db.saveAccount(env, { ...account, ...fresh });
  } catch (err) {
    await db.log(env, 'error', { detail: `חידוש החיבור לאינסטגרם נכשל: ${err.message}. צריך לחבר מחדש בדף הניהול.` });
  }
}

function privacy(env) {
  const name = esc(env.BRAND_NAME || 'בומרנג');
  const mail = esc(env.CONTACT_EMAIL || '');
  return page('מדיניות פרטיות', `<h1>מדיניות פרטיות<small>${name}</small></h1><div class="card">
    <p>הכלי הזה שולח הודעה אוטומטית בפרטי באינסטגרם למי שמגיבה מילה מסוימת על פוסט, או שולחת אותה בפרטי.</p>
    <p>מה נשמר: המזהה של החשבון באינסטגרם, שם המשתמש, המילה שנכתבה ומתי נשלחה ההודעה. זה נשמר רק כדי לא לשלוח את אותה הודעה פעמיים ולהציג סיכום לבעלת החשבון.</p>
    <p>המידע לא נמכר ולא מועבר לאף אחד. רשומות הפעילות נמחקות אחרי 90 יום.</p>
    <p>לשאלות או למחיקת המידע: ${mail ? `<a href="mailto:${mail}">${mail}</a>` : 'בהודעה פרטית באינסטגרם'}.</p></div>`);
}

function dataDeletion(env) {
  const mail = esc(env.CONTACT_EMAIL || '');
  return page('מחיקת מידע', `<h1>מחיקת מידע</h1><div class="card">
    <p>כדי למחוק את המידע שלך מהכלי, אפשר לשלוח בקשה ${mail ? `למייל <a href="mailto:${mail}">${mail}</a>` : 'בהודעה פרטית באינסטגרם'} עם שם המשתמש שלך באינסטגרם. המידע יימחק תוך 30 יום.</p></div>`);
}
