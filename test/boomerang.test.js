import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, splitWords, hasTrigger, pickRule } from '../src/words.js';
import { webhookIsGenuine, hmacHex, makeSession, sessionIsValid } from '../src/security.js';
import { readEvents, handleEvents, drainOutbox } from '../src/flow.js';
import * as db from '../src/db.js';
import { makeEnv, commentHook, dmHook } from './helpers.js';

// ---------- words ----------

test('normalize ignores emoji, vowels, final letters and case', () => {
  assert.equal(normalize('  בּוּמֶרַנְג!! 🤍 '), 'בומרנג');
  assert.equal(normalize('PDF'), 'pdf');
  assert.equal(normalize('שלום'), normalize('שלומ'));
});

test('trigger matches whole words and Hebrew prefixes only', () => {
  const t = splitWords('בומרנג, mail');
  assert.ok(hasTrigger('בומרנג', t));
  assert.ok(hasTrigger('רוצה! בומרנג 🙏', t));
  assert.ok(hasTrigger('ובומרנג', t));
  assert.ok(hasTrigger('MAIL please', t));
  assert.ok(!hasTrigger('בומרנגים', t));
  assert.ok(!hasTrigger('email', t));
  assert.ok(!hasTrigger('', t));
});

test('a rule for a specific post wins over a rule for every post', () => {
  const rules = [
    { id: 1, active: 1, in_comments: 1, in_dms: 1, media_id: null, words: 'בומרנג' },
    { id: 2, active: 1, in_comments: 1, in_dms: 1, media_id: 'p1', words: 'בומרנג' },
  ];
  assert.equal(pickRule(rules, { text: 'בומרנג', mediaId: 'p1', channel: 'comment' }).id, 2);
  assert.equal(pickRule(rules, { text: 'בומרנג', mediaId: 'p9', channel: 'comment' }).id, 1);
  assert.equal(pickRule([{ ...rules[1], in_dms: 1 }], { text: 'בומרנג', channel: 'dm' }).id, 2);
});

// ---------- security ----------

test('webhook signature check', async () => {
  const body = new TextEncoder().encode('{"a":1}');
  const good = `sha256=${await hmacHex('secret', body)}`;
  assert.ok(await webhookIsGenuine(body, good, 'secret'));
  assert.ok(!(await webhookIsGenuine(body, good, 'other')));
  assert.ok(!(await webhookIsGenuine(body, null, 'secret')));
});

test('admin session expires and cannot be forged', async () => {
  const s = await makeSession('k', 1000);
  assert.ok(await sessionIsValid('k', s, 2000));
  assert.ok(!(await sessionIsValid('k', s, 1000 + 15 * 864e5)));
  assert.ok(!(await sessionIsValid('x', s, 2000)));
  assert.ok(!(await sessionIsValid('k', '99999999999999.abc', 2000)));
});

// ---------- reading webhooks ----------

test('readEvents skips own comments and echoes', () => {
  assert.equal(readEvents(commentHook({ from: '1784' }), '1784').length, 0);
  assert.equal(readEvents(dmHook({ echo: true }), '1784').length, 0);
  const [c] = readEvents(commentHook(), '1784');
  assert.deepEqual([c.kind, c.commentId, c.mediaId, c.username], ['comment', 'c1', 'p1', 'dana']);
  const [t] = readEvents(dmHook({ quick: 'BOOMERANG:7' }), '1784');
  assert.deepEqual([t.kind, t.ruleId], ['tap', 7]);
});

// ---------- whole flows ----------

const baseRule = {
  words: 'בומרנג', media_id: null, in_comments: 1, in_dms: 1, opening_text: null, opening_button: null,
  link_text: 'הנה ה-PDF', link_button: 'לקובץ', link_url: 'https://example.com/f.pdf',
  follow_gate: 0, follow_text: null, follow_button: null, public_replies: ['שלחתי לך 🤍'], active: 1,
};

const sends = (env) => env.fetch.calls.filter((c) => c.url.includes('/1784/messages'));

test('comment without gate: link in private reply + public reply, only once', async () => {
  const env = await makeEnv();
  await db.saveRule(env, baseRule);
  await handleEvents(env, readEvents(commentHook(), '1784'));
  const [dm] = sends(env);
  assert.deepEqual(dm.body.recipient, { comment_id: 'c1' });
  assert.equal(dm.body.message.attachment.payload.buttons[0].url, 'https://example.com/f.pdf');
  assert.ok(env.fetch.calls.some((c) => c.url.includes('/c1/replies')));

  // same webhook again (Meta retry) and a second comment by the same person: nothing more
  await handleEvents(env, readEvents(commentHook(), '1784'));
  await handleEvents(env, readEvents(commentHook({ id: 'c2' }), '1784'));
  assert.equal(sends(env).length, 1);
});

