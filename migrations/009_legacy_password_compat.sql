-- Legacy installations may still keep psw_hash as a NOT NULL column.
-- The CRM reads password_hash, so allow new users to rely on that canonical field.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'user'
      AND column_name = 'psw_hash'
  ) THEN
    ALTER TABLE "user" ALTER COLUMN psw_hash DROP NOT NULL;
  END IF;
END $$;
