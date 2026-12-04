import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";
import { notifyStudent } from "./notifications.js";

export async function listMakeups({ userId, role, status }) {
  const params = [];
  const where = [];
  if (role === "teacher") { params.push(userId); where.push(`m.teacher_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`m.status = $${params.length}`); }
  const { rows } = await query(`SELECT m.*, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS student_name,
    CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name, g.name AS group_name, c.name AS course_name,
    source.starts_at AS source_starts_at
    FROM makeups m JOIN students_info st ON st.id = m.student_id JOIN "user" u ON u.id = m.teacher_id
    LEFT JOIN groups g ON g.id = m.group_id LEFT JOIN courses c ON c.id = g.course_id
    LEFT JOIN schedules source ON source.id = m.source_schedule_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY m.starts_at DESC`, params);
  return rows;
}

export async function findMakeup(id, auth) {
  const params = [id];
  const scope = auth.role === "teacher" ? "AND m.teacher_id = $2" : "";
  if (auth.role === "teacher") params.push(auth.sub);
  const { rows } = await query(`SELECT m.*, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS student_name,
    CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name, g.name AS group_name, c.name AS course_name, source.starts_at AS source_starts_at
    FROM makeups m JOIN students_info st ON st.id = m.student_id JOIN "user" u ON u.id = m.teacher_id
    LEFT JOIN groups g ON g.id = m.group_id LEFT JOIN courses c ON c.id = g.course_id
    LEFT JOIN schedules source ON source.id = m.source_schedule_id
    WHERE m.id = $1 ${scope}`, params);
  return rows[0] || null;
}

export async function createMakeup(data) {
  return withTransaction(async (client) => {
    const teacher = await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [data.teacherId]);
    if (!teacher.rowCount) throw new HttpError(400, "Укажите активного преподавателя");
    const student = await client.query(`SELECT id FROM students_info WHERE id = $1 AND is_active = true`, [data.studentId]);
    if (!student.rowCount) throw new HttpError(400, "Укажите активного студента");
    let groupId = data.groupId || null;
    if (data.sourceScheduleId) {
      const source = (await client.query(`SELECT s.id, s.group_id, s.status, la.status AS attendance_status
        FROM schedules s LEFT JOIN lesson_attendance la ON la.schedule_id = s.id AND la.student_id = $1
        WHERE s.id = $2`, [data.studentId, data.sourceScheduleId])).rows[0];
      if (!source) throw new HttpError(404, "Исходное занятие не найдено");
      if (!['absent', 'excused'].includes(source.attendance_status)) throw new HttpError(400, "Исходное занятие не содержит пропуска этого студента");
      if (groupId && String(groupId) !== String(source.group_id)) throw new HttpError(400, "Студент и исходное занятие относятся к разным группам");
      groupId = source.group_id;
    }
    if (groupId) {
      const membership = await client.query(`SELECT 1 FROM groups_students WHERE group_id = $1 AND student_id = $2 AND is_active = true`, [groupId, data.studentId]);
      if (!membership.rowCount) throw new HttpError(400, "Студент не состоит в выбранной группе");
    }
    const conflict = await client.query(`SELECT 1 FROM schedules WHERE teacher_id = $1 AND status <> 'cancelled' AND starts_at < $3 AND ends_at > $2
      UNION ALL SELECT 1 FROM makeups WHERE teacher_id = $1 AND status <> 'cancelled' AND starts_at < $3 AND ends_at > $2 LIMIT 1`, [data.teacherId, data.startsAt, data.endsAt]);
    if (conflict.rowCount) throw new HttpError(409, "У преподавателя уже есть занятие в это время");
    const makeup = (await client.query(`INSERT INTO makeups (student_id, group_id, teacher_id, source_schedule_id, reason, starts_at, ends_at, comment, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'planned') RETURNING *`, [data.studentId, groupId, data.teacherId, data.sourceScheduleId || null, data.reason, data.startsAt, data.endsAt, data.comment || null])).rows[0];
    await notifyStudent(client, data.studentId, "Назначена отработка", data.reason || "Администратор назначил отработку");
    return makeup;
  });
}

export async function startMakeup(id, auth) {
  const params = [id];
  const owner = auth.role === "teacher" ? `AND teacher_id = $${params.push(auth.sub)}` : "";
  const { rows } = await query(`UPDATE makeups SET status = 'in_progress', actual_started_at = COALESCE(actual_started_at, NOW()), updated_at = NOW()
    WHERE id = $1 ${owner} AND status = 'planned' RETURNING *`, params);
  if (!rows[0]) throw new HttpError(409, "Отработку нельзя начать");
  return rows[0];
}

export async function completeMakeup(id, auth) {
  return withTransaction(async (client) => {
    const params = [id];
    const owner = auth.role === "teacher" ? `AND m.teacher_id = $${params.push(auth.sub)}` : "";
    const makeup = (await client.query(`SELECT m.*, r.group_id AS rules_group_id, r.makeup_amount, r.present_amount,
      g.price_per_lesson AS group_price,
      (SELECT gs.price_per_lesson FROM groups_students gs
        WHERE gs.group_id = m.group_id AND gs.student_id = m.student_id AND gs.is_active = true
        LIMIT 1) AS member_price
      FROM makeups m
      LEFT JOIN groups g ON g.id = m.group_id
      LEFT JOIN group_financial_rules r ON r.group_id = m.group_id
      WHERE m.id = $1 ${owner} AND m.status = 'in_progress' FOR UPDATE OF m`, params)).rows[0];
    if (!makeup) throw new HttpError(409, "Отработку нельзя завершить");
    const updated = (await client.query(`UPDATE makeups SET status = 'completed', actual_ended_at = NOW(), updated_at = NOW()
      WHERE id = $1 RETURNING *`, [id])).rows[0];
    // No financial-rules row means the makeup price was never set, so use the
    // same price as a present lesson. A saved makeup_amount, including 0, stays as written.
    const amount = makeup.rules_group_id == null
      ? Number(makeup.member_price ?? makeup.present_amount ?? makeup.group_price ?? 0)
      : Number(makeup.makeup_amount ?? 0);
    if (amount > 0) {
      const transaction = await client.query(`INSERT INTO balance_transactions (student_id, makeup_id, amount, kind, description)
        VALUES ($1,$2,$3,'makeup_charge',$4) ON CONFLICT (student_id, makeup_id, kind) WHERE makeup_id IS NOT NULL DO NOTHING RETURNING id`, [makeup.student_id, id, -amount, `Списание за отработку ${id}`]);
      if (transaction.rowCount) await client.query(`UPDATE students_info SET balance = balance - $2, updated_at = NOW() WHERE id = $1`, [makeup.student_id, amount]);
    }
    return updated;
  });
}

export async function rescheduleMakeup(id, data, auth) {
  return withTransaction(async (client) => {
    const allowed = auth.role === "admin" ? ["planned", "cancelled"] : ["planned"];
    const current = (await client.query(`SELECT student_id, group_id, teacher_id, status FROM makeups WHERE id = $1 AND status = ANY($2::text[]) FOR UPDATE`, [id, allowed])).rows[0];
    if (!current || (auth.role === "teacher" && String(current.teacher_id) !== String(auth.sub))) return null;
    const teacherId = auth.role === "teacher" ? auth.sub : (data.teacherId || current.teacher_id);
    const groupId = auth.role === "teacher" ? null : (data.groupId || null);
    const reason = auth.role === "teacher" ? null : (data.reason || null);
    const comment = auth.role === "teacher" ? null : (data.comment || null);
    const teacher = await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [teacherId]);
    if (!teacher.rowCount) throw new HttpError(400, "Укажите активного преподавателя");
    if (groupId) {
      const membership = await client.query(`SELECT 1 FROM groups_students WHERE group_id = $1 AND student_id = $2 AND is_active = true`, [groupId, current.student_id]);
      if (!membership.rowCount) throw new HttpError(400, "Студент не состоит в выбранной группе");
    }
    const conflict = await client.query(`SELECT 1 FROM schedules WHERE teacher_id = $1 AND status <> 'cancelled' AND starts_at < $3 AND ends_at > $2
      UNION ALL SELECT 1 FROM makeups WHERE id <> $4 AND teacher_id = $1 AND status <> 'cancelled' AND starts_at IS NOT NULL AND starts_at < $3 AND ends_at > $2 LIMIT 1`, [teacherId, data.startsAt, data.endsAt, id]);
    if (conflict.rowCount) throw new HttpError(409, "Новое время отработки конфликтует с другим занятием");
    const before = (await client.query(`SELECT * FROM makeups WHERE id = $1`, [id])).rows[0];
    const updated = (await client.query(`UPDATE makeups SET teacher_id = $2, group_id = COALESCE($3, group_id), starts_at = $4, ends_at = $5, reason = COALESCE($6, reason), comment = COALESCE($7, comment), status = 'planned', updated_at = NOW()
      WHERE id = $1 RETURNING *`, [id, teacherId, groupId, data.startsAt, data.endsAt, reason, comment])).rows[0];
    await client.query(`INSERT INTO makeup_history (makeup_id, action, before_data, after_data, changed_by) VALUES ($1,'rescheduled',$2,$3,$4)`, [id, before, updated, auth.sub || null]);
    await notifyStudent(client, current.student_id, "Назначена отработка", "Для пропуска выбраны дата и время");
    return updated;
  });
}

export async function cancelMakeup(id, reason, changedBy) {
  return withTransaction(async (client) => {
    const before = (await client.query(`SELECT * FROM makeups WHERE id = $1 AND status IN ('planned', 'in_progress') FOR UPDATE`, [id])).rows[0];
    if (!before) throw new HttpError(409, "Отработку нельзя отменить");
    const updated = (await client.query(`UPDATE makeups SET status = 'cancelled', comment = COALESCE($2, comment), updated_at = NOW() WHERE id = $1 RETURNING *`, [id, reason || null])).rows[0];
    await client.query(`INSERT INTO makeup_history (makeup_id, action, before_data, after_data, changed_by) VALUES ($1,'cancelled',$2,$3,$4)`, [id, before, updated, changedBy || null]);
    await notifyStudent(client, before.student_id, "Отработка отменена", reason || before.reason || "Администратор отменил отработку");
    return updated;
  });
}

export async function waiveMakeup(id, actorId) {
  return withTransaction(async (client) => {
    const before = (await client.query(`SELECT * FROM makeups WHERE id = $1 AND status IN ('planned', 'in_progress') FOR UPDATE`, [id])).rows[0];
    if (!before) throw new HttpError(409, "Эту отработку уже нельзя закрыть");
    const updated = (await client.query(`UPDATE makeups SET status = 'cancelled', comment = COALESCE(comment, 'Не требуется'), updated_at = NOW() WHERE id = $1 RETURNING *`, [id])).rows[0];
    await client.query(`INSERT INTO makeup_history (makeup_id, action, before_data, after_data, changed_by) VALUES ($1,'waived',$2,$3,$4)`, [id, before, updated, actorId || null]);
    if (before.source_schedule_id) {
      await client.query(`UPDATE lesson_attendance SET makeup_waived = true, updated_at = NOW() WHERE schedule_id = $1 AND student_id = $2`, [before.source_schedule_id, before.student_id]);
    }
    await notifyStudent(client, before.student_id, "Отработка не требуется", before.reason || "Пропуск закрыт без отработки");
    return updated;
  });
}
