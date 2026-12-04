import { query } from "../config/db.js";
import { HttpError } from "../utils/http.js";

export async function getStatistics({ userId, role, from, to, teacherId = null }) {
  let scopeId = null;
  if (role === "teacher") scopeId = userId;
  else if (role === "admin" && teacherId) scopeId = Number(teacherId);

  if (role === "admin" && teacherId) {
    const teacher = (await query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher'`, [scopeId])).rows[0];
    if (!teacher) throw new HttpError(404, "Преподаватель не найден");
  }

  const params = [from, to];
  const scope = scopeId ? `AND s.teacher_id = $3` : "";
  if (scopeId) params.push(scopeId);
  const scoped = Boolean(scopeId);
  const makeupScope = scoped ? `AND m.teacher_id = $3` : "";
  const groupScope = scoped
    ? `WHERE (
        EXISTS (SELECT 1 FROM groups_teachers gt WHERE gt.group_id = g.id AND gt.teacher_id = $3 AND gt.is_active = true)
        OR EXISTS (SELECT 1 FROM schedules ss WHERE ss.group_id = g.id AND ss.teacher_id = $3 AND ss.starts_at >= $1 AND ss.starts_at < $2)
      )`
    : "";
  const teachersQuery = role === "admin"
    ? query(`SELECT u.id,
        NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
        u.is_active,
        (SELECT COUNT(*)::int FROM schedules s
          WHERE s.teacher_id = u.id AND s.lesson_type = 'group' AND s.status = 'completed'
            AND s.starts_at >= $1 AND s.starts_at < $2) AS completed,
        (SELECT COUNT(*)::int FROM schedules s
          WHERE s.teacher_id = u.id AND s.lesson_type = 'group' AND s.status = 'planned'
            AND s.starts_at >= $1 AND s.starts_at < $2) AS planned,
        (SELECT COUNT(*)::int FROM lesson_attendance la
          JOIN schedules s ON s.id = la.schedule_id
          WHERE s.teacher_id = u.id AND la.status IN ('absent', 'excused')
            AND s.starts_at >= $1 AND s.starts_at < $2) AS absences,
        (SELECT COUNT(*)::int FROM makeups m
          WHERE m.teacher_id = u.id AND m.status IN ('planned', 'in_progress')) AS open_makeups,
        (SELECT COALESCE(SUM(-bt.amount), 0)::numeric(12,2)
          FROM balance_transactions bt
          JOIN schedules s ON s.id = bt.schedule_id
          WHERE bt.kind = 'lesson_charge' AND s.teacher_id = u.id
            AND s.status = 'completed' AND s.starts_at >= $1 AND s.starts_at < $2) AS earnings
      FROM "user" u
      WHERE u.role = 'teacher'
      ORDER BY u.is_active DESC, name NULLS LAST, u.id`, [from, to])
    : Promise.resolve({ rows: [] });

  const [summary, groups, makeupSummary, activity, earnings, charges, teachers] = await Promise.all([
    query(`SELECT COUNT(*) FILTER (WHERE s.status = 'completed' AND s.lesson_type = 'group')::int AS completed_lessons,
      COUNT(*) FILTER (WHERE s.status = 'planned' AND s.lesson_type = 'group')::int AS planned_lessons,
      COUNT(DISTINCT s.group_id)::int AS groups_count,
      (SELECT COUNT(DISTINCT gs.student_id)::int FROM groups_students gs JOIN schedules ss ON ss.group_id = gs.group_id
       WHERE gs.is_active = true AND ss.starts_at >= $1 AND ss.starts_at < $2 ${scoped ? "AND ss.teacher_id = $3" : ""}) AS students_count,
      COALESCE(SUM(EXTRACT(EPOCH FROM (s.actual_ended_at - s.actual_started_at))/3600) FILTER (WHERE s.status = 'completed' AND s.lesson_type = 'group'),0)::numeric(10,1) AS teaching_hours,
      COUNT(la.id) FILTER (WHERE la.status = 'present')::int AS present_count,
      COUNT(la.id) FILTER (WHERE la.status = 'late')::int AS late_count,
      COUNT(la.id) FILTER (WHERE la.status IN ('absent','excused'))::int AS absent_count,
      COUNT(DISTINCT la.student_id) FILTER (WHERE la.status = 'absent')::int AS students_with_absence
      FROM schedules s LEFT JOIN lesson_attendance la ON la.schedule_id = s.id WHERE s.starts_at >= $1 AND s.starts_at < $2 ${scope}`, params),
    query(`SELECT g.id, g.name, COUNT(s.id) FILTER (WHERE s.status = 'completed')::int AS completed, COUNT(DISTINCT gs.student_id)::int AS students
      FROM groups g LEFT JOIN groups_students gs ON gs.group_id = g.id AND gs.is_active = true LEFT JOIN schedules s ON s.group_id = g.id AND s.starts_at >= $1 AND s.starts_at < $2 ${scoped ? "AND s.teacher_id = $3" : ""}
      ${groupScope}
      GROUP BY g.id ORDER BY completed DESC, g.name`, params),
    query(`SELECT COUNT(*) FILTER (WHERE m.status = 'completed' AND m.starts_at >= $1 AND m.starts_at < $2)::int AS completed_makeups,
      COUNT(*) FILTER (WHERE m.status IN ('planned', 'in_progress'))::int AS planned_makeups
      FROM makeups m WHERE (
        (m.starts_at >= $1 AND m.starts_at < $2)
        OR (m.starts_at IS NULL AND m.status IN ('planned', 'in_progress'))
      ) ${makeupScope}`, params),
    query(`SELECT DATE(s.starts_at) AS date, COUNT(*) FILTER (WHERE s.status = 'completed' AND s.lesson_type = 'group')::int AS completed,
      COUNT(*) FILTER (WHERE s.status = 'planned' AND s.lesson_type = 'group')::int AS planned
      FROM schedules s WHERE s.starts_at >= $1 AND s.starts_at < $2 ${scope} GROUP BY DATE(s.starts_at) ORDER BY date`, params),
    query(`SELECT s.id, s.starts_at, s.ends_at, s.status, s.lesson_type,
      g.name AS group_name, g.code AS group_code, c.name AS course_name,
      NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS teacher_name,
      COUNT(gs.student_id) FILTER (WHERE COALESCE(la.status, 'unmarked') IN ('present', 'late'))::int AS present_students,
      COUNT(gs.student_id) FILTER (WHERE COALESCE(la.status, 'unmarked') IN ('absent', 'excused'))::int AS absent_students,
      COUNT(gs.student_id)::int AS students_count,
      COALESCE(MAX(paid.amount), 0)::numeric(12,2) AS amount
      FROM schedules s
      JOIN groups g ON g.id = s.group_id
      LEFT JOIN courses c ON c.id = g.course_id
      LEFT JOIN "user" u ON u.id = s.teacher_id
      LEFT JOIN groups_students gs ON gs.group_id = g.id AND gs.is_active = true
      LEFT JOIN lesson_attendance la ON la.schedule_id = s.id AND la.student_id = gs.student_id
      LEFT JOIN (
        SELECT schedule_id, SUM(-amount)::numeric(12,2) AS amount
        FROM balance_transactions
        WHERE kind = 'lesson_charge' AND schedule_id IS NOT NULL
        GROUP BY schedule_id
      ) paid ON paid.schedule_id = s.id
      WHERE s.starts_at >= $1 AND s.starts_at < $2
        AND s.status = 'completed' AND s.lesson_type = 'group' ${scope}
      GROUP BY s.id, g.name, g.code, c.name, u.first_name, u.last_name
      ORDER BY s.starts_at DESC`, params),
    query(`SELECT
      COALESCE(SUM(-amount) FILTER (WHERE kind = 'makeup_charge'), 0)::numeric(12,2) AS makeup_charges,
      COALESCE(SUM(-amount) FILTER (WHERE kind = 'lesson_cancelled_charge'), 0)::numeric(12,2) AS cancel_charges,
      COALESCE(SUM(amount) FILTER (WHERE kind = 'manual_adjustment'), 0)::numeric(12,2) AS adjustments
      FROM balance_transactions bt
      WHERE bt.created_at >= $1 AND bt.created_at < $2
      ${scoped ? `AND bt.kind <> 'manual_adjustment' AND (
        EXISTS (SELECT 1 FROM schedules ts WHERE ts.id = bt.schedule_id AND ts.teacher_id = $3)
        OR EXISTS (SELECT 1 FROM makeups tm WHERE tm.id = bt.makeup_id AND tm.teacher_id = $3)
      )` : ""}`, params),
    teachersQuery,
  ]);
  const earningsRows = earnings.rows.map((row) => ({
    ...row,
    amount: Number(row.amount || 0),
    present_students: Number(row.present_students || 0),
    absent_students: Number(row.absent_students || 0),
    students_count: Number(row.students_count || 0),
  }));
  const earningsTotal = earningsRows.reduce((sum, row) => sum + row.amount, 0);
  const earningsStudents = earningsRows.reduce((sum, row) => sum + row.present_students, 0);
  const chargeRow = charges.rows[0] || {};
  return {
    summary: { ...summary.rows[0], ...makeupSummary.rows[0], earnings_total: earningsTotal, earnings_students: earningsStudents, teaching_hours: Number(summary.rows[0]?.teaching_hours || 0) },
    groups: groups.rows,
    activity: activity.rows,
    earnings: earningsRows,
    charges: {
      makeup_charges: Number(chargeRow.makeup_charges || 0),
      cancel_charges: Number(chargeRow.cancel_charges || 0),
      adjustments: Number(chargeRow.adjustments || 0),
    },
    teachers: teachers.rows.map((row) => ({
      ...row,
      earnings: Number(row.earnings || 0),
    })),
  };
}
