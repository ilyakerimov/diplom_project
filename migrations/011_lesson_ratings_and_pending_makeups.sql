-- Ratings entered by the teacher for every student on a lesson.
ALTER TABLE lesson_attendance
  ADD COLUMN IF NOT EXISTS rating SMALLINT;

-- Older installations called the same field `grade`. Preserve those values
-- when the new lesson card starts using `rating`.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lesson_attendance'
      AND column_name = 'grade'
  ) THEN
    UPDATE lesson_attendance
    SET rating = grade
    WHERE rating IS NULL AND grade IS NOT NULL;
  END IF;
END $$;

ALTER TABLE lesson_attendance
  DROP CONSTRAINT IF EXISTS lesson_attendance_rating_check;

ALTER TABLE lesson_attendance
  ADD CONSTRAINT lesson_attendance_rating_check
  CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));

-- Compatibility databases may have narrowed this constraint to the legacy set.
-- Keep all statuses used by the CRM, including excused absences.
ALTER TABLE lesson_attendance
  DROP CONSTRAINT IF EXISTS lesson_attendance_status_check;

ALTER TABLE lesson_attendance
  ADD CONSTRAINT lesson_attendance_status_check
  CHECK (status IN ('present', 'absent', 'excused', 'late', 'unmarked'));

-- A missed student is kept in makeups immediately after a lesson is completed.
-- The teacher assigns the date later, so pending records do not have a time yet.
ALTER TABLE makeups
  ALTER COLUMN starts_at DROP NOT NULL,
  ALTER COLUMN ends_at DROP NOT NULL;

-- A pending makeup has no assigned date yet, so the legacy interval check
-- must be removed together with the old NOT NULL constraints.
ALTER TABLE makeups DROP CONSTRAINT IF EXISTS makeups_check;

-- Existing databases can contain duplicate pending records created before
-- the source/student idempotency rule existed. Keep the newest record.
WITH duplicate_makeups AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY source_schedule_id, student_id
           ORDER BY created_at DESC NULLS LAST, id DESC
         ) AS row_number
  FROM makeups
  WHERE source_schedule_id IS NOT NULL
)
DELETE FROM makeups m
USING duplicate_makeups d
WHERE m.id = d.id AND d.row_number > 1;

CREATE UNIQUE INDEX IF NOT EXISTS ux_makeups_source_student
  ON makeups (source_schedule_id, student_id)
  WHERE source_schedule_id IS NOT NULL;
