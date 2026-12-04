import bcrypt from "bcryptjs";
import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";
import { insertNotification, notifyStudent } from "./notifications.js";

export async function listStudents({ search = "" } = {}) {
  const term = `%${search.trim()}%`;
  const { rows } = await query(`SELECT st.id, st.first_name, st.last_name, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS display_name, st.email, st.phone, st.balance, st.is_active,
    COALESCE(STRING_AGG(DISTINCT g.name, ', ' ORDER BY g.name) FILTER (WHERE gs.is_active), 'Без группы') AS group_names,
    COALESCE(STRING_AGG(DISTINCT c.name, ', ' ORDER BY c.name) FILTER (WHERE gs.is_active AND c.name IS NOT NULL), '') AS course_names,
    (SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE la.status IN ('present', 'late')) / NULLIF(COUNT(*) FILTER (WHERE la.status IN ('present', 'late', 'absent', 'excused')), 0))::int
      FROM lesson_attendance la WHERE la.student_id = st.id) AS attendance_percent
    FROM students_info st LEFT JOIN groups_students gs ON gs.student_id = st.id LEFT JOIN groups g ON g.id = gs.group_id LEFT JOIN courses c ON c.id = g.course_id
    WHERE ($1 = '%%' OR CONCAT_WS(' ', st.first_name, st.last_name, st.email, st.phone) ILIKE $1)
    GROUP BY st.id ORDER BY st.last_name, st.first_name`, [term]);
  return rows;
}

export async function listTeachers() {
  const { rows } = await query(`SELECT u.id, u.login, u.email, u.first_name, u.last_name, u.is_active,
    (SELECT COUNT(DISTINCT gt.group_id)::int FROM groups_teachers gt WHERE gt.teacher_id = u.id AND gt.is_active) AS group_count,
    (SELECT COUNT(*)::int FROM schedules s WHERE s.teacher_id = u.id AND s.status = 'completed' AND s.lesson_type = 'group') AS completed_lessons,
    (SELECT COUNT(DISTINCT gs.student_id)::int FROM groups_teachers gt
      JOIN groups_students gs ON gs.group_id = gt.group_id AND gs.is_active = true
      WHERE gt.teacher_id = u.id AND gt.is_active) AS student_count,
    (SELECT COALESCE(STRING_AGG(DISTINCT c.name, ', ' ORDER BY c.name), '')
      FROM groups_teachers gt JOIN groups g ON g.id = gt.group_id LEFT JOIN courses c ON c.id = g.course_id
      WHERE gt.teacher_id = u.id AND gt.is_active AND c.name IS NOT NULL) AS courses
    FROM "user" u WHERE u.role = 'teacher' ORDER BY u.last_name, u.first_name`);
  return rows;
}

export async function createUser(data) {
  const passwordHash = await bcrypt.hash(data.password, 12);
  const { rows } = await query(`INSERT INTO "user" (login, email, password_hash, first_name, last_name, role)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, login, email, first_name, last_name, role, is_active`, [data.login, data.email || null, passwordHash, data.firstName, data.lastName || "", data.role || "teacher"]);
  return rows[0];
}

export async function updateUser(id, data) {
  const passwordHash = data.password ? await bcrypt.hash(data.password, 12) : null;
  const { rows } = await query(`UPDATE "user" SET login = COALESCE($2, login), email = COALESCE($3, email), first_name = COALESCE($4, first_name),
    last_name = COALESCE($5, last_name), role = COALESCE($6, role), password_hash = COALESCE($7, password_hash),
    auth_stamp = CASE WHEN $7::text IS NOT NULL THEN md5(id::text || clock_timestamp()::text || random()::text) ELSE auth_stamp END,
    updated_at = NOW()
    WHERE id = $1 RETURNING id, login, email, first_name, last_name, role, is_active`,
    [id, data.login || null, data.email || null, data.firstName || null, data.lastName ?? null, data.role || null, passwordHash]);
  if (!rows[0]) throw new HttpError(404, "Пользователь не найден");
  return rows[0];
}

