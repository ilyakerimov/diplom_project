CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (sender_id <> recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_pair
  ON chat_messages (sender_id, recipient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_recipient_unread
  ON chat_messages (recipient_id, is_read, created_at DESC);
