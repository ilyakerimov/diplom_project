
-- Compatibility layer for the pre-existing school_db schema.
-- Preserves legacy columns and data while adding fields required by the CRM.

-- =====================================================
-- 1. USER
-- =====================================================

ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS login VARCHAR(120),
  ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255),
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE "user"
  DROP CONSTRAINT IF EXISTS user_role_check;

UPDATE "user"
SET role = LOWER(role)
WHERE role IS NOT NULL;

ALTER TABLE "user"
  ALTER COLUMN role SET DEFAULT 'teacher';

ALTER TABLE "user"
  ADD CONSTRAINT user_role_check
  CHECK (role IN ('admin', 'teacher', 'student'));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'user'
      AND column_name = 'psw_hash'
  ) THEN
    EXECUTE '
      UPDATE "user"
      SET password_hash = psw_hash
      WHERE password_hash IS NULL
    ';
  END IF;
END $$;

UPDATE "user"
SET login = COALESCE(NULLIF(email, ''), 'user-' || id::text)
WHERE login IS NULL OR login = '';

WITH duplicate_logins AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY login
      ORDER BY id
    ) AS duplicate_number
  FROM "user"
  WHERE login IS NOT NULL
)
UPDATE "user" u
SET login = u.login || '-' || u.id::text
FROM duplicate_logins d
WHERE u.id = d.id
  AND d.duplicate_number > 1;

ALTER TABLE "user"
  ALTER COLUMN login SET NOT NULL;

ALTER TABLE "user"
  ALTER COLUMN password_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_user_login
  ON "user" (login);


-- =====================================================
-- 2. COURSES
-- =====================================================

ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;


-- =====================================================
-- 3. TOPICS
-- =====================================================

ALTER TABLE topics
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS order_index INTEGER NOT NULL DEFAULT 0;


-- =====================================================
-- 4. GROUPS
-- =====================================================

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS code VARCHAR(80),
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS price_per_lesson NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE groups
SET code = 'GROUP-' || id::text
WHERE code IS NULL OR code = '';

CREATE UNIQUE INDEX IF NOT EXISTS ux_groups_code
  ON groups (code);


-- =====================================================
-- 5. STUDENTS
-- =====================================================

ALTER TABLE students_info
  ADD COLUMN IF NOT EXISTS first_name VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_name VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(60),
  ADD COLUMN IF NOT EXISTS balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;


-- =====================================================
-- 6. GROUP RELATIONS
-- =====================================================

ALTER TABLE groups_students
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE groups_teachers
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS ux_groups_students_pair
  ON groups_students (group_id, student_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_groups_teachers_pair
  ON groups_teachers (group_id, teacher_id);


-- =====================================================
-- 7. LEGACY FIELD COMPATIBILITY
-- =====================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lesson_attendance'
      AND column_name = 'lesson_id'
  ) THEN
    EXECUTE '
      ALTER TABLE lesson_attendance
      ALTER COLUMN lesson_id DROP NOT NULL
    ';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'balance_transactions'
      AND column_name = 'user_id'
  ) THEN
    EXECUTE '
      ALTER TABLE balance_transactions
      ALTER COLUMN user_id DROP NOT NULL
    ';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'balance_transactions'
      AND column_name = 'type'
  ) THEN
    EXECUTE '
      ALTER TABLE balance_transactions
      ALTER COLUMN type DROP NOT NULL
    ';
  END IF;
END $$;


-- =====================================================
-- 8. SCHEDULES
-- =====================================================

ALTER TABLE schedules
  ADD COLUMN IF NOT EXISTS teacher_id INTEGER,
  ADD COLUMN IF NOT EXISTS topic_id INTEGER,
  ADD COLUMN IF NOT EXISTS completed_topic_id INTEGER,
  ADD COLUMN IF NOT EXISTS actual_started_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS actual_ended_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS lesson_type VARCHAR(20) NOT NULL DEFAULT 'group',
  ADD COLUMN IF NOT EXISTS online_url TEXT,
  ADD COLUMN IF NOT EXISTS teacher_note TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS day_of_week INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'schedules_day_of_week_check'
  ) THEN
    ALTER TABLE schedules
      ADD CONSTRAINT schedules_day_of_week_check
      CHECK (day_of_week BETWEEN 0 AND 6);
  END IF;
