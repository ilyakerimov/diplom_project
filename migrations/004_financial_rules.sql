CREATE TABLE IF NOT EXISTS group_financial_rules (
  group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
  present_amount NUMERIC(12,2), absent_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  excused_amount NUMERIC(12,2) NOT NULL DEFAULT 0, cancelled_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  makeup_amount NUMERIC(12,2) NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
