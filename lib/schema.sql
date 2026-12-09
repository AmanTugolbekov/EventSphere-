-- Схема PostgreSQL. Разворачивается идемпотентно: npm run db:init
--
-- Даты и время хранятся текстом в формате «YYYY-MM-DD HH:MM» — так их пишет
-- и читает вся остальная часть приложения (lib/format.ts), часовой пояс у
-- событий всегда местный, и приводить его к UTC было бы только вредно.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL  PRIMARY KEY,
  name          TEXT    NOT NULL,
  email         TEXT,
  -- scrypt-хеш пароля; NULL у тех, кто входит только через Google,
  -- и у детских профилей, которые вообще не логинятся
  password_hash TEXT,
  -- идентификатор аккаунта Google (поле sub из id_token)
  google_sub    TEXT,
  -- доступ к экрану модерации: у обычных участников его нет
  is_admin      INTEGER NOT NULL DEFAULT 0,
  birth_year    INTEGER NOT NULL,
  city          TEXT    NOT NULL DEFAULT 'Бишкек',
  avatar        TEXT    NOT NULL DEFAULT '🙂',
  -- NULL для самостоятельного аккаунта; id родителя для детского профиля
  parent_id     INTEGER REFERENCES users(id),
  -- почта подтверждена переходом по ссылке из письма
  email_verified_at TEXT,
  -- общий секрет TOTP (base32); NULL, пока второй фактор не включён
  totp_secret   TEXT,
  totp_enabled  INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

-- Одноразовые коды: подтверждение почты и резервные коды для 2FA.
-- Хранится только хеш — утечка таблицы не даёт войти.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id         SERIAL  PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- email_verify | backup_code
  kind       TEXT    NOT NULL,
  token_hash TEXT    NOT NULL,
  expires_at TEXT,
  used_at    TEXT,
  created_at TEXT    NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS organizers (
  id              SERIAL  PRIMARY KEY,
  user_id         INTEGER NOT NULL UNIQUE REFERENCES users(id),
  display_name    TEXT    NOT NULL,
  about           TEXT    NOT NULL DEFAULT '',
  -- none | pending | verified | rejected
  kyc_status      TEXT    NOT NULL DEFAULT 'none',
  kyc_doc_type    TEXT,
  kyc_doc_last4   TEXT,
  kyc_full_name   TEXT,
  kyc_note        TEXT,
  kyc_submitted_at TEXT,
  kyc_reviewed_at TEXT,
  rating          REAL    NOT NULL DEFAULT 0,
  reviews_count   INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS events (
  id            SERIAL  PRIMARY KEY,
  organizer_id  INTEGER NOT NULL REFERENCES organizers(id),
  title         TEXT    NOT NULL,
  summary       TEXT    NOT NULL DEFAULT '',
  category      TEXT    NOT NULL,
  format        TEXT    NOT NULL DEFAULT 'offline',   -- offline | online | hybrid
  city          TEXT    NOT NULL DEFAULT 'Бишкек',
  district      TEXT    NOT NULL DEFAULT '',          -- Центр, За городом, ...
  venue         TEXT    NOT NULL DEFAULT '',
  price         INTEGER NOT NULL DEFAULT 0,           -- в сомах, 0 = бесплатно
  starts_at     TEXT    NOT NULL,
  ends_at       TEXT,
  deadline_at   TEXT,
  min_age       INTEGER NOT NULL DEFAULT 0,
  max_age       INTEGER NOT NULL DEFAULT 99,
  capacity      INTEGER NOT NULL DEFAULT 0,           -- 0 = без лимита
  cover         TEXT    NOT NULL DEFAULT '🎉',
  -- структурированные блоки, которые собирает AI-копирайтер (JSON-массивы строк)
  timing        TEXT    NOT NULL DEFAULT '[]',
  requirements  TEXT    NOT NULL DEFAULT '[]',
  perks         TEXT    NOT NULL DEFAULT '[]',
  tags          TEXT    NOT NULL DEFAULT '[]',
  details       TEXT    NOT NULL DEFAULT '',
  featured      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS registrations (
  id            SERIAL  PRIMARY KEY,
  event_id      INTEGER NOT NULL REFERENCES events(id),
  -- кто идёт на ивент (может быть детский профиль)
  attendee_id   INTEGER NOT NULL REFERENCES users(id),
  -- кто нажал кнопку (родитель или сам участник)
  booked_by_id  INTEGER NOT NULL REFERENCES users(id),
  -- awaiting_parent | confirmed | cancelled
  status        TEXT    NOT NULL DEFAULT 'confirmed',
  created_at    TEXT    NOT NULL DEFAULT to_char(now(), 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (event_id, attendee_id)
);

-- Почта уникальна среди тех, у кого она есть: нескольким NULL частичный
-- уникальный индекс не мешает, а детские профили как раз без почты.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email  ON users(lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_sub) WHERE google_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_starts   ON events(starts_at);
CREATE INDEX IF NOT EXISTS idx_events_category ON events(category);
CREATE INDEX IF NOT EXISTS idx_regs_attendee   ON registrations(attendee_id);
CREATE INDEX IF NOT EXISTS idx_tokens_user     ON auth_tokens(user_id, kind);
