ALTER TABLE topics ADD COLUMN IF NOT EXISTS parent_report TEXT;

CREATE TABLE IF NOT EXISTS topic_files (
  id SERIAL PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  file_url TEXT NOT NULL,
  mime_type VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_topic_files_topic ON topic_files(topic_id);
