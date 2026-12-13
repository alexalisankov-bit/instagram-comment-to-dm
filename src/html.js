// עיצוב הדפים: רקע שמנת, טקסט אספרסו, גופן אסיסטנט
// Page shell and small HTML helpers.

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const CSS = `
:root{--cream:#FFFFFF;--sand:#F1E8D8;--esp:#16110E;--brown:#8E6A36;--nude:#CFAF78;--gold:linear-gradient(170deg,#C9A267,#B08A52 45%,#8E6A36);--line:rgba(176,138,82,.28);--ok:#4E6B4A;--bad:#A04A3A}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--cream);color:var(--esp);font:17px/1.55 Assistant,system-ui,sans-serif}
::selection{background:var(--nude);color:#fff}
a{color:var(--brown);text-underline-offset:3px}
main{max-width:720px;margin:0 auto;padding:28px 18px 80px}
header.top{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:22px}
h1{font-size:34px;font-weight:800;letter-spacing:-.5px;margin:0}
h1 small{display:block;font-size:17px;font-weight:300;color:var(--brown);letter-spacing:0}
h2{font-size:22px;font-weight:800;margin:34px 0 12px}
.card{background:rgba(255,255,255,.62);border:1px solid rgba(255,255,255,.9);border-radius:22px;padding:18px 20px;box-shadow:0 10px 30px -18px rgba(60,40,28,.35)}
.card+.card{margin-top:12px}
.muted{color:var(--brown)}
.small{font-size:14px}
.row{display:flex;gap:14px;align-items:center}
.grow{flex:1;min-width:0}
.pill{display:inline-block;font-size:13px;font-weight:700;padding:3px 10px;border-radius:99px;background:var(--esp);color:var(--cream)}
.pill.off{background:var(--sand);color:var(--esp)}
.pill.warn{background:var(--bad)}
.thumb{width:64px;height:80px;border-radius:12px;object-fit:cover;background:var(--sand);flex:none}
.word{font-weight:800;font-size:20px}
button,.btn{font:inherit;font-weight:700;border:0;border-radius:14px;padding:12px 18px;background:var(--esp);color:var(--cream);cursor:pointer;text-decoration:none;display:inline-block}
button.ghost,.btn.ghost{background:transparent;color:var(--esp);border:1.5px solid var(--esp)}
button.danger{background:transparent;color:var(--bad);border:1.5px solid var(--bad)}
button:focus-visible,.btn:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--nude);outline-offset:2px}
label{display:block;font-weight:700;margin:18px 0 6px}
label .hint{display:block;font-weight:400;font-size:14px;color:var(--brown)}
input[type=text],input[type=url],input[type=password],textarea{width:100%;font:inherit;color:var(--esp);background:#fff;border:1.5px solid var(--line);border-radius:14px;padding:12px 14px}
textarea{min-height:92px;resize:vertical}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:600;margin:12px 0}
.check input{width:22px;height:22px;accent-color:var(--esp);margin-top:2px;flex:none}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:10px}
.pick{position:relative;display:block;margin:0;cursor:pointer}
.pick input{position:absolute;opacity:0}
.pick .box{display:block;border-radius:14px;overflow:hidden;border:3px solid transparent;aspect-ratio:4/5;background:var(--sand)}
.pick img{width:100%;height:100%;object-fit:cover;display:block}
.pick .all{display:grid;place-items:center;height:100%;text-align:center;font-weight:800;padding:8px}
.pick input:checked+.box{border-color:var(--esp)}
.pick input:focus-visible+.box{outline:3px solid var(--nude)}
fieldset{border:0;padding:0;margin:0}
.log{list-style:none;padding:0;margin:0}
.log li{display:flex;gap:10px;padding:9px 0;border-bottom:1px solid var(--line);font-size:15px}
.log li:last-child{border-bottom:0}
.log time{color:var(--brown);flex:none;font-variant-numeric:tabular-nums}
.note{background:var(--esp);color:var(--cream);border-radius:16px;padding:14px 18px;margin-bottom:18px}
.note.bad{background:var(--bad)}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:24px}

body{background:transparent}
header.top{border-bottom:1px solid var(--line);padding-bottom:16px}
h1{font-weight:300;letter-spacing:1px;font-size:38px}
h2{font-size:15px;font-weight:700;letter-spacing:2px;background:var(--gold);-webkit-background-clip:text;background-clip:text;color:transparent}
.card{background:rgba(255,255,255,.42);backdrop-filter:blur(26px) saturate(1.25);-webkit-backdrop-filter:blur(26px) saturate(1.25);border:1.5px solid rgba(255,255,255,.85);box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 14px 34px -24px rgba(142,106,54,.5)}
body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background:
radial-gradient(38% 28% at 85% 12%,rgba(207,175,120,.45),transparent 70%),
radial-gradient(42% 30% at 10% 38%,rgba(217,200,180,.75),transparent 70%),
radial-gradient(40% 28% at 80% 66%,rgba(196,154,138,.35),transparent 70%),
radial-gradient(45% 30% at 20% 92%,rgba(237,217,174,.55),transparent 70%),#FBF8F3}
input[type=text],input[type=url],input[type=password],textarea{background:rgba(255,255,255,.75)}
button,.btn{background:#16110E;color:#fff}
button.ghost,.btn.ghost{background:#fff;color:#16110E;border:1.5px solid #16110E}
.pill{background:#DCEBD9;color:#3F6B45}
.pill.off{background:#F6DCD8;color:#9A4A40}
.note{background:var(--gold);color:#fff}
.word{font-weight:700}
.pick input:checked+.box{border-color:#B08A52}
.check input{accent-color:#B08A52}
input[type=text],input[type=url],input[type=password],textarea{border-color:var(--line)}
`;

export function page(title, body, { status = 200, headers = {} } = {}) {
  const html = `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Assistant:wght@300;400;600;700;800&display=swap">
<style>${CSS}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; form-action 'self' https://www.facebook.com; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

export function redirect(to, headers = {}) {
  return new Response(null, { status: 303, headers: { Location: to, ...headers } });
}

const TZ = 'Asia/Jerusalem';
export function when(ms) {
  return new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}
