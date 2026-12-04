import { query } from "../config/db.js";
import { adjustBalance, createStudent, createUser, deleteGroup, deleteStudent, deleteTeacher, grantStudentAccess, listAbsences, listStudents, listTeachers, restoreAbsence, updateFinancialRules, updateStudent, updateUser, updateUserStatus, waiveAbsence } from "../repositories/admin.js";
import { listNotifications, markNotificationsRead } from "../repositories/notifications.js";
import { HttpError } from "../utils/http.js";

export async function getUsers(req, res) { res.json({ items: await query(`SELECT id, login, email, first_name, last_name, role, is_active, created_at FROM "user" ORDER BY created_at DESC`).then((result) => result.rows) }); }
export async function getCourses(req, res) { res.json({ items: (await query(`SELECT c.*, COUNT(t.id)::int AS topic_count, COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', t.id, 'name', t.title, 'position', t.order_index, 'is_active', t.is_active) ORDER BY t.order_index, t.id) FILTER (WHERE t.id IS NOT NULL), '[]') AS topics FROM courses c LEFT JOIN topics t ON t.course_id = c.id GROUP BY c.id ORDER BY c.name`)).rows }); }
export async function getTransactions(req, res) { res.json({ items: (await query(`SELECT bt.*, COALESCE(NULLIF(CONCAT_WS(' ', st.first_name, st.last_name), ''), 'Без привязки к студенту') AS student_name FROM balance_transactions bt LEFT JOIN students_info st ON st.id = bt.student_id ORDER BY bt.created_at DESC LIMIT 100`)).rows }); }
export async function getStudents(req, res) { res.json({ items: await listStudents({ search: req.query.search }) }); }
export async function getTeachers(req, res) { res.json({ items: await listTeachers() }); }
export async function removeTeacher(req, res) { res.json(await deleteTeacher(req.params.id, req.auth.sub)); }
export async function removeStudent(req, res) { res.json(await deleteStudent(req.params.studentId)); }
export async function removeGroup(req, res) { res.json(await deleteGroup(req.params.groupId)); }
export async function postUser(req, res) { if (String(req.body.password || "").length < 8) throw new HttpError(400, "Пароль должен содержать минимум 8 символов"); if (!["admin", "teacher"].includes(req.body.role || "teacher")) throw new HttpError(400, "Некорректная роль"); res.status(201).json({ item: await createUser(req.body) }); }
export async function patchUser(req, res) {
  if (req.body.role !== undefined && !["admin", "teacher"].includes(req.body.role)) throw new HttpError(400, "Некорректная роль");
  if (req.body.password !== undefined && req.body.password !== "" && String(req.body.password).length < 8) throw new HttpError(400, "Пароль должен содержать минимум 8 символов");
  res.json({ item: await updateUser(req.params.id, req.body) });
}
export async function postStudent(req, res) { res.status(201).json({ item: await createStudent(req.body) }); }
export async function patchStudent(req, res) { res.json({ item: await updateStudent(req.params.studentId, req.body) }); }
export async function patchUserStatus(req, res) { if (typeof req.body.isActive !== "boolean") throw new HttpError(400, "isActive должен быть boolean"); res.json({ item: await updateUserStatus(req.params.id, req.body.isActive) }); }
export async function postBalanceAdjustment(req, res) { const amount = Number(req.body.amount); if (!Number.isFinite(amount) || amount === 0) throw new HttpError(400, "Сумма корректировки должна быть ненулевым числом"); res.status(201).json({ item: await adjustBalance(req.params.studentId, amount, req.body.description) }); }
export async function getAbsences(req, res) { res.json({ items: await listAbsences() }); }
export async function postWaiveAbsence(req, res) { res.json({ item: await waiveAbsence(req.params.id, req.auth.sub) }); }
export async function postRestoreAbsence(req, res) { res.json({ item: await restoreAbsence(req.params.id, req.auth.sub) }); }
export async function postStudentAccess(req, res) { res.status(201).json(await grantStudentAccess(req.params.studentId, req.body)); }
export async function getNotifications(req, res) { res.json(await listNotifications(req.auth.sub)); }
export async function readNotifications(req, res) { await markNotificationsRead(req.auth.sub); res.status(204).end(); }
export async function patchFinancialRules(req, res) {
  const fields = ["presentAmount", "absentAmount", "excusedAmount", "cancelledAmount", "makeupAmount"];
  if (fields.some((field) => req.body[field] !== undefined && (!Number.isFinite(Number(req.body[field])) || Number(req.body[field]) < 0))) throw new HttpError(400, "Финансовые суммы должны быть неотрицательными числами");
  res.json({ item: await updateFinancialRules(req.params.groupId, req.body) });
}
export async function getScheduleHistory(req, res) { res.json({ items: (await query(`SELECT h.*, CONCAT_WS(' ', u.first_name, u.last_name) AS changed_by_name FROM schedule_history h LEFT JOIN "user" u ON u.id = h.changed_by WHERE h.schedule_id = $1 ORDER BY h.created_at DESC`, [req.params.id])).rows }); }
export async function getMakeupHistory(req, res) { res.json({ items: (await query(`SELECT h.*, CONCAT_WS(' ', u.first_name, u.last_name) AS changed_by_name FROM makeup_history h LEFT JOIN "user" u ON u.id = h.changed_by WHERE h.makeup_id = $1 ORDER BY h.created_at DESC`, [req.params.id])).rows }); }
