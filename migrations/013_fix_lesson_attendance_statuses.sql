-- The lesson screen supports both late and excused attendance. Older schema
-- migrations created a narrower check constraint, which turned a valid save
-- into a database error and was returned to the client as HTTP 500.
ALTER TABLE lesson_attendance
  DROP CONSTRAINT IF EXISTS lesson_attendance_status_check;

ALTER TABLE lesson_attendance
  ADD CONSTRAINT lesson_attendance_status_check
  CHECK (status IN ('present', 'absent', 'excused', 'late', 'unmarked'));
