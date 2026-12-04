-- Student cabinet login, unread notifications, and a way to close an absence
-- without a makeup. Safe to run on an empty database and on one that already
-- applied 001–014.

ALTER TABLE students_info
  ADD COLUMN IF NOT EXISTS user_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'students_info_user_id_fkey'
  ) THEN
    ALTER TABLE students_info
      ADD CONSTRAINT students_info_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_students_info_user
  ON students_info (user_id)
  WHERE user_id IS NOT NULL;

ALTER TABLE lesson_attendance
  ADD COLUMN IF NOT EXISTS makeup_waived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_notifications_unread
  ON notifications (user_id, created_at DESC)
  WHERE is_read = FALSE;

-- 001 creates a table UNIQUE, and 006 creates the same unique index.
-- ON CONFLICT cannot choose between two identical rules, so keep the index.
ALTER TABLE balance_transactions
  DROP CONSTRAINT IF EXISTS balance_transactions_student_id_schedule_id_kind_key;

CREATE UNIQUE INDEX IF NOT EXISTS ux_balance_transaction_idempotency
  ON balance_transactions (student_id, schedule_id, kind);

CREATE UNIQUE INDEX IF NOT EXISTS ux_balance_transaction_makeup_idempotency
  ON balance_transactions (student_id, makeup_id, kind)
  WHERE makeup_id IS NOT NULL;

-- Attach an existing student login when the email matches exactly one card
-- and exactly one student account.
UPDATE students_info st
SET user_id = u.id
FROM "user" u
WHERE st.user_id IS NULL
  AND u.role = 'student'
  AND st.email IS NOT NULL
  AND u.email IS NOT NULL
  AND LOWER(st.email) = LOWER(u.email)
  AND (
    SELECT COUNT(*) FROM students_info other
    WHERE other.email IS NOT NULL AND LOWER(other.email) = LOWER(st.email)
  ) = 1
  AND (
    SELECT COUNT(*) FROM "user" account
    WHERE account.role = 'student' AND account.email IS NOT NULL AND LOWER(account.email) = LOWER(u.email)
  ) = 1
  AND NOT EXISTS (
    SELECT 1 FROM students_info linked WHERE linked.user_id = u.id
  );
