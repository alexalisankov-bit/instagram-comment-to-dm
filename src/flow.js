// מה קורה כשמישהי מגיבה או כותבת בפרטי
// What happens when someone comments or writes a private message.

import * as db from './db.js';
import { pickRule, hasTrigger, splitWords } from './words.js';
import { privateReply, sendMessage, sendLink, replyUnderComment, followsAccount, textWithChoice, GraphError } from './graph.js';

const TAP = 'BOOMERANG:';            // payload prefix of our tap-buttons
const DEFAULT_OPENING = 'היי 🤍 ראיתי את התגובה שלך. לשלוח לך את הקישור?';
const DEFAULT_OPENING_BUTTON = 'כן, שלחי לי';
const DEFAULT_FOLLOW = 'כמעט 🤍 הקישור נשלח רק לעוקבות. אפשר לעקוב ואז ללחוץ כאן למטה';
const DEFAULT_FOLLOW_BUTTON = 'עקבתי';
const FOLLOWED_WORDS = splitWords('עקבתי, עקבתי!, עוקבת, עשיתי מעקב');

// ---------- reading the webhook ----------

// Turns Meta's webhook body into a flat list of events we care about.
export function readEvents(body, ownId) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      if (ch.field !== 'comments' || !ch.value) continue;
      const v = ch.value;
      if (!v.id || !v.from?.id || v.from.id === ownId) continue;
      out.push({
        kind: 'comment',
        key: `c:${v.id}`,
        commentId: v.id,
        userId: v.from.id,
        username: v.from.username ?? null,
        mediaId: v.media?.id ?? null,
        text: v.text ?? '',
      });
    }
    for (const m of entry.messaging ?? []) {
      const userId = m.sender?.id;
      if (!userId || userId === ownId || m.message?.is_echo) continue;
      const payload = m.postback?.payload ?? m.message?.quick_reply?.payload ?? null;
      if (payload && payload.startsWith(TAP)) {
        out.push({ kind: 'tap', key: `t:${m.message?.mid ?? m.postback?.mid ?? `${userId}:${m.timestamp}`}`, userId, ruleId: Number(payload.slice(TAP.length)) });
      } else if (m.message?.text) {
        out.push({ kind: 'dm', key: `m:${m.message.mid ?? `${userId}:${m.timestamp}`}`, userId, text: m.message.text });
      }
    }
  }
  return out;
}

// ---------- handling ----------

export async function handleEvents(env, events, { fromQueue = false } = {}) {
  const account = await db.getAccount(env);
  if (!account) return;
  const rules = await db.activeRules(env);
  for (const ev of events) {
    if (!fromQueue && !(await db.firstTime(env, ev.key))) continue;
    try {
      await handleOne(env, account, rules, ev, fromQueue);
    } catch (err) {
      await db.log(env, 'error', { ruleId: ev.ruleId ?? null, username: ev.username, detail: describe(err) });
      if (fromQueue) throw err;
    }
  }
}

async function handleOne(env, account, rules, ev, fromQueue) {
  if (ev.kind === 'tap') return onTap(env, account, ev);
  if (ev.kind === 'dm' && FOLLOWED_WORDS.some((w) => hasTrigger(ev.text, [w]))) {
    const waiting = await db.waitingForFollow(env, ev.userId);
    if (waiting) return onTap(env, account, { ...ev, ruleId: waiting.rule_id });
  }

  const rule = pickRule(rules, { text: ev.text, mediaId: ev.mediaId, channel: ev.kind });
  if (!rule) return;

  if (!fromQueue && (await overHourlyCap(env))) {
    await db.enqueue(env, ev);
    await db.log(env, 'queued', { ruleId: rule.id, username: ev.username });
    return;
  }

  if (ev.kind === 'comment') return onComment(env, account, rule, ev);
  return onDirectMessage(env, account, rule, ev);
}

