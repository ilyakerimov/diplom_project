ALTER TABLE groups_students
  ADD COLUMN IF NOT EXISTS price_per_lesson NUMERIC(12,2);

-- Some legacy databases pointed group membership to user instead of the
-- student directory. The CRM uses students_info as the source for students.
ALTER TABLE groups_students
  DROP CONSTRAINT IF EXISTS groups_students_student_id_fkey;

ALTER TABLE groups_students
  ADD CONSTRAINT groups_students_student_id_fkey
  FOREIGN KEY (student_id) REFERENCES students_info(id) ON DELETE CASCADE;
