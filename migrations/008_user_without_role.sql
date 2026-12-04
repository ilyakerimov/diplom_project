-- A public registration creates an ordinary account without a privileged role.
-- Keep admin and teacher accounts unchanged while allowing that account type.
ALTER TABLE "user"
  ALTER COLUMN role DROP NOT NULL,
  ALTER COLUMN role DROP DEFAULT;

ALTER TABLE "user"
  DROP CONSTRAINT IF EXISTS user_role_check;

ALTER TABLE "user"
  ADD CONSTRAINT user_role_check
  CHECK (role IS NULL OR role IN ('admin', 'teacher', 'student'));
