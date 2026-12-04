import { query } from "../config/db.js";
import { listSchedule } from "../repositories/schedule.js";

export async function getDashboard(req, res) {
  const today = new Date();
  const from = new Date(today); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + 1);
  const params = req.auth.role === "teacher" ? [req.auth.sub] : [];
  const scope = req.auth.role === "teacher" ? "AND s.teacher_id = $1" : "";
  const stats = (await query(`SELECT
    (SELECT COUNT(DISTINCT gs.student_id)::int FROM groups_students gs WHERE gs.is_active = true ${req.auth.role === "teacher" ? "AND EXISTS (SELECT 1 FROM groups_teachers gt WHERE gt.group_id = gs.group_id AND gt.teacher_id = $1 AND gt.is_active)" : ""}) AS students,
    (SELECT COUNT(*)::int FROM schedules s WHERE s.status = 'completed' AND s.lesson_type = 'group' ${scope}) AS completed_lessons,
    (SELECT COUNT(*)::int FROM makeups m WHERE m.status IN ('planned','in_progress') ${req.auth.role === "teacher" ? "AND m.teacher_id = $1" : ""}) AS open_makeups,
    (SELECT COUNT(*)::int FROM makeups m WHERE m.status = 'completed' ${req.auth.role === "teacher" ? "AND m.teacher_id = $1" : ""}) AS completed_makeups`, params)).rows[0];
  const schedule = await listSchedule({ from, to, userId: req.auth.sub, role: req.auth.role });
  res.json({ stats, schedule });
}