END $$;

ALTER TABLE schedules
  ALTER COLUMN status SET DEFAULT 'planned';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'groups_teachers'
      AND column_name = 'is_primary'
  ) THEN
    EXECUTE '
      UPDATE schedules s
      SET teacher_id = gt.teacher_id
      FROM groups_teachers gt
      WHERE s.teacher_id IS NULL
        AND gt.group_id = s.group_id
        AND gt.is_active = TRUE
        AND gt.is_primary = TRUE
    ';
  ELSE
    EXECUTE '
      UPDATE schedules s
      SET teacher_id = gt.teacher_id
      FROM groups_teachers gt
      WHERE s.teacher_id IS NULL
        AND gt.group_id = s.group_id
        AND gt.is_active = TRUE
    ';
  END IF;
END $$;


-- =====================================================
-- 9. MIGRATE LEGACY LESSONS TO SCHEDULES
-- =====================================================

DO $$
DECLARE
  completed_at_type TEXT;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'schedule_id'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'teacher_id'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'topic_id'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'status'
  ) THEN

    SELECT data_type
    INTO completed_at_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'completed_at';

    IF completed_at_type IN (
      'timestamp without time zone',
      'timestamp with time zone'
    ) THEN

      EXECUTE '
        UPDATE schedules s
        SET
          teacher_id = COALESCE(s.teacher_id, l.teacher_id),
          topic_id = COALESCE(s.topic_id, l.topic_id),
          status = CASE UPPER(l.status)
            WHEN ''COMPLETED'' THEN ''completed''
            WHEN ''CANCELLED'' THEN ''cancelled''
            WHEN ''IN_PROGRESS'' THEN ''in_progress''
            WHEN ''PLANNED'' THEN ''planned''
            WHEN ''ACTIVE'' THEN ''planned''
            ELSE s.status
          END,
          actual_ended_at = COALESCE(s.actual_ended_at, l.completed_at)
        FROM lessons l
        WHERE l.schedule_id = s.id
      ';

    ELSE

      EXECUTE '
        UPDATE schedules s
        SET
          teacher_id = COALESCE(s.teacher_id, l.teacher_id),
          topic_id = COALESCE(s.topic_id, l.topic_id),
          status = CASE UPPER(l.status)
            WHEN ''COMPLETED'' THEN ''completed''
            WHEN ''CANCELLED'' THEN ''cancelled''
            WHEN ''IN_PROGRESS'' THEN ''in_progress''
            WHEN ''PLANNED'' THEN ''planned''
            WHEN ''ACTIVE'' THEN ''planned''
            ELSE s.status
          END
        FROM lessons l
        WHERE l.schedule_id = s.id
      ';

    END IF;
  END IF;
END $$;


-- =====================================================
-- 10. NORMALIZE SCHEDULE STATUSES
-- =====================================================

UPDATE schedules
SET status = CASE UPPER(status)
  WHEN 'ACTIVE' THEN 'planned'
  WHEN 'PLANNED' THEN 'planned'
  WHEN 'IN_PROGRESS' THEN 'in_progress'
  WHEN 'COMPLETED' THEN 'completed'
  WHEN 'CANCELLED' THEN 'cancelled'
  ELSE LOWER(status)
END
WHERE status IS NOT NULL;


-- =====================================================
-- 11. LESSON ATTENDANCE
-- =====================================================

ALTER TABLE lesson_attendance
  DROP CONSTRAINT IF EXISTS lesson_attendance_status_check;

