// כל הדיבור עם מטא (אינסטגרם) נמצא כאן
// Everything that talks to Meta's Graph API lives here.

export class GraphError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    super(e.message || `Graph API ${status}`);
    this.status = status;
    this.code = e.code;
    this.subcode = e.error_subcode;
  }
}

export function graphBase(env) {
  return `https://graph.facebook.com/${env.GRAPH_VERSION || 'v27.0'}`;
}

async function call(env, method, path, { token, query = {}, body } = {}) {
  const url = new URL(`${graphBase(env)}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
  const init = { method, headers: {} };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await (env.fetch ?? fetch)(url.toString(), init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new GraphError(res.status, data);
  return data;
}

// ---------- message shapes ----------

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// Text with one tap-button underneath. Tapping it opens the conversation for us
// (Meta only lets us check "follows you?" after the person interacts in the DM).
export function textWithChoice(text, buttonTitle, payload) {
  return {
    text,
    quick_replies: [{ content_type: 'text', title: cut(buttonTitle, 20), payload }],
  };
}

// Text with a button that opens the link.
export function textWithLink(text, buttonTitle, url) {
  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: cut(text, 640),
        buttons: [{ type: 'web_url', url, title: cut(buttonTitle, 20) }],
      },
    },
  };
}

// Plain fallback when templates are refused.
export function textAndLink(text, url) {
  return { text: `${text}\n${url}` };
}

// ---------- sending ----------

// First message to someone who commented (a "private reply"). One per comment, within 7 days.
export function privateReply(env, account, commentId, message) {
  return call(env, 'POST', `${account.ig_id}/messages`, {
    token: account.token,
    body: { recipient: { comment_id: commentId }, message },
  });
}

// Any later message, inside the 24 hours after the person last wrote or tapped.
export function sendMessage(env, account, userId, message) {
  return call(env, 'POST', `${account.ig_id}/messages`, {
    token: account.token,
    body: { recipient: { id: userId }, message },
  });
}

// Send a link message, falling back to plain text if the button template is refused.
export async function sendLink(env, account, to, text, buttonTitle, url) {
  const send = (m) => (to.commentId ? privateReply(env, account, to.commentId, m) : sendMessage(env, account, to.userId, m));
  try {
    return await send(textWithLink(text, buttonTitle, url));
  } catch (err) {
    if (err instanceof GraphError && err.status >= 400 && err.status < 500 && err.code !== 190 && err.code !== 10) {
      return send(textAndLink(text, url));
    }
    throw err;
  }
}

// Small public reply under the comment.
export function replyUnderComment(env, account, commentId, text) {
  return call(env, 'POST', `${commentId}/replies`, { token: account.token, query: { message: text } });
}

// Does this person follow the account? true / false, or null if Meta won't tell us yet.
export async function followsAccount(env, account, userId) {
  try {
    const data = await call(env, 'GET', userId, { token: account.token, query: { fields: 'is_user_follow_business' } });
    return typeof data.is_user_follow_business === 'boolean' ? data.is_user_follow_business : null;
  } catch (err) {
    if (err instanceof GraphError && err.status < 500) return null;
    throw err;
  }
}

// ---------- account ----------

export function recentMedia(env, account, limit = 24) {
  return call(env, 'GET', `${account.ig_id}/media`, {
    token: account.token,
    query: { fields: 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp', limit: String(limit) },
  });
}

export function mediaThumb(env, account, mediaId) {
  return call(env, 'GET', mediaId, { token: account.token, query: { fields: 'thumbnail_url,media_url,media_type' } });
}

// Ask Meta to send us comments and messages for this account.
export function subscribeAccount(env, account) {
  return call(env, 'POST', `${account.ig_id}/subscribed_apps`, {
    token: account.token,
    query: { subscribed_fields: 'comments,messages,messaging_postbacks' },
  });
}

// ---------- connecting (Facebook Login for Business) ----------

export function loginUrl(env, redirectUri, state) {
  const u = new URL(`https://www.facebook.com/${env.GRAPH_VERSION || 'v27.0'}/dialog/oauth`);
  u.searchParams.set('client_id', env.META_APP_ID);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('config_id', env.LOGIN_CONFIG_ID);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('state', state);
  return u.toString();
}

export async function tokenFromCode(env, code, redirectUri) {
  const short = await call(env, 'GET', 'oauth/access_token', {
    query: { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, redirect_uri: redirectUri, code },
  });
  return longLived(env, short.access_token);
}

// Swap a token for a ~60 day one. Also used to renew before it runs out.
export async function longLived(env, token) {
  const data = await call(env, 'GET', 'oauth/access_token', {
    query: { grant_type: 'fb_exchange_token', client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, fb_exchange_token: token },
  });
  const expiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : Date.now() + 60 * 864e5;
  return { token: data.access_token, expiresAt };
}

// Which Instagram accounts this login gave us.
export async function instagramAccounts(env, token) {
  const data = await call(env, 'GET', 'me/assigned_instagram_accounts', { token, query: { fields: 'id,username' } });
  return data.data ?? [];
}