test('button template refused: falls back to text with the link', async () => {
  const env = await makeEnv([(c) => (c.body?.message?.attachment ? { status: 400, body: { error: { message: 'template not supported', code: 100 } } } : null)]);
  await db.saveRule(env, baseRule);
  await handleEvents(env, readEvents(commentHook(), '1784'));
  const last = sends(env).at(-1);
  assert.match(last.body.message.text, /https:\/\/example\.com\/f\.pdf/);
});

test('follow gate: opening -> tap -> not following -> ask -> tap -> following -> link', async () => {
  let following = false;
  const env = await makeEnv([(c) => (c.url.includes('/u1?') ? { body: { is_user_follow_business: following } } : null)]);
  const id = await db.saveRule(env, { ...baseRule, follow_gate: 1 });

  await handleEvents(env, readEvents(commentHook(), '1784'));
  assert.equal(sends(env)[0].body.message.quick_replies[0].payload, `BOOMERANG:${id}`);

  await handleEvents(env, readEvents(dmHook({ quick: `BOOMERANG:${id}`, mid: 'a' }), '1784'));
  assert.ok(sends(env)[1].body.message.quick_replies, 'asked to follow');
  assert.equal((await db.getDelivery(env, id, 'u1')).stage, 'asked_follow');

  following = true;
  await handleEvents(env, readEvents(dmHook({ quick: `BOOMERANG:${id}`, mid: 'b' }), '1784'));
  assert.ok(sends(env)[2].body.message.attachment, 'link sent');
  assert.equal((await db.getDelivery(env, id, 'u1')).stage, 'sent');
});

test('word sent in a private message gets the link directly', async () => {
  const env = await makeEnv();
  await db.saveRule(env, baseRule);
  await handleEvents(env, readEvents(dmHook({ text: 'היי, בומרנג בבקשה' }), '1784'));
  assert.deepEqual(sends(env)[0].body.recipient, { id: 'u1' });
});

test('hourly cap: extra comments wait in the outbox and go out later', async () => {
  const env = await makeEnv();
  env.MAX_PER_HOUR = '1';
  await db.saveRule(env, { ...baseRule, public_replies: [] });
  await handleEvents(env, readEvents(commentHook({ id: 'c1', from: 'u1' }), '1784'));
  await handleEvents(env, readEvents(commentHook({ id: 'c2', from: 'u2' }), '1784'));
  assert.equal(sends(env).length, 1);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox').first()).n, 1);

  // an hour later, with room again
  env.DB.raw.exec('UPDATE activity SET at = at - 3700000');
  env.DB.raw.exec('UPDATE outbox SET not_before = 0');
  await drainOutbox(env);
  assert.equal(sends(env).length, 2);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox').first()).n, 0);
});

test('comments on another post do not trigger a post-specific rule', async () => {
  const env = await makeEnv();
  await db.saveRule(env, { ...baseRule, media_id: 'p1' });
  await handleEvents(env, readEvents(commentHook({ media: 'p2' }), '1784'));
  assert.equal(sends(env).length, 0);
});

test('opening button refused: no gate sends the link, gate asks for the word back', async () => {
  const refuse = (c) => (c.body?.message?.quick_replies ? { status: 400, body: { error: { message: 'quick replies not allowed', code: 100 } } } : null);
  const env = await makeEnv([refuse]);
  await db.saveRule(env, { ...baseRule, opening_text: 'היי', opening_button: 'כן' });
  await handleEvents(env, readEvents(commentHook(), '1784'));
  assert.ok(sends(env).at(-1).body.message.attachment, 'link sent instead');

  const env2 = await makeEnv([refuse]);
  await db.saveRule(env2, { ...baseRule, follow_gate: 1 });
  await handleEvents(env2, readEvents(commentHook(), '1784'));
  assert.match(sends(env2).at(-1).body.message.text, /כתבי לי כאן "עקבתי"/);
});

test('gated rule without opening: follow request first, typed "עקבתי" works, retry text on second ask', async () => {
  let following = false;
  const env = await makeEnv([(c) => (c.url.includes('/u1?') ? { body: { is_user_follow_business: following } } : null)]);
  const id = await db.saveRule(env, { ...baseRule, follow_gate: 1, follow_text: 'עקבי וכתבי עקבתי', follow_retry: 'עוד לא רואה את המעקב' });
  await handleEvents(env, readEvents(commentHook(), '1784'));
  assert.equal(sends(env)[0].body.message.text, 'עקבי וכתבי עקבתי');
  assert.equal((await db.getDelivery(env, id, 'u1')).stage, 'asked_follow');

  await handleEvents(env, readEvents(dmHook({ text: 'עקבתי!', mid: 'x1' }), '1784'));
  assert.equal(sends(env)[1].body.message.text, 'עוד לא רואה את המעקב');

  following = true;
  await handleEvents(env, readEvents(dmHook({ text: 'עקבתי', mid: 'x2' }), '1784'));
  assert.ok(sends(env)[2].body.message.attachment, 'link sent');
});