async function onComment(env, account, rule, ev) {
  const before = await db.getDelivery(env, rule.id, ev.userId);
  await db.log(env, 'comment', { ruleId: rule.id, username: ev.username, detail: ev.text });
  if (before?.stage === 'sent') return; // already has the link, don't send twice

  const needsTap = rule.follow_gate || rule.opening_text;
  if (needsTap) {
    // A gated rule with no opening message starts with the follow request itself.
    const followFirst = rule.follow_gate && !rule.opening_text;
    const msg = followFirst
      ? textWithChoice(rule.follow_text || DEFAULT_FOLLOW, rule.follow_button || DEFAULT_FOLLOW_BUTTON, `${TAP}${rule.id}`)
      : textWithChoice(rule.opening_text || DEFAULT_OPENING, rule.opening_button || DEFAULT_OPENING_BUTTON, `${TAP}${rule.id}`);
    try {
      await privateReply(env, account, ev.commentId, msg);
      await db.setDelivery(env, rule.id, ev.userId, ev.username, followFirst ? 'asked_follow' : 'opened');
      await db.log(env, followFirst ? 'follow_asked' : 'opened', { ruleId: rule.id, username: ev.username });
    } catch (err) {
      if (!isRefusal(err)) throw err;
      // Meta refused the button. Without a follow check: just send the link.
      // With one: ask her to write the word back, which opens the conversation.
      if (!rule.follow_gate) {
        await sendLink(env, account, { commentId: ev.commentId }, rule.link_text, rule.link_button, rule.link_url);
        await db.setDelivery(env, rule.id, ev.userId, ev.username, 'sent');
        await db.log(env, 'link_sent', { ruleId: rule.id, username: ev.username });
      } else {
        // Plain text; she answers by writing "עקבתי" (or the word), which opens the conversation.
        const word = followFirst ? 'עקבתי' : String(rule.words).split(',')[0].trim();
        const text = msg.text.includes(word) ? msg.text : `${msg.text}\nכדי לקבל אותו, כתבי לי כאן "${word}" 🤍`;
        await privateReply(env, account, ev.commentId, { text });
        await db.setDelivery(env, rule.id, ev.userId, ev.username, followFirst ? 'asked_follow' : 'opened');
        await db.log(env, followFirst ? 'follow_asked' : 'opened', { ruleId: rule.id, username: ev.username });
      }
    }
  } else {
    await sendLink(env, account, { commentId: ev.commentId }, rule.link_text, rule.link_button, rule.link_url);
    await db.setDelivery(env, rule.id, ev.userId, ev.username, 'sent');
    await db.log(env, 'link_sent', { ruleId: rule.id, username: ev.username });
  }

  const reply = pickOne(rule.public_replies);
  if (reply) {
    try {
      await replyUnderComment(env, account, ev.commentId, reply);
      await db.log(env, 'public_reply', { ruleId: rule.id, username: ev.username, detail: reply });
    } catch (err) {
      await db.log(env, 'error', { ruleId: rule.id, username: ev.username, detail: `תגובה פומבית: ${describe(err)}` });
    }
  }
}

// Someone wrote the word in a private message (or replied to a story with it).
async function onDirectMessage(env, account, rule, ev) {
  await db.log(env, 'dm', { ruleId: rule.id, detail: ev.text });
  await giveLinkOrAskToFollow(env, account, rule, ev.userId, null);
}

// Someone tapped one of our buttons ("send me" / "I followed").
async function onTap(env, account, ev) {
  const rule = await db.getRule(env, ev.ruleId);
  if (!rule || !rule.active) return;
  const d = await db.getDelivery(env, rule.id, ev.userId);
  await giveLinkOrAskToFollow(env, account, rule, ev.userId, d?.username ?? null, d?.stage);
}

async function giveLinkOrAskToFollow(env, account, rule, userId, username, stage) {
  if (rule.follow_gate) {
    const follows = await followsAccount(env, account, userId);
    // Only a confirmed follower gets the link (never send when the check fails).
    const ok = follows === true;
    if (follows === null) await db.log(env, 'error', { ruleId: rule.id, username, detail: 'מטא לא ענתה אם היא עוקבת. ביקשנו ממנה לנסות שוב.' });
    if (!ok) {
      const text = stage === 'asked_follow' && rule.follow_retry ? rule.follow_retry : rule.follow_text || DEFAULT_FOLLOW;
      const msg = textWithChoice(text, rule.follow_button || DEFAULT_FOLLOW_BUTTON, `${TAP}${rule.id}`);
      await sendMessage(env, account, userId, msg);
      await db.setDelivery(env, rule.id, userId, username, 'asked_follow');
      await db.log(env, 'follow_asked', { ruleId: rule.id, username });
      return;
    }
  }
  await sendLink(env, account, { userId }, rule.link_text, rule.link_button, rule.link_url);
  await db.setDelivery(env, rule.id, userId, username, 'sent');
  await db.log(env, 'link_sent', { ruleId: rule.id, username });
}

// ---------- limits and the waiting line ----------

async function overHourlyCap(env) {
  const cap = Number(env.MAX_PER_HOUR || 150);
  return (await db.sentLastHour(env)) >= cap;
}

// Runs every few minutes: sends what waited because of the hourly cap.
export async function drainOutbox(env) {
  const cap = Number(env.MAX_PER_HOUR || 150);
  const room = cap - (await db.sentLastHour(env));
  if (room <= 0) return;
  for (const row of await db.dueJobs(env, Math.min(room, 25))) {
    try {
      await handleEvents(env, [row.job], { fromQueue: true });
      await db.finishJob(env, row.id);
    } catch (err) {
      if (row.tries >= 3 || (err instanceof GraphError && err.status >= 400 && err.status < 500)) await db.finishJob(env, row.id);
      else await db.retryJob(env, row.id, row.tries + 1);
    }
  }
}

// ---------- small helpers ----------

function pickOne(list) {
  const clean = (list ?? []).map((s) => String(s).trim()).filter(Boolean);
  return clean.length ? clean[Math.floor(Math.random() * clean.length)] : null;
}

// A 4xx answer that isn't about the token or permissions: the message shape was refused.
function isRefusal(err) {
  return err instanceof GraphError && err.status >= 400 && err.status < 500 && ![10, 190, 200].includes(err.code);
}

function describe(err) {
  if (err instanceof GraphError) return `מטא: ${err.message} (קוד ${err.code ?? err.status})`;
  return String(err?.message ?? err);
}

export const _test = { TAP, DEFAULT_OPENING };
