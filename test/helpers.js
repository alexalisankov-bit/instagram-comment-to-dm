// A small stand-in for Cloudflare D1 (built on Node's own SQLite) and a fake Meta API.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...args) { this.args = args.map((a) => (a === undefined ? null : a)); return this; }
  async first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    raw: db,
    prepare: (sql) => new Stmt(db, sql),
    batch: async (stmts) => Promise.all(stmts.map((s) => s.run())),
  };
}

// Records every call; answers according to `rules` ({ match(url, init) -> {status, body} }).
export function fakeMeta(handlers = []) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const call = { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    for (const h of handlers) {
      const out = h(call);
      if (out) return new Response(JSON.stringify(out.body ?? {}), { status: out.status ?? 200 });
    }
    return new Response(JSON.stringify({ id: 'ok', message_id: 'm1', recipient_id: 'r1' }), { status: 200 });
  };
  fn.calls = calls;
  return fn;
}

export async function makeEnv(handlers) {
  const env = { DB: fakeD1(), GRAPH_VERSION: 'v27.0', MAX_PER_HOUR: '150', fetch: fakeMeta(handlers) };
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
    .bind('account', JSON.stringify({ ig_id: '1784', username: 'my_beauty_page', token: 'TKN', expiresAt: Date.now() + 50 * 864e5 })).run();
  return env;
}

export function commentHook({ id = 'c1', from = 'u1', username = 'dana', media = 'p1', text = 'בומרנג' } = {}) {
  return { object: 'instagram', entry: [{ id: '1784', time: 1, changes: [{ field: 'comments', value: { id, text, from: { id: from, username }, media: { id: media } } }] }] };
}

export function dmHook({ from = 'u1', text = 'בומרנג', mid = 'mid1', quick = null, echo = false } = {}) {
  const message = { mid, text };
  if (quick) message.quick_reply = { payload: quick };
  if (echo) message.is_echo = true;
  return { object: 'instagram', entry: [{ id: '1784', time: 1, messaging: [{ sender: { id: from }, recipient: { id: '1784' }, timestamp: 1, message }] }] };
}
