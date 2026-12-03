-- Provenance and lifecycle fields for injection-proof memory.
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS area TEXT NOT NULL DEFAULT 'about';
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'stated';
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS source_quote TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS source_message_id UUID;
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE agent_memory ADD COLUMN IF NOT EXISTS verified_owner BOOLEAN NOT NULL DEFAULT false;

-- Self-healing learned skills: per-bot procedures with owner-edit lock and LRU tracking.
ALTER TABLE skills ADD COLUMN IF NOT EXISTS bot_id UUID REFERENCES bots(id) ON DELETE CASCADE;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS learned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS owner_edited BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

-- Quiet hours, timezone, and spending limits per account.
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_start SMALLINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_end SMALLINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_limit_usd DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS task_checkin_usd DOUBLE PRECISION;

-- Smarter routines: code-first change pre-checks, quiet hours, and matter keys.
ALTER TABLE routines ADD COLUMN IF NOT EXISTS check_url TEXT NOT NULL DEFAULT '';
ALTER TABLE routines ADD COLUMN IF NOT EXISTS last_etag TEXT NOT NULL DEFAULT '';
ALTER TABLE routines ADD COLUMN IF NOT EXISTS last_body_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE routines ADD COLUMN IF NOT EXISTS matter_key TEXT NOT NULL DEFAULT '';
ALTER TABLE routines ADD COLUMN IF NOT EXISTS respect_quiet_hours BOOLEAN NOT NULL DEFAULT false;

-- Per-run token and dollar spend ledger for monthly caps, forecasts, and CSV export.
CREATE TABLE IF NOT EXISTS usage_ledger (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id        UUID REFERENCES bots(id) ON DELETE SET NULL,
  routine_id    UUID REFERENCES routines(id) ON DELETE SET NULL,
  run_id        UUID,
  model         TEXT NOT NULL DEFAULT '',
  input_tokens  INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  cost_usd      DOUBLE PRECISION NOT NULL DEFAULT 0,
  source        TEXT NOT NULL DEFAULT 'chat',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_ledger_user_time ON usage_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS usage_ledger_routine_time ON usage_ledger(routine_id, created_at DESC) WHERE routine_id IS NOT NULL;
