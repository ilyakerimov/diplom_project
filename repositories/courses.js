import { query, withTransaction } from "../config/db.js";

export async function listCourses() {
  const { rows } = await query(`SELECT c.id, c.name, c.description, c.is_active,
    COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
      'id', t.id, 'name', t.title, 'position', t.order_index, 'isActive', t.is_active,
      'parentReport', t.parent_report,
      'files', COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT('id', tf.id, 'name', tf.name, 'url', tf.file_url, 'mimeType', tf.mime_type) ORDER BY tf.id) FROM topic_files tf WHERE tf.topic_id = t.id), '[]'::json)
    ) ORDER BY t.order_index, t.id) FILTER (WHERE t.id IS NOT NULL), '[]') AS topics
    FROM courses c LEFT JOIN topics t ON t.course_id = c.id GROUP BY c.id ORDER BY c.name`);
  return rows;
}

export async function createCourse(data) {
  const { rows } = await query(`INSERT INTO courses (name, description) VALUES ($1,$2) RETURNING *`, [data.name, data.description || null]);
  return rows[0];
}

export async function createTopic(data) {
  const { rows } = await query(`INSERT INTO topics (course_id, title, order_index, parent_report) VALUES ($1,$2,COALESCE($3, (SELECT COALESCE(MAX(order_index),0) + 1 FROM topics WHERE course_id = $1)),$4) RETURNING *`, [data.courseId, data.name, data.position ?? null, data.parentReport || null]);
  return rows[0];
}

export async function updateTopic(id, data) {
  const { rows } = await query(`UPDATE topics SET title = COALESCE($2, title), order_index = COALESCE($3, order_index), is_active = COALESCE($4, is_active), parent_report = COALESCE($5, parent_report) WHERE id = $1 RETURNING *`, [id, data.name || null, data.position ?? null, data.isActive ?? null, data.parentReport ?? null]);
  return rows[0] || null;
}

export async function createTopicFile(topicId, data) {
  const { rows } = await query(`INSERT INTO topic_files (topic_id, name, file_url, mime_type) SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM topics WHERE id = $1) RETURNING *`, [topicId, data.name, data.url, data.mimeType || null]);
  return rows[0] || null;
}

export async function deleteTopicFile(id) {
  const { rowCount } = await query(`DELETE FROM topic_files WHERE id = $1`, [id]);
  return rowCount > 0;
}

export async function deleteCourse(id) {
  return withTransaction(async (client) => {
    const course = (await client.query(`SELECT id, name FROM courses WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!course) return null;
    const detachedGroups = (await client.query(`SELECT COUNT(*)::int AS count FROM groups WHERE course_id = $1`, [id])).rows[0].count;
    await client.query(`UPDATE groups SET current_topic_id = NULL, updated_at = NOW()
      WHERE current_topic_id IN (SELECT id FROM topics WHERE course_id = $1)`, [id]);
    await client.query(`UPDATE schedules SET topic_id = NULL
      WHERE topic_id IN (SELECT id FROM topics WHERE course_id = $1)`, [id]);
    await client.query(`UPDATE schedules SET completed_topic_id = NULL
      WHERE completed_topic_id IN (SELECT id FROM topics WHERE course_id = $1)`, [id]);
    await client.query(`UPDATE groups SET course_id = NULL, updated_at = NOW() WHERE course_id = $1`, [id]);
    await client.query(`DELETE FROM courses WHERE id = $1`, [id]);
    return { id: course.id, name: course.name, detachedGroups };
  });
}

export async function deleteTopic(id) {
  return withTransaction(async (client) => {
    const topic = (await client.query(`SELECT id, title, course_id FROM topics WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!topic) return null;
    await client.query(`UPDATE groups SET current_topic_id = NULL, updated_at = NOW() WHERE current_topic_id = $1`, [id]);
    await client.query(`UPDATE schedules SET topic_id = NULL WHERE topic_id = $1`, [id]);
    await client.query(`UPDATE schedules SET completed_topic_id = NULL WHERE completed_topic_id = $1`, [id]);
    await client.query(`DELETE FROM topics WHERE id = $1`, [id]);
    return { id: topic.id, name: topic.title, courseId: topic.course_id };
  });
}
