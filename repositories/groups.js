import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";

const select = `SELECT g.id, g.name, g.code, g.status, g.price_per_lesson, g.created_at,
  c.id AS course_id, c.name AS course_name,
  r.present_amount, r.absent_amount, r.excused_amount, r.cancelled_amount, r.makeup_amount,
  (SELECT COUNT(*) FROM groups_students gs WHERE gs.group_id = g.id AND gs.is_active = true) AS student_count,
  (SELECT STRING_AGG(CONCAT_WS(' ', u.first_name, u.last_name), ', ' ORDER BY u.last_name)
   FROM groups_teachers gt JOIN "user" u ON u.id = gt.teacher_id WHERE gt.group_id = g.id AND gt.is_active = true) AS teacher_names,
  COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT(
    'id', u.id,
    'name', NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''),
    'email', u.email,
    'isPrimary', gt.is_primary
  ) ORDER BY gt.is_primary DESC, u.last_name, u.first_name)
   FROM groups_teachers gt JOIN "user" u ON u.id = gt.teacher_id
   WHERE gt.group_id = g.id AND gt.is_active = true), '[]'::json) AS teachers,
  (SELECT MIN(s.starts_at) FROM schedules s
   WHERE s.group_id = g.id AND s.status IN ('planned', 'in_progress') AND s.starts_at >= NOW()) AS next_lesson_at
  FROM groups g LEFT JOIN courses c ON c.id = g.course_id LEFT JOIN group_financial_rules r ON r.group_id = g.id`;

export async function listGroups({ userId, role }) {
  const params = [];
  let where = "";
  if (role === "teacher") {
    params.push(userId);
    where = `WHERE EXISTS (SELECT 1 FROM groups_teachers own_gt WHERE own_gt.group_id = g.id AND own_gt.teacher_id = $1 AND own_gt.is_active = true)`;
  }
  const { rows } = await query(`${select} ${where} ORDER BY g.name`, params);
  return rows;
}