export async function createStudent(data) {
  const firstName = String(data.firstName || "").trim();
  const lastName = String(data.lastName || "").trim();
  if (!firstName) throw new HttpError(400, "Укажите имя ученика");
  const balance = Number(data.balance || 0);
  return withTransaction(async (client) => {
    const idMatchesUser = (await client.query(`SELECT 1 FROM pg_constraint
      WHERE conrelid = 'students_info'::regclass AND conname = 'students_info_id_fkey'`)).rowCount > 0;
    if (!idMatchesUser) {
      const { rows } = await client.query(`INSERT INTO students_info (first_name, last_name, email, phone, balance)
        VALUES ($1,$2,$3,$4,$5)
        RETURNING id, first_name, last_name, email, phone, balance, is_active`,
        [firstName, lastName, data.email || null, data.phone || null, Number.isFinite(balance) ? balance : 0]);
      return rows[0];
    }
    const login = `student.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
    const passwordHash = await bcrypt.hash(`${login}.${Date.now()}`, 12);
    const user = (await client.query(`INSERT INTO "user" (login, password_hash, first_name, last_name, role, is_active)
      VALUES ($1,$2,$3,$4,'student', true) RETURNING id`, [login, passwordHash, firstName, lastName])).rows[0];
    const hasUserId = (await client.query(`SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'students_info' AND column_name = 'user_id'`)).rowCount > 0;
    const { rows } = await client.query(hasUserId
      ? `INSERT INTO students_info (id, user_id, first_name, last_name, email, phone, balance)
         VALUES ($1,$1,$2,$3,$4,$5,$6)
         RETURNING id, first_name, last_name, email, phone, balance, is_active`
      : `INSERT INTO students_info (id, first_name, last_name, email, phone, balance)
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, first_name, last_name, email, phone, balance, is_active`,
      [user.id, firstName, lastName, data.email || null, data.phone || null, Number.isFinite(balance) ? balance : 0]);
    return rows[0];
  });
}

export async function updateStudent(id, data) {
  const { rows } = await query(`UPDATE students_info SET first_name = COALESCE($2, first_name), last_name = COALESCE($3, last_name),
    email = COALESCE($4, email), phone = COALESCE($5, phone), is_active = COALESCE($6, is_active), updated_at = NOW()
    WHERE id = $1 RETURNING id, first_name, last_name, email, phone, balance, is_active`,
    [id, data.firstName || null, data.lastName ?? null, data.email || null, data.phone || null, typeof data.isActive === "boolean" ? data.isActive : null]);
  if (!rows[0]) throw new HttpError(404, "Студент не найден");
  return rows[0];
}

export async function updateUserStatus(id, isActive) {
  const { rows } = await query(`UPDATE "user" SET is_active = $2, updated_at = NOW() WHERE id = $1 RETURNING id, is_active`, [id, isActive]);
  if (!rows[0]) throw new HttpError(404, "Пользователь не найден");
  return rows[0];
}

export async function adjustBalance(studentId, amount, description) {
  return withTransaction(async (client) => {
    const student = (await client.query(`SELECT id FROM students_info WHERE id = $1 FOR UPDATE`, [studentId])).rows[0];
    if (!student) throw new HttpError(404, "Студент не найден");
    await client.query(`UPDATE students_info SET balance = balance + $2, updated_at = NOW() WHERE id = $1`, [studentId, amount]);
    const { rows } = await client.query(`INSERT INTO balance_transactions (student_id, amount, kind, description) VALUES ($1,$2,'manual_adjustment',$3) RETURNING *`, [studentId, amount, description]);
    return rows[0];
  });
}

export async function listAbsences() {
  const { rows } = await query(`SELECT la.id, la.status, la.comment, la.student_id, la.makeup_waived, s.id AS schedule_id, s.group_id, s.starts_at,
    COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS student_name, g.name AS group_name,
    c.name AS course_name,
    u.id AS teacher_id, CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name,
    mk.id AS makeup_id, mk.status AS makeup_status, mk.starts_at AS makeup_starts_at
    FROM lesson_attendance la JOIN schedules s ON s.id = la.schedule_id JOIN students_info st ON st.id = la.student_id
    JOIN groups g ON g.id = s.group_id LEFT JOIN courses c ON c.id = g.course_id LEFT JOIN "user" u ON u.id = s.teacher_id
    LEFT JOIN LATERAL (
      SELECT m.id, m.status, m.starts_at FROM makeups m
      WHERE m.source_schedule_id = s.id AND m.student_id = la.student_id
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) mk ON true
    WHERE la.status IN ('absent','excused') ORDER BY s.starts_at DESC LIMIT 200`);
  return rows;
}

async function closeOpenMakeup(client, scheduleId, studentId, actorId) {
  const makeup = (await client.query(`SELECT * FROM makeups WHERE source_schedule_id = $1 AND student_id = $2 AND status IN ('planned','in_progress') FOR UPDATE`, [scheduleId, studentId])).rows[0];
  if (!makeup) return;
  const updated = (await client.query(`UPDATE makeups SET status = 'cancelled', comment = COALESCE(comment, 'Не требуется'), updated_at = NOW() WHERE id = $1 RETURNING *`, [makeup.id])).rows[0];
  await client.query(`INSERT INTO makeup_history (makeup_id, action, before_data, after_data, changed_by) VALUES ($1,'waived',$2,$3,$4)`, [makeup.id, makeup, updated, actorId || null]);
}

export async function waiveAbsence(attendanceId, actorId) {
  return withTransaction(async (client) => {
    const row = (await client.query(`SELECT id, student_id, schedule_id, status FROM lesson_attendance WHERE id = $1 FOR UPDATE`, [attendanceId])).rows[0];
    if (!row || !["absent", "excused"].includes(row.status)) throw new HttpError(404, "Пропуск не найден");
    await client.query(`UPDATE lesson_attendance SET makeup_waived = true, updated_at = NOW() WHERE id = $1`, [attendanceId]);
    await closeOpenMakeup(client, row.schedule_id, row.student_id, actorId);
    await notifyStudent(client, row.student_id, "Отработка не требуется", "Пропуск закрыт без отработки");
    return { id: row.id, makeupWaived: true };
  });
}

export async function restoreAbsence(attendanceId, actorId) {
  return withTransaction(async (client) => {
    const row = (await client.query(`SELECT la.id, la.student_id, la.schedule_id, la.status, s.group_id, s.teacher_id
      FROM lesson_attendance la JOIN schedules s ON s.id = la.schedule_id
      WHERE la.id = $1 FOR UPDATE OF la`, [attendanceId])).rows[0];
    if (!row || !["absent", "excused"].includes(row.status)) throw new HttpError(404, "Пропуск не найден");
    const makeup = (await client.query(`SELECT * FROM makeups WHERE source_schedule_id = $1 AND student_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`, [row.schedule_id, row.student_id])).rows[0];
    if (makeup?.status === "completed") throw new HttpError(409, "Отработка уже проведена");
    if (makeup?.status === "in_progress") throw new HttpError(409, "Отработка уже идёт");
    await client.query(`UPDATE lesson_attendance SET makeup_waived = false, updated_at = NOW() WHERE id = $1`, [attendanceId]);
    if (makeup && makeup.status === "cancelled") {
      await client.query(`UPDATE makeups SET status = 'planned', starts_at = NULL, ends_at = NULL, updated_at = NOW() WHERE id = $1`, [makeup.id]);
    } else if (!makeup) {
      if (!row.teacher_id) throw new HttpError(400, "У занятия нет преподавателя, отработку некуда вернуть");
      await client.query(`INSERT INTO makeups (student_id, group_id, teacher_id, source_schedule_id, reason, starts_at, ends_at, status)
        VALUES ($1,$2,$3,$4,$5,NULL,NULL,'planned')`, [row.student_id, row.group_id, row.teacher_id, row.schedule_id, "Пропуск снова требует отработки"]);
    }
    await client.query(`INSERT INTO makeup_history (makeup_id, action, before_data, after_data, changed_by)
      SELECT id, 'restored', NULL, to_jsonb(makeups), $3 FROM makeups
      WHERE source_schedule_id = $1 AND student_id = $2 ORDER BY id DESC LIMIT 1`, [row.schedule_id, row.student_id, actorId || null]);
    return { id: row.id, makeupWaived: false };
  });
}

export async function grantStudentAccess(studentId, data) {
  const login = String(data.login || "").trim().toLowerCase();
  const password = String(data.password || "");
  if (!login) throw new HttpError(400, "Укажите логин");
  if (password.length < 8) throw new HttpError(400, "Пароль должен содержать минимум 8 символов");
  const passwordHash = await bcrypt.hash(password, 12);
  return withTransaction(async (client) => {
    const student = (await client.query(`SELECT id, first_name, last_name, email, user_id FROM students_info WHERE id = $1 FOR UPDATE`, [studentId])).rows[0];
    if (!student) throw new HttpError(404, "Студент не найден");
    const email = String(data.email || student.email || "").trim().toLowerCase() || null;
    const existing = (await client.query(`SELECT id, role FROM "user" WHERE LOWER(login) = LOWER($1) OR ($2::text IS NOT NULL AND LOWER(email) = LOWER($2)) ORDER BY id LIMIT 1`, [login, email])).rows[0];
    let userId = student.user_id;
    if (student.user_id) {
      if (existing && String(existing.id) !== String(student.user_id)) throw new HttpError(409, "Логин или email уже используется");
      await client.query(`UPDATE "user" SET login = $2, email = COALESCE($3, email), password_hash = $4, role = 'student', is_active = true, first_name = $5, last_name = $6, auth_stamp = md5(id::text || clock_timestamp()::text || random()::text), updated_at = NOW() WHERE id = $1`, [student.user_id, login, email, passwordHash, student.first_name, student.last_name || ""]);
    } else if (existing) {
      if (existing.role && existing.role !== "student") throw new HttpError(409, "Этот логин принадлежит сотруднику");
      const taken = (await client.query(`SELECT id FROM students_info WHERE user_id = $1 AND id <> $2`, [existing.id, studentId])).rows[0];
      if (taken) throw new HttpError(409, "Этот аккаунт уже привязан к другому ученику");
      userId = existing.id;
      await client.query(`UPDATE "user" SET login = $2, email = COALESCE($3, email), password_hash = $4, role = 'student', is_active = true, first_name = $5, last_name = $6, auth_stamp = md5(id::text || clock_timestamp()::text || random()::text), updated_at = NOW() WHERE id = $1`, [existing.id, login, email, passwordHash, student.first_name, student.last_name || ""]);
      await client.query(`UPDATE students_info SET user_id = $2, updated_at = NOW() WHERE id = $1`, [studentId, existing.id]);
    } else {
      const created = (await client.query(`INSERT INTO "user" (login, email, password_hash, first_name, last_name, role) VALUES ($1,$2,$3,$4,$5,'student') RETURNING id`, [login, email, passwordHash, student.first_name, student.last_name || ""])).rows[0];
      userId = created.id;
      await client.query(`UPDATE students_info SET user_id = $2, email = COALESCE(email, $3), updated_at = NOW() WHERE id = $1`, [studentId, created.id, email]);
    }
    if (email) await client.query(`UPDATE students_info SET email = COALESCE(email, $2), updated_at = NOW() WHERE id = $1`, [studentId, email]);
    await insertNotification(client, userId, "Кабинет открыт", "Здесь расписание, посещаемость и отработки.", "info");
    const account = (await client.query(`SELECT id, login, email, role, is_active FROM "user" WHERE id = $1`, [userId])).rows[0];
    return { account };
  });
}

export async function deleteStudent(id) {
  return withTransaction(async (client) => {
    const student = (await client.query(`SELECT id FROM students_info WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!student) throw new HttpError(404, "Студент не найден");
    const blockers = (await client.query(`SELECT
      (SELECT COUNT(*)::int FROM lesson_attendance WHERE student_id = $1) AS attendance,
      (SELECT COUNT(*)::int FROM makeups WHERE student_id = $1) AS makeups,
      (SELECT COUNT(*)::int FROM balance_transactions WHERE student_id = $1) AS transactions`, [id])).rows[0];
    if (blockers.attendance || blockers.makeups || blockers.transactions) {
      await client.query(`UPDATE groups_students SET is_active = false WHERE student_id = $1`, [id]);
      const item = (await client.query(`UPDATE students_info SET is_active = false, updated_at = NOW() WHERE id = $1
        RETURNING id, first_name, last_name, email, phone, balance, is_active`, [id])).rows[0];
      return { item, mode: "archived", message: "У ученика есть занятия или оплаты. Карточка снята с обучения, история сохранена." };
    }
    const linkedUserId = (await client.query(`SELECT user_id FROM students_info WHERE id = $1`, [id])).rows[0]?.user_id;
    await client.query(`DELETE FROM students_info WHERE id = $1`, [id]);
    if (linkedUserId) {
      await client.query(`DELETE FROM "user"
        WHERE id = $1 AND role = 'student' AND login ~ '^student\\.[a-z0-9]+\\.[a-z0-9]+$'
        AND NOT EXISTS (SELECT 1 FROM students_info WHERE user_id = $1)`, [linkedUserId]);
    }
    return { item: { id: Number(id) }, mode: "deleted", message: "Ученик удалён." };
  });
}

