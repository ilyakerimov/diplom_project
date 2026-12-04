import { query } from "../config/db.js";

export async function insertNotification(db, userId, title, body, kind = "info") {
  if (!userId) return;
  await db.query(
    `INSERT INTO notifications (user_id, title, body, kind) VALUES ($1,$2,$3,$4)`,
    [userId, String(title || "Уведомление").slice(0, 200), body || null, kind]
  );
}

export async function notifyStudent(db, studentId, title, body) {
  const student = (await db.query(`SELECT user_id FROM students_info WHERE id = $1`, [studentId])).rows[0];
  await insertNotification(db, student?.user_id, title, body, "makeup");
}

export async function listNotifications(userId) {
  const [items, unread] = await Promise.all([
    query(`SELECT id, title, body, kind, is_read, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [userId]),
    query(`SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = false`, [userId])
  ]);
  return { items: items.rows, unreadCount: unread.rows[0]?.count || 0 };
}

export async function markNotificationsRead(userId) {
  await query(`UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false`, [userId]);
}