export async function getGroupStats({ userId, role }) {
  const params = [];
  const where = [];
  if (role === "teacher") {
    params.push(userId);
    where.push(`EXISTS (SELECT 1 FROM groups_teachers own_gt WHERE own_gt.group_id = g.id AND own_gt.teacher_id = $1 AND own_gt.is_active = true)`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { rows } = await query(`WITH scoped_groups AS (
      SELECT g.id
      FROM groups g
      ${whereSql}
    ), group_sizes AS (
      SELECT sg.id, COUNT(gs.student_id)::int AS student_count
      FROM scoped_groups sg LEFT JOIN groups_students gs ON gs.group_id = sg.id AND gs.is_active = true
      GROUP BY sg.id
    )
    SELECT
      (SELECT COUNT(*)::int FROM scoped_groups) AS groups_count,
      (SELECT COUNT(DISTINCT gs.student_id)::int FROM scoped_groups sg JOIN groups_students gs ON gs.group_id = sg.id AND gs.is_active = true) AS students_count,
      (SELECT COUNT(*)::int FROM schedules s JOIN scoped_groups sg ON sg.id = s.group_id WHERE s.status IN ('planned', 'in_progress')) AS scheduled_lessons,
      COALESCE((SELECT ROUND(AVG(student_count), 1) FROM group_sizes), 0) AS average_group_size`, params);
  return rows[0] || { groups_count: 0, students_count: 0, scheduled_lessons: 0, average_group_size: 0 };
}

export async function findGroup(id, { userId, role } = {}) {
  const params = [id];
  let where = "g.id = $1";
  if (role === "teacher") {
    params.push(userId);
    where += ` AND EXISTS (SELECT 1 FROM groups_teachers own_gt WHERE own_gt.group_id = g.id AND own_gt.teacher_id = $2 AND own_gt.is_active = true)`;
  }
  const group = (await query(`${select} WHERE ${where}`, params)).rows[0];
  if (!group) return null;
  const students = (await query(`SELECT st.id, st.first_name, st.last_name, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS display_name, st.email, st.phone, st.balance
    FROM groups_students gs JOIN students_info st ON st.id = gs.student_id
    WHERE gs.group_id = $1 AND gs.is_active = true ORDER BY st.last_name, st.first_name`, [id])).rows;
  const teachers = (await query(`SELECT u.id, u.first_name, u.last_name, u.email, gt.is_primary
    FROM groups_teachers gt JOIN "user" u ON u.id = gt.teacher_id
    WHERE gt.group_id = $1 AND gt.is_active = true ORDER BY gt.is_primary DESC, u.last_name, u.first_name`, [id])).rows;
  const lessons = (await query(`SELECT s.id, s.starts_at, s.ends_at, s.status, s.actual_started_at, s.actual_ended_at,
    COALESCE(ct.title, t.title, 'Тема не назначена') AS topic_name,
    COUNT(la.id) FILTER (WHERE la.status = 'present')::int AS present_count,
    COUNT(la.id) FILTER (WHERE la.status IN ('absent', 'excused'))::int AS absent_count
    FROM schedules s LEFT JOIN topics t ON t.id = s.topic_id LEFT JOIN topics ct ON ct.id = s.completed_topic_id
    LEFT JOIN lesson_attendance la ON la.schedule_id = s.id
    WHERE s.group_id = $1 AND s.lesson_type = 'group'
    GROUP BY s.id, ct.title, t.title ORDER BY s.starts_at DESC LIMIT 30`, [id])).rows;
  return { ...group, students, teachers, lessons };
}

export async function createGroup(data) {
  const groupId = await withTransaction(async (client) => {
    const course = (await client.query(`SELECT id FROM courses WHERE id = $1 AND is_active = true`, [data.courseId])).rows[0];
    if (!course) throw new HttpError(400, "Укажите активный курс");

    const teacher = (await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [data.teacherId])).rows[0];
    if (!teacher) throw new HttpError(400, "Укажите активного преподавателя");

    const studentIds = [...new Set((data.studentIds || []).map((id) => Number(id)).filter(Number.isInteger))];
    if (!studentIds.length) throw new HttpError(400, "Выберите хотя бы одного ученика");
    const students = (await client.query(`SELECT id FROM students_info WHERE id = ANY($1::int[]) AND is_active = true`, [studentIds])).rows;
    if (students.length !== studentIds.length) throw new HttpError(400, "В списке есть недоступные ученики");

    const group = (await client.query(`INSERT INTO groups (name, code, course_id, price_per_lesson, status)
      VALUES ($1,$2,$3,$4,'active') RETURNING id`, [data.name, data.code, data.courseId, Number(data.pricePerLesson || 0)])).rows[0];
    await client.query(`INSERT INTO groups_teachers (group_id, teacher_id, is_primary, is_active) VALUES ($1,$2,true,true)
      ON CONFLICT (group_id, teacher_id) DO UPDATE SET is_primary = true, is_active = true`, [group.id, teacher.id]);

    const prices = new Map((data.studentPrices || []).map((item) => [Number(item.studentId), Number(item.price)]));
    for (const studentId of studentIds) {
      const price = prices.get(studentId);
      await client.query(`INSERT INTO groups_students (group_id, student_id, is_active, price_per_lesson)
        VALUES ($1,$2,true,$3) ON CONFLICT (group_id, student_id) DO UPDATE SET is_active = true, price_per_lesson = EXCLUDED.price_per_lesson`,
        [group.id, studentId, Number.isFinite(price) ? price : Number(data.pricePerLesson || 0)]);
    }

    if (data.topicId) {
      const topic = (await client.query(`SELECT id FROM topics WHERE id = $1 AND course_id = $2 AND is_active = true`, [data.topicId, data.courseId])).rows[0];
      if (!topic) throw new HttpError(400, "Тема не относится к выбранному курсу");
    }

    if (data.startsAt && data.endsAt) {
      const firstStartsAt = new Date(data.startsAt);
      const firstEndsAt = new Date(data.endsAt);
      const repeatWeeks = Math.max(1, Math.min(52, Number(data.repeatWeeks || 12)));
      for (let week = 0; week < repeatWeeks; week += 1) {
        const startsAt = new Date(firstStartsAt.getTime() + week * 7 * 86400000);
        const endsAt = new Date(firstEndsAt.getTime() + week * 7 * 86400000);
        const conflict = await client.query(`SELECT id FROM schedules WHERE status <> 'cancelled'
          AND (teacher_id = $1 OR group_id = $2) AND starts_at < $4 AND ends_at > $3
          UNION ALL SELECT id FROM makeups WHERE status <> 'cancelled' AND teacher_id = $1 AND starts_at IS NOT NULL AND starts_at < $4 AND ends_at > $3
          LIMIT 1`,
          [teacher.id, group.id, startsAt, endsAt]);
        if (conflict.rowCount) throw new HttpError(409, "У преподавателя или группы уже есть занятие в это время");
        const dayOfWeek = data.dayOfWeek ?? ((startsAt.getDay() + 6) % 7);
        await client.query(`INSERT INTO schedules (group_id, teacher_id, topic_id, day_of_week, starts_at, ends_at, status, lesson_type, online_url)
          VALUES ($1,$2,$3,$4,$5,$6,'planned','group',$7)`, [group.id, teacher.id, data.topicId || null, dayOfWeek, startsAt, endsAt, data.onlineUrl || null]);
      }
    }
    return group.id;
  });
  return findGroup(groupId);
}

export async function updateGroup(id, data) {
  if (data.status && !["active", "paused", "archived"].includes(data.status)) throw new HttpError(400, "Некорректный статус группы");
  const { rows } = await query(`UPDATE groups SET name = COALESCE($2, name), code = COALESCE($3, code), course_id = COALESCE($4, course_id),
    price_per_lesson = COALESCE($5, price_per_lesson), status = COALESCE($6, status), updated_at = NOW() WHERE id = $1 RETURNING id`, [id, data.name || null, data.code || null, data.courseId ?? null, data.pricePerLesson ?? null, data.status || null]);
  if (!rows[0]) throw new HttpError(404, "Группа не найдена");
  return findGroup(id);
}

export async function setGroupStudent(groupId, studentId, isActive = true, pricePerLesson = null) {
  const student = await query(`SELECT id FROM students_info WHERE id = $1`, [studentId]);
  if (!student.rowCount) throw new HttpError(400, "Ученик не найден");
  const { rows } = await query(`INSERT INTO groups_students (group_id, student_id, is_active, price_per_lesson)
    VALUES ($1, $2, $3, COALESCE($4, (SELECT price_per_lesson FROM groups WHERE id = $1), 0))
    ON CONFLICT (group_id, student_id) DO UPDATE SET is_active = EXCLUDED.is_active,
      price_per_lesson = COALESCE($4, groups_students.price_per_lesson)
    RETURNING *`, [groupId, studentId, isActive, pricePerLesson]);
  return rows[0];
}

export async function setGroupTeacher(groupId, teacherId, isActive = true, isPrimary = false) {
  return withTransaction(async (client) => {
    const teacher = await client.query(`SELECT id FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [teacherId]);
    if (!teacher.rowCount) throw new HttpError(400, "Пользователь не является активным преподавателем");
    if (isPrimary) await client.query(`UPDATE groups_teachers SET is_primary = false WHERE group_id = $1`, [groupId]);
    const { rows } = await client.query(`INSERT INTO groups_teachers (group_id, teacher_id, is_active, is_primary) VALUES ($1,$2,$3,$4)
      ON CONFLICT (group_id, teacher_id) DO UPDATE SET is_active = EXCLUDED.is_active, is_primary = EXCLUDED.is_primary RETURNING *`, [groupId, teacherId, isActive, isPrimary]);
    return rows[0];
  });
}