export async function deleteTeacher(id, actorId) {
  if (String(id) === String(actorId)) throw new HttpError(400, "Нельзя удалить свою учётную запись");
  return withTransaction(async (client) => {
    const teacher = (await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' FOR UPDATE`, [id])).rows[0];
    if (!teacher) throw new HttpError(404, "Преподаватель не найден");
    const blockers = (await client.query(`SELECT
      (SELECT COUNT(*)::int FROM schedules WHERE teacher_id = $1) AS lessons,
      (SELECT COUNT(*)::int FROM makeups WHERE teacher_id = $1) AS makeups`, [id])).rows[0];
    if (blockers.lessons || blockers.makeups) {
      await client.query(`UPDATE groups_teachers SET is_active = false, is_primary = false WHERE teacher_id = $1`, [id]);
      const item = (await client.query(`UPDATE "user" SET is_active = false, updated_at = NOW() WHERE id = $1
        RETURNING id, login, email, first_name, last_name, role, is_active`, [id])).rows[0];
      return { item, mode: "archived", message: "У преподавателя есть занятия или отработки. Учётная запись отключена, история сохранена." };
    }
    await client.query(`DELETE FROM "user" WHERE id = $1`, [id]);
    return { item: { id: Number(id) }, mode: "deleted", message: "Преподаватель удалён." };
  });
}

export async function deleteGroup(id) {
  return withTransaction(async (client) => {
    const group = (await client.query(`SELECT id FROM groups WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!group) throw new HttpError(404, "Группа не найдена");
    const lessons = (await client.query(`SELECT COUNT(*)::int AS count FROM schedules WHERE group_id = $1`, [id])).rows[0].count;
    if (lessons) {
      await client.query(`UPDATE groups_students SET is_active = false WHERE group_id = $1`, [id]);
      await client.query(`UPDATE groups_teachers SET is_active = false, is_primary = false WHERE group_id = $1`, [id]);
      const item = (await client.query(`UPDATE groups SET status = 'archived', updated_at = NOW() WHERE id = $1 RETURNING id, name, status`, [id])).rows[0];
      return { item, mode: "archived", message: "В группе есть занятия. Группа отправлена в архив, история занятий сохранена." };
    }
    await client.query(`DELETE FROM groups WHERE id = $1`, [id]);
    return { item: { id: Number(id) }, mode: "deleted", message: "Группа удалена." };
  });
}

export async function updateFinancialRules(groupId, data) {
  const { rows } = await query(`INSERT INTO group_financial_rules (group_id, present_amount, absent_amount, excused_amount, cancelled_amount, makeup_amount)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (group_id) DO UPDATE SET present_amount = EXCLUDED.present_amount, absent_amount = EXCLUDED.absent_amount,
    excused_amount = EXCLUDED.excused_amount, cancelled_amount = EXCLUDED.cancelled_amount, makeup_amount = EXCLUDED.makeup_amount, updated_at = NOW() RETURNING *`,
    [groupId, data.presentAmount ?? null, data.absentAmount || 0, data.excusedAmount || 0, data.cancelledAmount || 0, data.makeupAmount || 0]);
  return rows[0];
}
