import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";

export async function getLesson(id, auth) {
  const params = [id];
  let access = "";
  if (auth.role === "teacher") {
    params.push(auth.sub);
    access = `AND s.teacher_id = $2`;
  }
  const lesson = (await query(`SELECT s.*, g.name AS group_name, g.code AS group_code, c.id AS course_id, c.name AS course_name,
    COALESCE(t.title, 'Тема не назначена') AS topic_name,
    CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name
    FROM schedules s JOIN groups g ON g.id = s.group_id LEFT JOIN courses c ON c.id = g.course_id
    LEFT JOIN topics t ON t.id = s.topic_id LEFT JOIN "user" u ON u.id = s.teacher_id
    WHERE s.id = $1 ${access}`, params)).rows[0];
  if (!lesson) return null;
  const topics = lesson.course_id ? (await query(`SELECT t.id, t.title AS name, t.order_index AS position, t.parent_report AS "parentReport",
    COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT('id', tf.id, 'name', tf.name, 'url', tf.file_url, 'mimeType', tf.mime_type) ORDER BY tf.id) FROM topic_files tf WHERE tf.topic_id = t.id), '[]'::json) AS files
    FROM topics t WHERE t.course_id = $1 AND t.is_active = true ORDER BY t.order_index, t.id`, [lesson.course_id])).rows : [];
  const students = (await query(`SELECT st.id, st.first_name, st.last_name, st.balance, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS display_name, st.email, st.phone,
    COALESCE(la.status, 'unmarked') AS attendance_status, la.comment AS attendance_comment, la.rating AS attendance_rating
    FROM groups_students gs JOIN students_info st ON st.id = gs.student_id
    LEFT JOIN lesson_attendance la ON la.student_id = st.id AND la.schedule_id = $1
    WHERE gs.group_id = $2 AND gs.is_active = true ORDER BY st.last_name, st.first_name`, [id, lesson.group_id])).rows;
  return { ...lesson, topics, students };
}

export async function saveAttendance(scheduleId, attendance, auth) {
  await withTransaction(async (client) => {
    const schedule = (await client.query(`SELECT s.id, s.group_id, s.teacher_id, s.status FROM schedules s WHERE s.id = $1 FOR UPDATE`, [scheduleId])).rows[0];
    if (!schedule) throw new HttpError(404, "Занятие не найдено");
    if (auth.role === "teacher" && String(schedule.teacher_id) !== String(auth.sub)) throw new HttpError(403, "Занятие не назначено вам");
    if (schedule.status === "cancelled" || schedule.status === "completed") throw new HttpError(409, "Посещаемость нельзя изменить для этого статуса");
    for (const item of attendance) {
      if (!["present", "absent", "excused", "late", "unmarked"].includes(item.status)) throw new HttpError(400, "Некорректный статус посещаемости");
      const rating = item.rating == null || item.rating === "" ? null : Number(item.rating);
      if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw new HttpError(400, "Оценка должна быть от 1 до 5 звёзд");
      await client.query(`INSERT INTO lesson_attendance (schedule_id, student_id, status, comment, rating)
        SELECT $1, gs.student_id, $3, $4, $6 FROM groups_students gs WHERE gs.group_id = $2 AND gs.student_id = $5 AND gs.is_active = true
        ON CONFLICT (schedule_id, student_id) DO UPDATE SET status = EXCLUDED.status, comment = EXCLUDED.comment, rating = EXCLUDED.rating, updated_at = NOW()`, [scheduleId, schedule.group_id, item.status, item.comment || null, item.studentId, rating]);
    }
    return true;
  });
  return getLesson(scheduleId, auth);
}

export async function startLesson(id, auth) {
  return withTransaction(async (client) => {
    const params = [id];
    let access = "";
    if (auth.role === "teacher") { params.push(auth.sub); access = "AND teacher_id = $2"; }
    const { rows } = await client.query(`UPDATE schedules SET status = 'in_progress', actual_started_at = COALESCE(actual_started_at, NOW()), updated_at = NOW()
      WHERE id = $1 ${access} AND status = 'planned' RETURNING *`, params);
    if (!rows[0]) throw new HttpError(409, "Занятие нельзя начать: проверьте назначение и статус");
    return rows[0];
  });
}

