-- בומרנג: מבנה הנתונים
-- Boomerang data model (Cloudflare D1 / SQLite)

-- Key/value settings: the connected account, its token, the admin session secret.
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per trigger word setup ("חוק").
CREATE TABLE IF NOT EXISTS rules (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  words          TEXT    NOT NULL,              -- one or more trigger words, comma separated
  media_id       TEXT,                          -- NULL = every post, reel and story
  media_label    TEXT,                          -- short caption shown in the admin page
  media_thumb    TEXT,                          -- thumbnail URL at the time of choosing
  in_comments    INTEGER NOT NULL DEFAULT 1,    -- react to comments
  in_dms         INTEGER NOT NULL DEFAULT 1,    -- react to the word sent in a private message / story reply
  opening_text   TEXT,                          -- first message with a "send me" button; NULL = send the link right away
  opening_button TEXT,
  link_text      TEXT    NOT NULL,              -- the message that carries the link
  link_button    TEXT    NOT NULL,
  link_url       TEXT    NOT NULL,
  follow_gate    INTEGER NOT NULL DEFAULT 0,    -- 1 = only followers get the link
  follow_text    TEXT,                          -- what non-followers get
  follow_retry   TEXT,                          -- second ask, if she still does not follow
  follow_button  TEXT,
  public_replies TEXT    NOT NULL DEFAULT '[]', -- JSON array, one picked per comment
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL
);

-- Each person gets each rule's link once (stops loops and double sends).
CREATE TABLE IF NOT EXISTS deliveries (
  rule_id   INTEGER NOT NULL,
  user_id   TEXT    NOT NULL,
  username  TEXT,
  stage     TEXT    NOT NULL,   -- opened | asked_follow | sent
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (rule_id, user_id)
);

-- Messages waiting because the hourly cap was reached.
CREATE TABLE IF NOT EXISTS outbox (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  job       TEXT    NOT NULL,   -- JSON
  tries     INTEGER NOT NULL DEFAULT 0,
  not_before INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Webhook events already handled (Meta retries deliveries).
CREATE TABLE IF NOT EXISTS seen_events (
  event_key TEXT PRIMARY KEY,
  at        INTEGER NOT NULL
);

-- What happened, for the admin page.
CREATE TABLE IF NOT EXISTS activity (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  rule_id  INTEGER,
  username TEXT,
  what     TEXT    NOT NULL,    -- comment | dm | opened | follow_asked | link_sent | public_reply | queued | error
  detail   TEXT
);

CREATE INDEX IF NOT EXISTS activity_at ON activity(at);
CREATE INDEX IF NOT EXISTS outbox_due ON outbox(not_before);
