import { query, withTransaction } from "../config/db.js";
import { HttpError } from "../utils/http.js";

const userSelect = `SELECT u.id, u.login, u.email, u.first_name, u.last_name,
  NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS display_name`;

export async function countUnread(auth) {
  const { rows } = await query(`SELECT COUNT(*)::int AS count FROM chat_messages WHERE recipient_id = $1 AND is_read = false`, [auth.sub]);
  return rows[0]?.count || 0;
}

const contactColumns = `${userSelect},
  (SELECT body FROM chat_messages m WHERE (m.sender_id = u.id AND m.recipient_id = $1) OR (m.sender_id = $1 AND m.recipient_id = u.id)
    ORDER BY m.created_at DESC LIMIT 1) AS last_message,
  (SELECT created_at FROM chat_messages m WHERE (m.sender_id = u.id AND m.recipient_id = $1) OR (m.sender_id = $1 AND m.recipient_id = u.id)
    ORDER BY m.created_at DESC LIMIT 1) AS last_message_at,
  (SELECT COUNT(*)::int FROM chat_messages m WHERE m.sender_id = u.id AND m.recipient_id = $1 AND m.is_read = false) AS unread_count`;

export async function studentTeacher(userId) {
  const { rows } = await query(`${userSelect}
    FROM students_info st
    JOIN groups_students gs ON gs.student_id = st.id AND gs.is_active = true
    JOIN groups_teachers gt ON gt.group_id = gs.group_id AND gt.is_active = true
    JOIN "user" u ON u.id = gt.teacher_id AND u.role = 'teacher' AND u.is_active = true
    WHERE st.user_id = $1 AND st.is_active = true
    ORDER BY gt.is_primary DESC, u.id
    LIMIT 1`, [userId]);
  return rows[0] || null;
}

function byLastMessage(left, right) {
  const leftTime = left.last_message_at ? new Date(left.last_message_at).getTime() : 0;
  const rightTime = right.last_message_at ? new Date(right.last_message_at).getTime() : 0;
  return rightTime - leftTime;
}

export async function listChatContacts(auth) {
  if (auth.role === "student") {
    const teacher = await studentTeacher(auth.sub);
    if (!teacher) return [];
    const { rows } = await query(`${contactColumns} FROM "user" u WHERE u.id = $2`, [auth.sub, teacher.id]);
    return rows;
  }
  if (auth.role === "admin") {
    const { rows } = await query(`${contactColumns}
      FROM "user" u WHERE u.role = 'teacher' AND u.is_active = true
      ORDER BY last_message_at DESC NULLS LAST, u.last_name, u.first_name`, [auth.sub]);
    return rows;
  }
  if (auth.role !== "teacher") return [];
  const [admins, students] = await Promise.all([
    query(`${contactColumns} FROM "user" u WHERE u.role = 'admin' AND u.is_active = true`, [auth.sub]),
    query(`${contactColumns}
      FROM "user" u
      WHERE u.role = 'student' AND u.is_active = true
        AND EXISTS (
          SELECT 1 FROM students_info st
          JOIN groups_students gs ON gs.student_id = st.id AND gs.is_active = true
          JOIN groups_teachers gt ON gt.group_id = gs.group_id AND gt.teacher_id = $1 AND gt.is_active = true
          WHERE st.user_id = u.id AND st.is_active = true
        )`, [auth.sub])
  ]);
  return [...admins.rows, ...students.rows].sort(byLastMessage);
}

async function ensureRecipient(client, auth, recipientId) {
  if (auth.role === "student") {
    const teacher = await studentTeacher(auth.sub);
    if (!teacher || String(teacher.id) !== String(recipientId)) throw new HttpError(404, "Чат доступен только с вашим преподавателем");
    return teacher;
  }
  if (auth.role === "admin") {
    const result = await client.query(`SELECT id, login, email, first_name, last_name, role, is_active
      FROM "user" WHERE id = $1 AND role = 'teacher' AND is_active = true`, [recipientId]);
    if (!result.rowCount) throw new HttpError(404, "Пользователь для переписки не найден");
    return result.rows[0];
  }
  if (auth.role === "teacher") {
    const admin = await client.query(`SELECT id, login, email, first_name, last_name, role, is_active
      FROM "user" WHERE id = $1 AND role = 'admin' AND is_active = true`, [recipientId]);
    if (admin.rowCount) return admin.rows[0];
    const student = await client.query(`SELECT u.id, u.login, u.email, u.first_name, u.last_name, u.role, u.is_active
      FROM "user" u
      WHERE u.id = $1 AND u.role = 'student' AND u.is_active = true
        AND EXISTS (
          SELECT 1 FROM students_info st
          JOIN groups_students gs ON gs.student_id = st.id AND gs.is_active = true
          JOIN groups_teachers gt ON gt.group_id = gs.group_id AND gt.teacher_id = $2 AND gt.is_active = true
          WHERE st.user_id = u.id AND st.is_active = true
        )`, [recipientId, auth.sub]);
    if (!student.rowCount) throw new HttpError(404, "Пользователь для переписки не найден");
    return student.rows[0];
  }
  throw new HttpError(404, "Пользователь для переписки не найден");
}

export async function listMessages(auth, recipientId) {
  const recipient = await ensureRecipient({ query }, auth, recipientId);
  const { rows } = await query(`SELECT m.id, m.sender_id, m.recipient_id, m.body, m.is_read, m.created_at,
      NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS sender_name
    FROM chat_messages m JOIN "user" u ON u.id = m.sender_id
    WHERE (m.sender_id = $1 AND m.recipient_id = $2) OR (m.sender_id = $2 AND m.recipient_id = $1)
    ORDER BY m.created_at ASC LIMIT 300`, [auth.sub, recipient.id]);
  await query(`UPDATE chat_messages SET is_read = true WHERE sender_id = $1 AND recipient_id = $2 AND is_read = false`, [recipient.id, auth.sub]);
  return { recipient, messages: rows };
}

export async function sendMessage(auth, recipientId, body) {
  const message = String(body || "").trim();
  if (!message) throw new HttpError(400, "Сообщение не может быть пустым");
  if (message.length > 4000) throw new HttpError(400, "Сообщение слишком длинное");
  const recipient = await ensureRecipient({ query }, auth, recipientId);
  return withTransaction(async (client) => {
    const { rows } = await client.query(`INSERT INTO chat_messages (sender_id, recipient_id, body)
      VALUES ($1,$2,$3) RETURNING id, sender_id, recipient_id, body, is_read, created_at`, [auth.sub, recipient.id, message]);
    await client.query(`INSERT INTO notifications (user_id, title, body, kind) VALUES ($1,$2,$3,'chat')`, [recipient.id, "Новое сообщение", message.slice(0, 180)]);
    return rows[0];
  });
}
