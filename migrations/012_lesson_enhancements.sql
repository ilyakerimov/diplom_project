ALTER TABLE lesson_attendance
  ADD COLUMN IF NOT EXISTS rating SMALLINT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lesson_attendance_rating_check'
  ) THEN
    ALTER TABLE lesson_attendance
      ADD CONSTRAINT lesson_attendance_rating_check
      CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));
  END IF;
END $$;

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS current_topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL;

ALTER TABLE makeups
  ALTER COLUMN starts_at DROP NOT NULL,
  ALTER COLUMN ends_at DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_makeups_source_student
  ON makeups (source_schedule_id, student_id)
  WHERE source_schedule_id IS NOT NULL;