UPDATE lesson_attendance
SET status = CASE UPPER(status)
  WHEN 'PRESENT' THEN 'present'
  WHEN 'ABSENT' THEN 'absent'
  WHEN 'LATE' THEN 'late'
  WHEN 'PENDING' THEN 'unmarked'
  WHEN 'NOT_MARKED' THEN 'unmarked'
  WHEN 'NOT MARKED' THEN 'unmarked'
  ELSE LOWER(status)
END
WHERE status IS NOT NULL;

ALTER TABLE lesson_attendance
  ADD CONSTRAINT lesson_attendance_status_check
  CHECK (status IN ('present', 'absent', 'late', 'unmarked'));

ALTER TABLE lesson_attendance
  ADD COLUMN IF NOT EXISTS schedule_id INTEGER;


-- =====================================================
-- 12. COPY ABSENCE REASONS TO COMMENTS
-- =====================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lesson_attendance'
      AND column_name = 'absence_reason'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lesson_attendance'
      AND column_name = 'comment'
  ) THEN

    EXECUTE '
      UPDATE lesson_attendance
      SET comment = COALESCE(comment, absence_reason)
      WHERE absence_reason IS NOT NULL
    ';
  END IF;
END $$;


-- =====================================================
-- 13. MIGRATE ATTENDANCE TO SCHEDULES
-- =====================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lessons'
      AND column_name = 'schedule_id'
  )
  AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'lesson_attendance'
      AND column_name = 'lesson_id'
  ) THEN

    EXECUTE '
      UPDATE lesson_attendance la
      SET schedule_id = l.schedule_id
      FROM lessons l
      WHERE l.id = la.lesson_id
        AND l.schedule_id IS NOT NULL
        AND la.schedule_id IS NULL
    ';
  END IF;
END $$;


-- =====================================================
-- 14. MERGE DUPLICATE ATTENDANCE RECORDS
-- =====================================================

WITH ranked_attendance AS (
  SELECT
    id,
    schedule_id,
    student_id,
    FIRST_VALUE(id) OVER (
      PARTITION BY schedule_id, student_id
      ORDER BY id
    ) AS keep_id,
    ROW_NUMBER() OVER (
      PARTITION BY schedule_id, student_id
      ORDER BY id
    ) AS row_number
  FROM lesson_attendance
  WHERE schedule_id IS NOT NULL
),
merged_data AS (
  SELECT
    r.keep_id,

    (
      SELECT la.status
      FROM lesson_attendance la
      WHERE la.schedule_id = r.schedule_id
        AND la.student_id = r.student_id
      ORDER BY
        CASE la.status
          WHEN 'present' THEN 1
          WHEN 'absent' THEN 2
          WHEN 'late' THEN 3
          WHEN 'unmarked' THEN 4
          ELSE 5
        END,
        la.updated_at DESC,
        la.id DESC
      LIMIT 1
    ) AS merged_status,

    (
      SELECT la.comment
      FROM lesson_attendance la
      WHERE la.schedule_id = r.schedule_id
        AND la.student_id = r.student_id
        AND la.comment IS NOT NULL
        AND la.comment <> ''
      ORDER BY la.updated_at DESC, la.id DESC
      LIMIT 1
    ) AS merged_comment,

    (
      SELECT MAX(la.updated_at)
      FROM lesson_attendance la
      WHERE la.schedule_id = r.schedule_id
        AND la.student_id = r.student_id
    ) AS merged_updated_at

  FROM ranked_attendance r
  WHERE r.row_number = 1
)
UPDATE lesson_attendance keeper
SET
  status = COALESCE(m.merged_status, keeper.status),
  comment = COALESCE(m.merged_comment, keeper.comment),
  updated_at = COALESCE(m.merged_updated_at, keeper.updated_at)
FROM merged_data m
WHERE keeper.id = m.keep_id;


WITH ranked_attendance AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY schedule_id, student_id
      ORDER BY id
    ) AS row_number
  FROM lesson_attendance
  WHERE schedule_id IS NOT NULL
)
DELETE FROM lesson_attendance la
USING ranked_attendance r
WHERE la.id = r.id
  AND r.row_number > 1;


