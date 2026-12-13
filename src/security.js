// חתימות, סיסמה ועוגיית כניסה
// Signatures, password check and the admin session cookie.

const enc = new TextEncoder();

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function hmacHex(secret, data) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), typeof data === 'string' ? enc.encode(data) : data);
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Constant-time string compare.
export function sameText(a, b) {
  a = String(a ?? ''); b = String(b ?? '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// Meta signs every webhook body with the app secret: X-Hub-Signature-256: sha256=<hex>
export async function webhookIsGenuine(rawBody, header, appSecret) {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false;
  const expected = await hmacHex(appSecret, rawBody);
  return sameText(header.slice(7), expected);
}

export function randomToken(bytes = 24) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const SESSION_DAYS = 14;

// Cookie value: <expiry>.<hmac(expiry)>
export async function makeSession(secret, now = Date.now()) {
  const exp = String(now + SESSION_DAYS * 864e5);
  return `${exp}.${await hmacHex(secret, `session:${exp}`)}`;
}

export async function sessionIsValid(secret, value, now = Date.now()) {
  if (!value || !value.includes('.')) return false;
  const [exp, sig] = value.split('.');
  if (!/^\d+$/.test(exp) || Number(exp) < now) return false;
  return sameText(sig, await hmacHex(secret, `session:${exp}`));
}

export function readCookie(request, name) {
  const all = request.headers.get('Cookie') || '';
  for (const part of all.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function cookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
