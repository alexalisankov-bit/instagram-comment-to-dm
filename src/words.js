// מציאת מילת הקוד בתוך תגובה או הודעה
// Finding a trigger word inside a comment or a message.

// Hebrew vowel marks and cantillation, plus invisible direction marks.
const MARKS = /[֑-ׇ‎‏‪-‮⁦-⁩]/g;

// Final letters, so "שלום" and "שלומ" are treated alike.
const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

export function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(MARKS, '')
    .toLowerCase()
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    // Everything that is not a letter or digit becomes a space (emoji, quotes, #, @ ...).
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// "בומרנג, boomerang" -> ["בומרנג", "boomerang"]
export function splitWords(list) {
  return String(list ?? '')
    .split(/[,\n،]/)
    .map((w) => normalize(w))
    .filter(Boolean);
}

// True when one of the trigger words (or phrases) appears as whole words.
// Hebrew prefixes are allowed in front: "ובומרנג", "הבומרנג", "לבומרנג".
export function hasTrigger(text, triggers) {
  const hay = ` ${normalize(text)} `;
  if (hay.trim() === '') return false;
  return triggers.some((t) => {
    if (!t) return false;
    if (hay.includes(` ${t} `)) return true;
    // one or two Hebrew prefix letters glued to the word
    const re = new RegExp(`\\s[ובכלמהש]{1,2}${escapeRe(t)}\\s`, 'u');
    return /^[א-ת]/.test(t) && re.test(hay);
  });
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Pick the first active rule that fits this comment / message.
// Rules for a specific post win over rules for every post.
export function pickRule(rules, { text, mediaId, channel }) {
  const fits = rules.filter((r) =>
    r.active &&
    (channel === 'comment' ? r.in_comments : r.in_dms) &&
    (channel !== 'comment' || !r.media_id || r.media_id === mediaId) &&
    hasTrigger(text, splitWords(r.words))
  );
  fits.sort((a, b) => (b.media_id ? 1 : 0) - (a.media_id ? 1 : 0) || a.id - b.id);
  return fits[0] ?? null;
}