CREATE UNIQUE INDEX IF NOT EXISTS ux_lesson_attendance_schedule_student
  ON lesson_attendance (schedule_id, student_id);


-- =====================================================
-- 15. BALANCE TRANSACTIONS
-- =====================================================

ALTER TABLE balance_transactions
  ADD COLUMN IF NOT EXISTS student_id INTEGER,
  ADD COLUMN IF NOT EXISTS schedule_id INTEGER,
  ADD COLUMN IF NOT EXISTS makeup_id INTEGER,
  ADD COLUMN IF NOT EXISTS kind VARCHAR(40),
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'balance_transactions'
      AND column_name = 'type'
  ) THEN

    EXECUTE '
      UPDATE balance_transactions
      SET
        kind = COALESCE(kind, type, ''legacy''),
        description = COALESCE(description, type, ''Legacy transaction'')
      WHERE kind IS NULL OR description IS NULL
    ';

  ELSE

    UPDATE balance_transactions
    SET kind = COALESCE(kind, 'legacy')
    WHERE kind IS NULL;

    UPDATE balance_transactions
    SET description = COALESCE(description, 'Legacy transaction')
    WHERE description IS NULL;

  END IF;
END $$;

ALTER TABLE balance_transactions
  ALTER COLUMN kind SET NOT NULL;

ALTER TABLE balance_transactions
  ALTER COLUMN description SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_balance_transaction_idempotency
  ON balance_transactions (student_id, schedule_id, kind);

CREATE UNIQUE INDEX IF NOT EXISTS ux_balance_transaction_makeup_idempotency
  ON balance_transactions (student_id, makeup_id, kind)
  WHERE makeup_id IS NOT NULL;


-- =====================================================
-- 16. FOREIGN KEYS
-- =====================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_schedules_teacher'
  ) THEN
    ALTER TABLE schedules
      ADD CONSTRAINT fk_schedules_teacher
      FOREIGN KEY (teacher_id)
      REFERENCES "user"(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_schedules_topic'
  ) THEN
    ALTER TABLE schedules
      ADD CONSTRAINT fk_schedules_topic
      FOREIGN KEY (topic_id)
      REFERENCES topics(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_schedules_completed_topic'
  ) THEN
    ALTER TABLE schedules
      ADD CONSTRAINT fk_schedules_completed_topic
      FOREIGN KEY (completed_topic_id)
      REFERENCES topics(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_attendance_schedule'
  ) THEN
    ALTER TABLE lesson_attendance
      ADD CONSTRAINT fk_attendance_schedule
      FOREIGN KEY (schedule_id)
      REFERENCES schedules(id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_transactions_student'
  ) THEN
    ALTER TABLE balance_transactions
      ADD CONSTRAINT fk_transactions_student
      FOREIGN KEY (student_id)
      REFERENCES students_info(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_transactions_schedule'
  ) THEN
    ALTER TABLE balance_transactions
      ADD CONSTRAINT fk_transactions_schedule
      FOREIGN KEY (schedule_id)
      REFERENCES schedules(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_transactions_makeup'
  ) THEN
    ALTER TABLE balance_transactions
      ADD CONSTRAINT fk_transactions_makeup
      FOREIGN KEY (makeup_id)
      REFERENCES makeups(id)
      ON DELETE SET NULL;
  END IF;
END $$;


-- =====================================================
-- 17. INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS idx_schedules_starts_at
  ON schedules (starts_at);

CREATE INDEX IF NOT EXISTS idx_schedules_teacher_starts
  ON schedules (teacher_id, starts_at);

CREATE INDEX IF NOT EXISTS idx_schedules_group_starts
  ON schedules (group_id, starts_at);

CREATE INDEX IF NOT EXISTS idx_attendance_schedule
  ON lesson_attendance (schedule_id);

CREATE INDEX IF NOT EXISTS idx_makeups_teacher_starts
  ON makeups (teacher_id, starts_at);

CREATE INDEX IF NOT EXISTS idx_transactions_student_created
  ON balance_transactions (student_id, created_at DESC);
