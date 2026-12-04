CREATE TABLE IF NOT EXISTS schedule_history (
  id BIGSERIAL PRIMARY KEY, schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  action VARCHAR(30) NOT NULL, before_data JSONB, after_data JSONB,
  changed_by INTEGER REFERENCES "user"(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_schedule_history_schedule ON schedule_history(schedule_id, created_at DESC);
CREATE TABLE IF NOT EXISTS makeup_history (
  id BIGSERIAL PRIMARY KEY, makeup_id INTEGER NOT NULL REFERENCES makeups(id) ON DELETE CASCADE,
  action VARCHAR(30) NOT NULL, before_data JSONB, after_data JSONB,
  changed_by INTEGER REFERENCES "user"(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_makeup_history_makeup ON makeup_history(makeup_id, created_at DESC);
