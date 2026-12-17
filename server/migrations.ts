/**
 * Database schema, as numbered migrations. Each runs once, in order, inside a transaction.
 * Never edit a migration that has shipped: add a new one instead.
 */
export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: 'initial schema',
    sql: /* sql */ `
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================ settings
CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================ people
CREATE SEQUENCE member_no_seq START 1;

CREATE TABLE families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_no text UNIQUE,
  title text,
  first_name text NOT NULL DEFAULT '',
  last_name text NOT NULL DEFAULT '',
  preferred_name text,
  gender text CHECK (gender IN ('male', 'female')),
  birth_day smallint CHECK (birth_day BETWEEN 1 AND 31),
  birth_month smallint CHECK (birth_month BETWEEN 1 AND 12),
  birth_year smallint CHECK (birth_year BETWEEN 1900 AND 2100),
  marital_status text CHECK (marital_status IN ('single', 'married', 'widowed', 'divorced', 'separated')),
  phone text,
  phone2 text,
  email text,
  address text,
  digital_address text,
  occupation text,
  status text NOT NULL DEFAULT 'member'
    CHECK (status IN ('contact', 'visitor', 'potential', 'new', 'member', 'inactive', 'moved', 'deceased')),
  joined_on date,
  first_visit_on date,
  baptized_on date,
  how_joined text,
  invited_by uuid REFERENCES people(id) ON DELETE SET NULL,
  family_id uuid REFERENCES families(id) ON DELETE SET NULL,
  family_role text,
  emergency_name text,
  emergency_phone text,
  notes text,
  labels text[] NOT NULL DEFAULT '{}',
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  source text NOT NULL DEFAULT 'manual',
  external_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  archived_at timestamptz
);
CREATE INDEX people_name_idx ON people (lower(first_name || ' ' || last_name));
CREATE INDEX people_phone_idx ON people (phone);
CREATE INDEX people_status_idx ON people (status) WHERE archived_at IS NULL;
CREATE INDEX people_updated_idx ON people (updated_at);
CREATE INDEX people_external_idx ON people USING gin (external_ids);

-- Other spellings of a person's name found in old records ("Ps. Kofi Mensah", "Kofi")
CREATE TABLE person_aliases (
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  alias text NOT NULL,
  PRIMARY KEY (person_id, alias)
);
CREATE UNIQUE INDEX person_alias_lower_idx ON person_aliases (lower(alias), person_id);

-- Notes, calls, visits and follow-ups on a person's timeline
CREATE TABLE interactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'note'
    CHECK (kind IN ('note', 'visit', 'call', 'follow_up', 'prayer', 'counselling', 'message')),
  summary text NOT NULL,
  details text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  due_on date,
  done_at timestamptz,
  assigned_to uuid,
  source text NOT NULL DEFAULT 'manual',
  external_id text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interactions_person_idx ON interactions (person_id, occurred_at DESC);
CREATE INDEX interactions_due_idx ON interactions (due_on) WHERE done_at IS NULL AND due_on IS NOT NULL;
CREATE UNIQUE INDEX interactions_external_idx ON interactions (source, external_id) WHERE external_id IS NOT NULL;

-- ============================================================ groups
CREATE TABLE departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'department' CHECK (kind IN ('department', 'ministry', 'team', 'committee')),
  description text,
  parent_id uuid REFERENCES departments(id) ON DELETE SET NULL,
  color text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX departments_name_idx ON departments (lower(name));

CREATE TABLE department_members (
  department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'assistant', 'member')),
  title text,
  since date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, person_id)
);
CREATE INDEX department_members_person_idx ON department_members (person_id);

CREATE TABLE positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX positions_name_idx ON positions (lower(name));

CREATE TABLE person_positions (
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  position_id uuid NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  since date,
  until date,
  PRIMARY KEY (person_id, position_id)
);

CREATE TABLE cells (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  leader_id uuid REFERENCES people(id) ON DELETE SET NULL,
  assistant_id uuid REFERENCES people(id) ON DELETE SET NULL,
  meeting_day smallint CHECK (meeting_day BETWEEN 0 AND 6),
  meeting_time text,
  location text,
  digital_address text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cells_name_idx ON cells (lower(name));

CREATE TABLE cell_members (
  cell_id uuid NOT NULL REFERENCES cells(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  joined_on date,
  PRIMARY KEY (cell_id, person_id)
);
CREATE UNIQUE INDEX cell_members_one_cell ON cell_members (person_id);

CREATE TABLE cell_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cell_id uuid NOT NULL REFERENCES cells(id) ON DELETE CASCADE,
  met_on date NOT NULL,
  topic text,
  visitors int NOT NULL DEFAULT 0,
  offering numeric(14, 2),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cell_attendance (
  meeting_id uuid NOT NULL REFERENCES cell_meetings(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, person_id)
);

-- ============================================================ services & events
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'sunday_service'
    CHECK (kind IN ('sunday_service', 'midweek_service', 'special_service', 'event', 'outreach', 'meeting')),
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  location text,
  description text,
  message_title text,
  preacher_id uuid REFERENCES people(id) ON DELETE SET NULL,
  preacher_name text,
  special_activities text,
  special_visitor text,
  notes text,
  public boolean NOT NULL DEFAULT false,
  slug text UNIQUE,
  registration_open boolean NOT NULL DEFAULT false,
  registration_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  capacity int,
  image_url text,
  legacy_key text UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_starts_idx ON events (starts_at DESC);

-- Headcount per service: adults, children and first timers
CREATE TABLE attendance_counts (
  event_id uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  men int NOT NULL DEFAULT 0 CHECK (men >= 0),
  women int NOT NULL DEFAULT 0 CHECK (women >= 0),
  children int NOT NULL DEFAULT 0 CHECK (children >= 0),
  first_timers int NOT NULL DEFAULT 0 CHECK (first_timers >= 0),
  breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Individual check-ins and registrations
CREATE TABLE event_attendees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  name text NOT NULL,
  phone text,
  email text,
  registered boolean NOT NULL DEFAULT false,
  present boolean NOT NULL DEFAULT false,
  first_time boolean NOT NULL DEFAULT false,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_attendees_event_idx ON event_attendees (event_id);
CREATE INDEX event_attendees_person_idx ON event_attendees (person_id);
CREATE UNIQUE INDEX event_attendees_unique_person ON event_attendees (event_id, person_id) WHERE person_id IS NOT NULL;

-- Duties on the rota (Opening prayer, Ushering – pulpit, Praise & worship – keyboard…)
CREATE TABLE duty_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  group_name text,
  department_id uuid REFERENCES departments(id) ON DELETE SET NULL,
  service_kinds text[] NOT NULL DEFAULT '{sunday_service}',
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX duty_roles_name_idx ON duty_roles (lower(coalesce(group_name, '')), lower(name));

-- Who did what at a service
CREATE TABLE event_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  duty_role_id uuid REFERENCES duty_roles(id) ON DELETE SET NULL,
  role text NOT NULL,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  name text,
  sort int NOT NULL DEFAULT 0
);
CREATE INDEX event_roles_event_idx ON event_roles (event_id);
CREATE INDEX event_roles_person_idx ON event_roles (person_id);

CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  publish_from date NOT NULL DEFAULT current_date,
  publish_until date,
  pinned boolean NOT NULL DEFAULT false,
  public boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================ finance
-- Where money is: a person holding cash, a bank, mobile money, an investment.
-- 'memo' accounts hold records that never touched the cash book (e.g. gifts recorded before it existed).
CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cash', 'bank', 'mobile_money', 'investment', 'memo')),
  holder_id uuid REFERENCES people(id) ON DELETE SET NULL,
  details text,
  opening_balance numeric(14, 2) NOT NULL DEFAULT 0,
  opening_date date,
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  legacy_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounts_name_idx ON accounts (lower(name));

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('income', 'expense')),
  group_name text,
  is_giving boolean NOT NULL DEFAULT false,
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX categories_name_idx ON categories (direction, lower(name));

CREATE TABLE funds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX funds_name_idx ON funds (lower(name));

-- Money borrowed by the church (or lent by it), paid back through transactions
CREATE TABLE loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction text NOT NULL DEFAULT 'borrowed' CHECK (direction IN ('borrowed', 'lent')),
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  party_name text,
  principal numeric(14, 2) NOT NULL CHECK (principal > 0),
  taken_on date NOT NULL,
  purpose text,
  notes text,
  closed_on date,
  legacy_key text UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE txn_no_seq START 1;
CREATE TABLE transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_no bigint NOT NULL UNIQUE DEFAULT nextval('txn_no_seq'),
  occurred_on date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'GHS',
  fx_rate numeric(14, 6) NOT NULL DEFAULT 1 CHECK (fx_rate > 0),
  category_id uuid REFERENCES categories(id),
  fund_id uuid REFERENCES funds(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  to_account_id uuid REFERENCES accounts(id),
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  party_name text,
  description text NOT NULL DEFAULT '',
  reference text,
  method text CHECK (method IN ('cash', 'mobile_money', 'bank', 'cheque', 'card', 'other')),
  event_id uuid REFERENCES events(id) ON DELETE SET NULL,
  loan_id uuid REFERENCES loans(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('pending', 'posted', 'void')),
  approved_by uuid,
  approved_at timestamptz,
  void_reason text,
  voided_by uuid,
  voided_at timestamptz,
  needs_review boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual',
  legacy_key text UNIQUE,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK (kind = 'transfer' OR category_id IS NOT NULL OR needs_review)
);
CREATE INDEX transactions_date_idx ON transactions (occurred_on DESC, txn_no DESC);
CREATE INDEX transactions_person_idx ON transactions (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX transactions_account_idx ON transactions (account_id);
CREATE INDEX transactions_to_account_idx ON transactions (to_account_id) WHERE to_account_id IS NOT NULL;
CREATE INDEX transactions_category_idx ON transactions (category_id);

CREATE TABLE in_kind_gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  given_on date NOT NULL,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  giver_name text,
  item text NOT NULL,
  quantity numeric(12, 2),
  estimated_value numeric(14, 2),
  purpose text,
  notes text,
  legacy_key text UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  model text,
  serial_no text,
  acquired_on date,
  cost numeric(14, 2),
  condition text CHECK (condition IN ('new', 'good', 'fair', 'poor', 'broken')),
  location text,
  custodian_id uuid REFERENCES people(id) ON DELETE SET NULL,
  notes text,
  disposed_on date,
  legacy_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE budgets (
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  year int NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (category_id, year)
);

-- ============================================================ security
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  permissions text[] NOT NULL DEFAULT '{}',
  scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'own_groups')),
  builtin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX roles_name_idx ON roles (lower(name));

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  display_name text NOT NULL,
  email text,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  password_hash text NOT NULL,
  totp_secret text,
  totp_enabled boolean NOT NULL DEFAULT false,
  recovery_codes text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_idx ON users (lower(username));

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

-- Only a hash of each session token is stored: a database leak can't be used to sign in.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_pending boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip text,
  user_agent text
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE login_attempts (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  username text,
  ip text,
  success boolean NOT NULL
);
CREATE INDEX login_attempts_ip_idx ON login_attempts (ip, at DESC);
CREATE INDEX people_name_trgm_idx ON people USING gin (lower(first_name || ' ' || last_name) gin_trgm_ops);
CREATE INDEX login_attempts_user_idx ON login_attempts (lower(username), at DESC);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  user_name text,
  via text NOT NULL DEFAULT 'app',
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  summary text,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text
);
CREATE INDEX audit_entity_idx ON audit_log (entity, entity_id, id DESC);
CREATE INDEX audit_user_idx ON audit_log (user_id, id DESC);
CREATE INDEX audit_at_idx ON audit_log (at DESC);

-- Keys for other apps (Gather…). Only a hash is stored; the key is shown once.
CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT '{}',
  rate_per_minute int NOT NULL DEFAULT 120,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE TABLE api_usage (
  key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, minute)
);

-- Simple per-minute counters for public forms (visitor card, event sign-up)
CREATE TABLE rate_limits (
  bucket text NOT NULL,
  minute timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, minute)
);

-- Which record each line of the old spreadsheets became, so importing again never duplicates
CREATE TABLE legacy_keys (
  key text PRIMARY KEY,
  entity text NOT NULL,
  id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The activity log and the money book can't be quietly rewritten: no deleting money, no editing history.
CREATE FUNCTION mms_forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be %d', TG_TABLE_NAME, lower(TG_OP);
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION mms_forbid_change();
CREATE TRIGGER transactions_no_delete BEFORE DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION mms_forbid_change();
`,
  },
];