export async function completeLesson(id, auth, topicId, note) {
  return withTransaction(async (client) => {
    const params = [id];
    let access = "";
    if (auth.role === "teacher") { params.push(auth.sub); access = "AND s.teacher_id = $2"; }
    const lesson = (await client.query(`SELECT s.*, g.course_id, g.price_per_lesson, r.present_amount, r.absent_amount, r.excused_amount
      FROM schedules s JOIN groups g ON g.id = s.group_id LEFT JOIN group_financial_rules r ON r.group_id = g.id
      WHERE s.id = $1 ${access} FOR UPDATE OF s`, params)).rows[0];
    if (!lesson) throw new HttpError(404, "Занятие не найдено или недоступно");
    if (lesson.lesson_type === "makeup") throw new HttpError(409, "Отработка завершается через отдельный маршрут");
    if (lesson.status === "completed") return lesson;
    if (lesson.status === "cancelled") throw new HttpError(409, "Отменённое занятие нельзя завершить");
    if (!lesson.actual_started_at) throw new HttpError(409, "Сначала начните занятие");
    if (topicId) {
      const topic = await client.query(`SELECT id FROM topics WHERE id = $1 AND course_id = $2 AND is_active = true`, [topicId, lesson.course_id]);
      if (!topic.rowCount) throw new HttpError(400, "Тема не относится к курсу группы");
    }
    const attendance = (await client.query(`SELECT gs.student_id, gs.price_per_lesson, la.status FROM groups_students gs LEFT JOIN lesson_attendance la ON la.schedule_id = $1 AND la.student_id = gs.student_id WHERE gs.group_id = $2 AND gs.is_active = true`, [id, lesson.group_id])).rows;
    if (attendance.some((item) => !item.status || item.status === "unmarked")) throw new HttpError(422, "Отметьте посещаемость всех студентов");
    const updated = (await client.query(`UPDATE schedules SET status = 'completed', actual_ended_at = NOW(), completed_topic_id = COALESCE($2, completed_topic_id, topic_id), teacher_note = COALESCE($3, teacher_note), updated_at = NOW() WHERE id = $1 RETURNING *`, [id, topicId || null, note || null])).rows[0];
    const finishedTopicId = topicId || lesson.topic_id;
    if (finishedTopicId) {
      await client.query(`UPDATE groups SET current_topic_id = $2, updated_at = NOW() WHERE id = $1`, [lesson.group_id, finishedTopicId]);
      const nextTopic = (await client.query(`SELECT id FROM topics WHERE course_id = $1 AND is_active = true
        AND order_index > COALESCE((SELECT order_index FROM topics WHERE id = $2), -1)
        ORDER BY order_index, id LIMIT 1`, [lesson.course_id, finishedTopicId])).rows[0];
      if (nextTopic) {
        await client.query(`UPDATE schedules SET topic_id = $2, updated_at = NOW()
          WHERE id = (SELECT id FROM schedules WHERE group_id = $1 AND status = 'planned' AND starts_at > $3
            ORDER BY starts_at ASC LIMIT 1)`, [lesson.group_id, nextTopic.id, lesson.starts_at]);
      }
    }
    for (const item of attendance) {
      const amount = ["present", "late"].includes(item.status) ? Number(item.price_per_lesson ?? lesson.present_amount ?? lesson.price_per_lesson ?? 0) : item.status === "absent" ? Number(lesson.absent_amount || 0) : Number(lesson.excused_amount || 0);
      if (amount > 0) {
        const transaction = await client.query(`INSERT INTO balance_transactions (student_id, schedule_id, amount, kind, description)
          VALUES ($1,$2,$3,'lesson_charge',$4) ON CONFLICT (student_id, schedule_id, kind) DO NOTHING RETURNING id`, [item.student_id, id, -amount, `Списание за занятие ${id}`]);
        if (transaction.rowCount) await client.query(`UPDATE students_info SET balance = balance - $2, updated_at = NOW() WHERE id = $1`, [item.student_id, amount]);
      }
      if (["absent", "excused"].includes(item.status)) {
        await client.query(`INSERT INTO makeups (student_id, group_id, teacher_id, source_schedule_id, reason, starts_at, ends_at, status)
          VALUES ($1, $2, $3, $4, $5, NULL, NULL, 'planned')
          ON CONFLICT DO NOTHING`, [item.student_id, lesson.group_id, lesson.teacher_id, id, `Пропуск занятия ${id}`]);
      }
    }
    return updated;
  });
}
