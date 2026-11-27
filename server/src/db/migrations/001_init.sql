-- =============================================================================
--  001_init.sql — initial schema
--
--  Provenance: this is the DDL validated in `docs/schema.sql`, applied verbatim.
--  Deliberate differences from the design artefact:
--    * no PRAGMA statements (the connection sets them; PRAGMAs inside a
--      transaction are silently ignored, which would be a trap)
--    * no `schema_migrations` table (the migration runner owns it)
--    * no reference seed data (plans/settings are seeded by db/seed.js so they
--      stay idempotent and never overwrite the owner's edited prices)
--
--  A test asserts that the objects created here are exactly the objects created
--  by docs/schema.sql (server/test/schema.test.js).
--
--  NEVER edit an applied migration. Add 002_*.sql instead.
-- =============================================================================

-- --- 1. Identity and access ---------------------------------------------------
CREATE TABLE users (
  id              INTEGER PRIMARY KEY,
  email           TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  name            TEXT    NOT NULL,
  password_hash   TEXT    NOT NULL,
  role            TEXT    NOT NULL CHECK (role IN ('owner', 'staff')),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until    TEXT,
  last_login_at   TEXT,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  CHECK (length(trim(name)) > 0)
);

CREATE TABLE sessions (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT    NOT NULL,
  expires_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  revoked_at   TEXT
);
CREATE INDEX idx_sessions_user    ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- --- 2. Members ---------------------------------------------------------------
CREATE TABLE members (
  id             INTEGER PRIMARY KEY,
  member_code    TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  name           TEXT    NOT NULL,
  mobile         TEXT,
  alt_mobile     TEXT,
  gender         TEXT    CHECK (gender IN ('male', 'female', 'other')),
  dob            TEXT,
  address        TEXT,
  photo_path     TEXT,
  join_date      TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  archive_reason TEXT,
  archived_at    TEXT,
  notes          TEXT,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (length(trim(member_code)) > 0),
  CHECK (length(trim(name)) > 0),
  CHECK (mobile     IS NULL OR (length(mobile)     = 10 AND mobile     NOT GLOB '*[^0-9]*')),
  CHECK (alt_mobile IS NULL OR (length(alt_mobile) = 10 AND alt_mobile NOT GLOB '*[^0-9]*')),
  CHECK (join_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (dob IS NULL OR dob GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (status = 'active'   AND archived_at IS NULL
      OR status = 'archived' AND archived_at IS NOT NULL)
);
CREATE INDEX idx_members_mobile ON members(mobile);
CREATE INDEX idx_members_status ON members(status);
CREATE INDEX idx_members_join   ON members(join_date);
CREATE INDEX idx_members_name   ON members(name COLLATE NOCASE);

-- --- 3. Plans -----------------------------------------------------------------
CREATE TABLE plans (
  id              INTEGER PRIMARY KEY,
  code            TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  name            TEXT    NOT NULL,
  duration_months INTEGER NOT NULL DEFAULT 0 CHECK (duration_months BETWEEN 0 AND 120),
  duration_days   INTEGER NOT NULL DEFAULT 0 CHECK (duration_days   BETWEEN 0 AND 3650),
  price_paise     INTEGER NOT NULL CHECK (price_paise >= 0),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  CHECK (duration_months > 0 OR duration_days > 0)
);

-- --- 4. Subscriptions (append-only history; see ADR-0004) ---------------------
CREATE TABLE subscriptions (
  id                  INTEGER PRIMARY KEY,
  member_id           INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  plan_id             INTEGER          REFERENCES plans(id)   ON DELETE RESTRICT,

  plan_code           TEXT    NOT NULL,
  plan_name           TEXT    NOT NULL,
  duration_months     INTEGER NOT NULL CHECK (duration_months BETWEEN 0 AND 120),
  duration_days       INTEGER NOT NULL CHECK (duration_days   BETWEEN 0 AND 3650),

  start_date          TEXT    NOT NULL,
  end_date            TEXT    NOT NULL,

  price_paise         INTEGER NOT NULL DEFAULT 0 CHECK (price_paise         >= 0),
  discount_paise      INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise      >= 0),
  admission_fee_paise INTEGER NOT NULL DEFAULT 0 CHECK (admission_fee_paise >= 0),
  total_paise         INTEGER GENERATED ALWAYS AS
                        (price_paise - discount_paise + admission_fee_paise) VIRTUAL,

  source              TEXT    NOT NULL CHECK (source IN ('new', 'renewal', 'import', 'manual')),
  previous_subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE RESTRICT,

  cancelled_at        TEXT,
  cancel_reason       TEXT,
  notes               TEXT,
  created_at          TEXT    NOT NULL,
  created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,

  CHECK (end_date >= start_date),
  CHECK (discount_paise <= price_paise),
  CHECK (duration_months > 0 OR duration_days > 0),
  CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (end_date   GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (cancelled_at IS NULL OR cancel_reason IS NOT NULL),
  CHECK (previous_subscription_id IS NULL OR previous_subscription_id <> id)
);
CREATE INDEX idx_sub_member     ON subscriptions(member_id, start_date);
CREATE INDEX idx_sub_member_end ON subscriptions(member_id, end_date);
CREATE INDEX idx_sub_end        ON subscriptions(end_date);
CREATE INDEX idx_sub_start      ON subscriptions(start_date);
CREATE INDEX idx_sub_plan       ON subscriptions(plan_id);
CREATE INDEX idx_sub_prev       ON subscriptions(previous_subscription_id);

CREATE UNIQUE INDEX uq_sub_admission_once
  ON subscriptions(member_id)
  WHERE admission_fee_paise > 0;

-- --- 5. Payments --------------------------------------------------------------
CREATE TABLE payments (
  id              INTEGER PRIMARY KEY,
  receipt_no      TEXT    NOT NULL COLLATE NOCASE UNIQUE,
  member_id       INTEGER NOT NULL REFERENCES members(id)      ON DELETE RESTRICT,
  subscription_id INTEGER          REFERENCES subscriptions(id) ON DELETE RESTRICT,
  amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
  method          TEXT    NOT NULL CHECK (method IN ('cash', 'upi', 'card', 'bank', 'other')),
  paid_on         TEXT    NOT NULL,
  client_ref      TEXT,
  reference       TEXT,
  notes           TEXT,
  voided_at       TEXT,
  void_reason     TEXT,
  created_at      TEXT    NOT NULL,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  CHECK (paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (voided_at IS NULL OR void_reason IS NOT NULL)
);
CREATE INDEX idx_pay_member  ON payments(member_id, paid_on);
CREATE INDEX idx_pay_sub     ON payments(subscription_id);
CREATE INDEX idx_pay_paid_on ON payments(paid_on);
CREATE INDEX idx_pay_created ON payments(created_at);
CREATE UNIQUE INDEX uq_pay_client_ref ON payments(client_ref) WHERE client_ref IS NOT NULL;

-- --- 6. Audit trail (append-only; see ADR-0008) -------------------------------
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  at          TEXT    NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_label TEXT    NOT NULL,
  action      TEXT    NOT NULL,
  entity      TEXT    NOT NULL,
  entity_id   TEXT,
  before_json TEXT,
  after_json  TEXT,
  ip          TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_audit_at     ON audit_log(at);

-- --- 7. Settings and counters -------------------------------------------------
CREATE TABLE settings (
  key        TEXT    PRIMARY KEY,
  value      TEXT    NOT NULL,
  updated_at TEXT    NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE sequences (
  name       TEXT    PRIMARY KEY,
  prefix     TEXT    NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  width      INTEGER NOT NULL DEFAULT 4 CHECK (width BETWEEN 2 AND 10)
);

-- --- 8. Integrity triggers — history can never be rewritten -------------------
CREATE TRIGGER trg_member_code_immutable
BEFORE UPDATE OF member_code ON members
FOR EACH ROW WHEN OLD.member_code <> NEW.member_code
BEGIN
  SELECT RAISE(ABORT, 'member_code is immutable');
END;

CREATE TRIGGER trg_member_join_immutable
BEFORE UPDATE OF join_date ON members
FOR EACH ROW WHEN OLD.join_date <> NEW.join_date
BEGIN
  SELECT RAISE(ABORT, 'join_date is immutable');
END;

CREATE TRIGGER trg_member_no_delete
BEFORE DELETE ON members
BEGIN
  SELECT RAISE(ABORT, 'members cannot be deleted; archive instead');
END;

CREATE TRIGGER trg_subscription_immutable
BEFORE UPDATE ON subscriptions
FOR EACH ROW WHEN
     OLD.member_id           <> NEW.member_id
  OR OLD.plan_code           <> NEW.plan_code
  OR OLD.plan_name           <> NEW.plan_name
  OR OLD.duration_months     <> NEW.duration_months
  OR OLD.duration_days       <> NEW.duration_days
  OR OLD.start_date          <> NEW.start_date
  OR OLD.end_date            <> NEW.end_date
  OR OLD.price_paise         <> NEW.price_paise
  OR OLD.discount_paise      <> NEW.discount_paise
  OR OLD.admission_fee_paise <> NEW.admission_fee_paise
  OR OLD.source              <> NEW.source
  OR OLD.previous_subscription_id IS NOT NEW.previous_subscription_id
BEGIN
  SELECT RAISE(ABORT, 'subscription financial/period fields are immutable');
END;

CREATE TRIGGER trg_subscription_no_delete
BEFORE DELETE ON subscriptions
BEGIN
  SELECT RAISE(ABORT, 'subscriptions cannot be deleted; cancel instead');
END;

CREATE TRIGGER trg_payment_immutable
BEFORE UPDATE ON payments
FOR EACH ROW WHEN
     OLD.member_id       <> NEW.member_id
  OR OLD.amount_paise    <> NEW.amount_paise
  OR OLD.method          <> NEW.method
  OR OLD.paid_on         <> NEW.paid_on
  OR OLD.receipt_no      <> NEW.receipt_no
  OR OLD.subscription_id IS NOT NEW.subscription_id
BEGIN
  SELECT RAISE(ABORT, 'payment financial fields are immutable; void instead');
END;

CREATE TRIGGER trg_payment_no_delete
BEFORE DELETE ON payments
BEGIN
  SELECT RAISE(ABORT, 'payments cannot be deleted; void instead');
END;

CREATE TRIGGER trg_audit_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER trg_audit_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- --- 9. Read views ------------------------------------------------------------
CREATE VIEW v_subscription_money AS
SELECT
  s.id                                                        AS subscription_id,
  s.member_id,
  s.start_date,
  s.end_date,
  s.total_paise,
  COALESCE(p.paid_paise, 0)                                   AS paid_paise,
  s.total_paise - COALESCE(p.paid_paise, 0)                   AS balance_paise,
  CASE
    WHEN s.cancelled_at IS NOT NULL                              THEN 'cancelled'
    WHEN COALESCE(p.paid_paise, 0) >= s.total_paise              THEN 'paid'
    WHEN COALESCE(p.paid_paise, 0) = 0                           THEN 'unpaid'
    ELSE 'partial'
  END                                                         AS settlement
FROM subscriptions s
LEFT JOIN (
  SELECT subscription_id, SUM(amount_paise) AS paid_paise
  FROM payments
  WHERE voided_at IS NULL AND subscription_id IS NOT NULL
  GROUP BY subscription_id
) p ON p.subscription_id = s.id;

CREATE VIEW v_member_current AS
SELECT
  m.id AS member_id,
  m.member_code,
  m.name,
  m.mobile,
  m.status AS member_status,
  s.id          AS subscription_id,
  s.start_date,
  s.end_date,
  s.plan_code,
  s.plan_name,
  s.total_paise,
  s.cancelled_at
FROM members m
LEFT JOIN subscriptions s ON s.id = (
  SELECT s2.id FROM subscriptions s2
  WHERE s2.member_id = m.id AND s2.cancelled_at IS NULL
  ORDER BY s2.end_date DESC, s2.id DESC
  LIMIT 1
);
