
-- =====================================================
-- 7. MERGE DUPLICATE ATTENDANCE RECORDS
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
