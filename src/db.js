// קריאה וכתיבה לבסיס הנתונים
// Small helpers over D1.

export async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

export async function setSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, String(value)).run();
}

// The connected Instagram account: { ig_id, username, token, expiresAt }
export async function getAccount(env) {
  const raw = await getSetting(env, 'account');
  return raw ? JSON.parse(raw) : null;
}

export async function saveAccount(env, account) {
  await setSetting(env, 'account', JSON.stringify(account));
}

// Secret used to sign the admin cookie; created on first use.
export async function sessionSecret(env) {
  let s = await getSetting(env, 'session_secret');
  if (!s) {
    s = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await setSetting(env, 'session_secret', s);
  }
  return s;
}

export async function activeRules(env) {
  const { results } = await env.DB.prepare('SELECT * FROM rules WHERE active = 1 ORDER BY id').all();
  return results.map(parseRule);
}

export async function allRules(env) {
  const { results } = await env.DB.prepare('SELECT * FROM rules ORDER BY active DESC, id DESC').all();
  return results.map(parseRule);
}

export async function getRule(env, id) {
  const row = await env.DB.prepare('SELECT * FROM rules WHERE id = ?').bind(id).first();
  return row ? parseRule(row) : null;
}

function parseRule(r) {
  let replies = [];
  try { replies = JSON.parse(r.public_replies || '[]'); } catch { /* keep empty */ }
  return { ...r, public_replies: Array.isArray(replies) ? replies : [] };
}

const RULE_FIELDS = ['words', 'media_id', 'media_label', 'media_thumb', 'in_comments', 'in_dms', 'opening_text', 'opening_button',
  'link_text', 'link_button', 'link_url', 'follow_gate', 'follow_text', 'follow_retry', 'follow_button', 'public_replies', 'active'];

export async function saveRule(env, rule) {
  const values = RULE_FIELDS.map((f) => (f === 'public_replies' ? JSON.stringify(rule.public_replies ?? []) : rule[f] ?? null));
  if (rule.id) {
    await env.DB.prepare(`UPDATE rules SET ${RULE_FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`)
      .bind(...values, rule.id).run();
    return rule.id;
  }
  const res = await env.DB.prepare(`INSERT INTO rules (${RULE_FIELDS.join(', ')}, created_at) VALUES (${RULE_FIELDS.map(() => '?').join(', ')}, ?)`)
    .bind(...values, Date.now()).run();
  return res.meta.last_row_id;
}

export async function deleteRule(env, id) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(id),
    env.DB.prepare('DELETE FROM deliveries WHERE rule_id = ?').bind(id),
  ]);
}

export async function getDelivery(env, ruleId, userId) {
  return env.DB.prepare('SELECT * FROM deliveries WHERE rule_id = ? AND user_id = ?').bind(ruleId, userId).first();
}

export async function waitingForFollow(env, userId) {
  return env.DB.prepare("SELECT rule_id FROM deliveries WHERE user_id = ? AND stage = 'asked_follow' ORDER BY updated_at DESC LIMIT 1").bind(userId).first();
}

export async function setDelivery(env, ruleId, userId, username, stage) {
  await env.DB.prepare(`INSERT INTO deliveries (rule_id, user_id, username, stage, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(rule_id, user_id) DO UPDATE SET stage = excluded.stage, updated_at = excluded.updated_at,
    username = COALESCE(excluded.username, deliveries.username)`)
    .bind(ruleId, userId, username ?? null, stage, Date.now()).run();
}

// Returns true the first time a key is seen.
export async function firstTime(env, key) {
  const res = await env.DB.prepare('INSERT OR IGNORE INTO seen_events (event_key, at) VALUES (?, ?)').bind(key, Date.now()).run();
  return res.meta.changes > 0;
}

export async function log(env, what, { ruleId = null, username = null, detail = null } = {}) {
  await env.DB.prepare('INSERT INTO activity (at, rule_id, username, what, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(Date.now(), ruleId, username, what, detail == null ? null : String(detail).slice(0, 500)).run();
}

const SENDS = "('opened','follow_asked','link_sent')";

export async function sentLastHour(env) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM activity WHERE what IN ${SENDS} AND at > ?`).bind(Date.now() - 36e5).first();
  return row?.n ?? 0;
}

export async function enqueue(env, job, delayMs = 10 * 60e3) {
  await env.DB.prepare('INSERT INTO outbox (job, not_before, created_at) VALUES (?, ?, ?)')
    .bind(JSON.stringify(job), Date.now() + delayMs, Date.now()).run();
}

export async function dueJobs(env, limit) {
  const { results } = await env.DB.prepare('SELECT * FROM outbox WHERE not_before <= ? ORDER BY id LIMIT ?').bind(Date.now(), limit).all();
  return results.map((r) => ({ ...r, job: JSON.parse(r.job) }));
}

export async function finishJob(env, id) {
  await env.DB.prepare('DELETE FROM outbox WHERE id = ?').bind(id).run();
}

export async function retryJob(env, id, tries) {
  await env.DB.prepare('UPDATE outbox SET tries = ?, not_before = ? WHERE id = ?').bind(tries, Date.now() + 15 * 60e3, id).run();
}

export async function cleanup(env) {
  const weekAgo = Date.now() - 7 * 864e5;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM seen_events WHERE at < ?').bind(weekAgo),
    env.DB.prepare('DELETE FROM activity WHERE at < ?').bind(Date.now() - 90 * 864e5),
    // a private reply is only allowed within 7 days of the comment
    env.DB.prepare('DELETE FROM outbox WHERE created_at < ?').bind(weekAgo + 36e5),
  ]);
}
