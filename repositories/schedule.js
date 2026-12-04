import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";

const baseSelect = `SELECT s.id, s.starts_at, s.ends_at, s.status, s.lesson_type, s.online_url,
  g.id AS group_id, g.name AS group_name, g.code AS group_code, c.name AS course_name,
  u.id AS teacher_id, CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name,
  (SELECT COUNT(*) FROM groups_students gs WHERE gs.group_id = g.id AND gs.is_active = true) AS student_count,
  COALESCE(t.title, 'Тема не назначена') AS topic_name, NULL::integer AS makeup_id
  FROM schedules s JOIN groups g ON g.id = s.group_id
  LEFT JOIN courses c ON c.id = g.course_id
  LEFT JOIN "user" u ON u.id = s.teacher_id
  LEFT JOIN topics t ON t.id = s.topic_id`;

export async function listSchedule({ from, to, userId, role }) {
  const params = [from, to];
  const regularConditions = ["s.starts_at >= $1", "s.starts_at < $2"];
  const makeupConditions = ["m.starts_at >= $1", "m.starts_at < $2"];
  if (role === "teacher") {
    params.push(userId);
    regularConditions.push(`s.teacher_id = $${params.length}`);
    makeupConditions.push(`m.teacher_id = $${params.length}`);
  }
  const [regular, makeups] = await Promise.all([
    query(`${baseSelect} WHERE ${regularConditions.join(" AND ")}`, params),
    query(`SELECT 'makeup-' || m.id AS id, m.starts_at, m.ends_at, m.status, 'makeup' AS lesson_type, NULL::text AS online_url,
      g.id AS group_id, COALESCE(g.name, 'Индивидуальная отработка') AS group_name, g.code AS group_code, c.name AS course_name,
      u.id AS teacher_id, CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name, 1::bigint AS student_count,
      m.reason AS topic_name, m.id AS makeup_id
      FROM makeups m JOIN "user" u ON u.id = m.teacher_id LEFT JOIN groups g ON g.id = m.group_id LEFT JOIN courses c ON c.id = g.course_id
      WHERE ${makeupConditions.join(" AND ")}`, params)
  ]);
  return [...regular.rows, ...makeups.rows].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
}

export async function findScheduleById(id) {
  const { rows } = await query(`${baseSelect} WHERE s.id = $1`, [id]);
  return rows[0] || null;
}

async function assertFreeSlot(db, { teacherId, groupId, startsAt, endsAt, ignoreScheduleId = null }) {
  const params = [teacherId, groupId, startsAt, endsAt];
  const ignoreSql = ignoreScheduleId ? ` AND id <> $${params.push(ignoreScheduleId)}` : "";
  const conflict = await db.query(`SELECT id FROM schedules WHERE status <> 'cancelled' AND (teacher_id = $1 OR group_id = $2)
    AND starts_at < $4 AND ends_at > $3 ${ignoreSql}
    UNION ALL SELECT id FROM makeups WHERE status <> 'cancelled' AND teacher_id = $1 AND starts_at IS NOT NULL AND starts_at < $4 AND ends_at > $3
    LIMIT 1`, params);
  if (conflict.rowCount) throw new HttpError(409, "В расписании есть пересекающееся занятие");
}

export async function createSchedule(data) {
  const teacher = await query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [data.teacherId]);
  if (!teacher.rowCount) throw new HttpError(400, "Укажите активного преподавателя");
  const group = await query(`SELECT id FROM groups WHERE id = $1 AND status <> 'archived'`, [data.groupId]);
  if (!group.rowCount) throw new HttpError(400, "Укажите активную группу");
  await assertFreeSlot({ query }, { teacherId: data.teacherId, groupId: data.groupId, startsAt: data.startsAt, endsAt: data.endsAt });
  const dayOfWeek = data.dayOfWeek ?? ((new Date(data.startsAt).getDay() + 6) % 7);
  const { rows } = await query(`INSERT INTO schedules (group_id, teacher_id, topic_id, day_of_week, starts_at, ends_at, status, lesson_type, online_url)
    VALUES ($1,$2,$3,$4,$5,$6,'planned','group',$7) RETURNING id`, [data.groupId, data.teacherId, data.topicId || null, dayOfWeek, data.startsAt, data.endsAt, data.onlineUrl || null]);
  return findScheduleById(rows[0].id);
}

export async function reschedule(id, data, changedBy) {
  return withTransaction(async (client) => {
    const teacher = await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [data.teacherId]);
    if (!teacher.rowCount) throw new HttpError(400, "Укажите активного преподавателя");
    const group = await client.query(`SELECT id FROM groups WHERE id = $1 AND status <> 'archived'`, [data.groupId]);
    if (!group.rowCount) throw new HttpError(400, "Укажите активную группу");
    await assertFreeSlot(client, { teacherId: data.teacherId, groupId: data.groupId, startsAt: data.startsAt, endsAt: data.endsAt, ignoreScheduleId: id });
    const before = (await client.query(`SELECT * FROM schedules WHERE id = $1 AND status = 'planned' FOR UPDATE`, [id])).rows[0];
    if (!before) return null;
    const dayOfWeek = data.dayOfWeek ?? ((new Date(data.startsAt).getDay() + 6) % 7);
    const updated = (await client.query(`UPDATE schedules SET group_id = $2, teacher_id = $3, day_of_week = $4, starts_at = $5, ends_at = $6, topic_id = COALESCE($7, topic_id), online_url = COALESCE($8, online_url), updated_at = NOW()
      WHERE id = $1 RETURNING *`, [id, data.groupId, data.teacherId, dayOfWeek, data.startsAt, data.endsAt, data.topicId || null, data.onlineUrl || null])).rows[0];
    await client.query(`INSERT INTO schedule_history (schedule_id, action, before_data, after_data, changed_by) VALUES ($1,'rescheduled',$2,$3,$4)`, [id, before, updated, changedBy || null]);
    return updated;
  });
}

export async function cancelSchedule(id, reason, changedBy) {
  return withTransaction(async (client) => {
    const lesson = (await client.query(`SELECT s.*, g.price_per_lesson, r.cancelled_amount
      FROM schedules s JOIN groups g ON g.id = s.group_id LEFT JOIN group_financial_rules r ON r.group_id = g.id
      WHERE s.id = $1 FOR UPDATE`, [id])).rows[0];
    if (!lesson) return null;
    if (!["planned", "in_progress"].includes(lesson.status)) throw new HttpError(409, "Это занятие уже нельзя отменить");
    const updated = (await client.query(`UPDATE schedules SET status = 'cancelled', cancelled_reason = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [id, reason || null])).rows[0];
    await client.query(`INSERT INTO schedule_history (schedule_id, action, before_data, after_data, changed_by) VALUES ($1,'cancelled',$2,$3,$4)`, [id, lesson, updated, changedBy || null]);
    const amount = Number(lesson.cancelled_amount || 0);
    if (amount > 0) {
      const students = (await client.query(`SELECT student_id FROM groups_students WHERE group_id = $1 AND is_active = true`, [lesson.group_id])).rows;
      for (const student of students) {
        const transaction = await client.query(`INSERT INTO balance_transactions (student_id, schedule_id, amount, kind, description)
          VALUES ($1,$2,$3,'lesson_cancelled_charge',$4) ON CONFLICT (student_id, schedule_id, kind) DO NOTHING RETURNING id`, [student.student_id, id, -amount, `Списание за отменённое занятие ${id}`]);
        if (transaction.rowCount) await client.query(`UPDATE students_info SET balance = balance - $2, updated_at = NOW() WHERE id = $1`, [student.student_id, amount]);
      }
    }
    return updated;
  });
}
