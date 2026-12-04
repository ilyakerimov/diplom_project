import { query } from "../config/db.js";
import { HttpError } from "../utils/http.js";

function teacherScope(auth, studentAlias = "st") {
  if (auth?.role !== "teacher") return { sql: "", params: [] };
  return {
    sql: `AND (
      EXISTS (
        SELECT 1 FROM groups_students access_gs
        JOIN groups_teachers access_gt ON access_gt.group_id = access_gs.group_id AND access_gt.is_active = true
        WHERE access_gs.student_id = ${studentAlias}.id AND access_gs.is_active = true AND access_gt.teacher_id = $2
      )
      OR EXISTS (
        SELECT 1 FROM schedules access_s
        JOIN groups_students access_gs2 ON access_gs2.group_id = access_s.group_id AND access_gs2.student_id = ${studentAlias}.id AND access_gs2.is_active = true
        WHERE access_s.teacher_id = $2
      )
      OR EXISTS (
        SELECT 1 FROM makeups access_m
        WHERE access_m.student_id = ${studentAlias}.id AND access_m.teacher_id = $2
      )
    )`,
    params: [auth.sub],
  };
}

let balanceColumnSet;

async function balanceColumns() {
  if (balanceColumnSet) return balanceColumnSet;
  const { rows } = await query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'balance_transactions'`);
  balanceColumnSet = new Set(rows.map((row) => row.column_name));
  return balanceColumnSet;
}

async function listBalanceTransactions(studentId, limit = 50) {
  const columns = await balanceColumns();
  const kindSql = columns.has("type")
    ? "COALESCE(NULLIF(kind, ''), NULLIF(type, ''), 'operation')"
    : "kind";
  // Older rows stored the student card id in user_id and the operation in type, with student_id empty.
  const legacySql = columns.has("user_id") ? "OR (student_id IS NULL AND user_id = $1)" : "";
  const { rows } = await query(
    `SELECT id, amount, ${kindSql} AS kind, description, created_at
     FROM balance_transactions
     WHERE student_id = $1 ${legacySql}
     ORDER BY created_at DESC
     LIMIT $2`,
    [studentId, limit]
  );
  return rows.map((row) => ({ ...row, amount: Number(row.amount || 0) }));
}

export async function getStudent(id, auth) {
  const scope = teacherScope(auth);
  const student = (await query(`SELECT st.id, st.first_name, st.last_name,
      COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Студент #' || st.id::text) AS display_name,
      st.email, st.phone, st.balance, st.is_active, st.created_at, st.user_id
    FROM students_info st
    WHERE st.id = $1 ${scope.sql}`, [id, ...scope.params])).rows[0];
  if (!student) return null;

  const groups = (await query(`SELECT g.id, g.name, g.code, c.name AS course_name
    FROM groups_students gs JOIN groups g ON g.id = gs.group_id
    LEFT JOIN courses c ON c.id = g.course_id
    WHERE gs.student_id = $1 AND gs.is_active = true
    ${auth?.role === "teacher" ? `AND (
      EXISTS (SELECT 1 FROM groups_teachers gt WHERE gt.group_id = g.id AND gt.teacher_id = $2 AND gt.is_active = true)
      OR EXISTS (SELECT 1 FROM schedules s WHERE s.group_id = g.id AND s.teacher_id = $2)
      OR EXISTS (SELECT 1 FROM makeups m WHERE m.group_id = g.id AND m.student_id = $1 AND m.teacher_id = $2)
    )` : ""}
    ORDER BY g.name`, auth?.role === "teacher" ? [id, auth.sub] : [id])).rows;
  const attendance = (await query(`SELECT s.id AS schedule_id, s.starts_at, s.status AS lesson_status,
      g.name AS group_name, COALESCE(la.status, 'unmarked') AS attendance_status,
      la.rating, la.comment
    FROM schedules s JOIN groups g ON g.id = s.group_id
    LEFT JOIN lesson_attendance la ON la.schedule_id = s.id AND la.student_id = $1
    WHERE EXISTS (SELECT 1 FROM groups_students gs WHERE gs.group_id = s.group_id AND gs.student_id = $1 AND gs.is_active = true)
    ${auth?.role === "teacher" ? `AND (
      s.teacher_id = $2
      OR EXISTS (SELECT 1 FROM groups_teachers gt WHERE gt.group_id = s.group_id AND gt.teacher_id = $2 AND gt.is_active = true)
    )` : ""}
    ORDER BY s.starts_at DESC LIMIT 20`, auth?.role === "teacher" ? [id, auth.sub] : [id])).rows;
  if (auth?.role === "admin") {
    const account = student.user_id
      ? (await query(`SELECT u.id, u.login, u.email FROM "user" u WHERE u.id = $1`, [student.user_id])).rows[0] || null
      : null;
    student.account = account && /^student\.[a-z0-9]+\.[a-z0-9]+$/i.test(account.login) ? null : account;
  } else {
    delete student.user_id;
  }
  const transactions = auth?.role === "teacher"
    ? (await query(`SELECT bt.id, bt.amount, bt.kind, bt.description, bt.created_at
      FROM balance_transactions bt
      WHERE bt.student_id = $1 AND (
        EXISTS (SELECT 1 FROM schedules s WHERE s.id = bt.schedule_id AND s.teacher_id = $2)
        OR EXISTS (SELECT 1 FROM makeups m WHERE m.id = bt.makeup_id AND m.teacher_id = $2)
      )
      ORDER BY bt.created_at DESC LIMIT 30`, [id, auth.sub])).rows.map((row) => ({ ...row, amount: Number(row.amount || 0) }))
    : await listBalanceTransactions(id, 30);
  return { ...student, groups, attendance, transactions };
}

function packLesson(row) {
  if (!row) return null;
  return {
    id: row.id,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    status: row.status,
    lesson_type: row.lesson_type,
    group_name: row.group_name,
    group_code: row.group_code,
    course_name: row.course_name,
    teacher_name: row.teacher_name,
    topic_name: row.topic_name,
    online_url: row.online_url || null
  };
}

export async function getStudentCabinet(userId) {
  const student = (await query(`SELECT st.id, st.first_name, st.last_name, st.email, st.phone, st.balance, st.is_active,
      COALESCE(NULLIF(TRIM(CONCAT_WS(' ', st.first_name, st.last_name)), ''), 'Ученик') AS display_name
    FROM students_info st WHERE st.user_id = $1`, [userId])).rows[0];
  if (!student || student.is_active === false) return null;
  const studentId = student.id;
  const [groups, upcoming, makeups, attendance, stats, topics, doneTopics, transactions, teacher] = await Promise.all([
    query(`SELECT g.id, g.name, g.code, c.name AS course_name
      FROM groups_students gs JOIN groups g ON g.id = gs.group_id LEFT JOIN courses c ON c.id = g.course_id
      WHERE gs.student_id = $1 AND gs.is_active = true ORDER BY g.name`, [studentId]),
    query(`SELECT s.id, s.starts_at, s.ends_at, s.status, 'group' AS lesson_type, s.online_url,
        g.name AS group_name, g.code AS group_code, c.name AS course_name,
        CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name,
        COALESCE(t.title, 'Занятие') AS topic_name
      FROM schedules s
      JOIN groups_students gs ON gs.group_id = s.group_id AND gs.student_id = $1 AND gs.is_active = true
      JOIN groups g ON g.id = s.group_id
      LEFT JOIN courses c ON c.id = g.course_id
      LEFT JOIN topics t ON t.id = COALESCE(s.completed_topic_id, s.topic_id)
      LEFT JOIN "user" u ON u.id = s.teacher_id
      WHERE s.status <> 'cancelled' AND s.starts_at >= date_trunc('week', NOW()) - interval '1 day'
        AND s.starts_at < NOW() + interval '21 days'
      ORDER BY s.starts_at`, [studentId]),
    query(`SELECT m.id, m.starts_at, m.ends_at, m.status, m.reason, m.comment,
        COALESCE(g.name, 'Индивидуальная отработка') AS group_name, g.code AS group_code, c.name AS course_name,
        CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name
      FROM makeups m JOIN "user" u ON u.id = m.teacher_id
      LEFT JOIN groups g ON g.id = m.group_id LEFT JOIN courses c ON c.id = g.course_id
      WHERE m.student_id = $1 AND m.status <> 'cancelled'
      ORDER BY m.starts_at NULLS LAST, m.created_at DESC LIMIT 30`, [studentId]),
    query(`SELECT s.starts_at, s.ends_at, COALESCE(t.title, g.name, 'Занятие') AS title, g.name AS group_name,
        c.name AS course_name, CONCAT_WS(' ', u.first_name, u.last_name) AS teacher_name, la.status, la.rating,
        tf.file_url, tf.name AS file_name
      FROM lesson_attendance la
      JOIN schedules s ON s.id = la.schedule_id
      JOIN groups g ON g.id = s.group_id
      LEFT JOIN courses c ON c.id = g.course_id
      LEFT JOIN topics t ON t.id = COALESCE(s.completed_topic_id, s.topic_id)
      LEFT JOIN "user" u ON u.id = s.teacher_id
      LEFT JOIN LATERAL (
        SELECT name, file_url FROM topic_files WHERE topic_id = COALESCE(s.completed_topic_id, s.topic_id) ORDER BY id LIMIT 1
      ) tf ON true
      WHERE la.student_id = $1 AND la.status <> 'unmarked'
      ORDER BY s.starts_at DESC LIMIT 40`, [studentId]),
    query(`SELECT
        COUNT(*) FILTER (WHERE status IN ('present','late'))::int AS attended,
        COUNT(*) FILTER (WHERE status IN ('absent','excused'))::int AS missed,
        COUNT(*) FILTER (WHERE status <> 'unmarked')::int AS marked,
        (SELECT COUNT(*)::int FROM makeups WHERE student_id = $1 AND status IN ('planned','in_progress')) AS open_makeups
      FROM lesson_attendance WHERE student_id = $1`, [studentId]),
    query(`SELECT COUNT(DISTINCT t.id)::int AS total
      FROM groups_students gs JOIN groups g ON g.id = gs.group_id JOIN topics t ON t.course_id = g.course_id AND t.is_active = true
      WHERE gs.student_id = $1 AND gs.is_active = true`, [studentId]),
    query(`SELECT COUNT(DISTINCT s.completed_topic_id)::int AS done
      FROM schedules s JOIN groups_students gs ON gs.group_id = s.group_id AND gs.student_id = $1 AND gs.is_active = true
      WHERE s.status = 'completed' AND s.completed_topic_id IS NOT NULL`, [studentId]),
    listBalanceTransactions(studentId, 50),
    query(`SELECT u.id, NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name
      FROM groups_students gs
      JOIN groups_teachers gt ON gt.group_id = gs.group_id AND gt.is_active = true
      JOIN "user" u ON u.id = gt.teacher_id AND u.role = 'teacher' AND u.is_active = true
      WHERE gs.student_id = $1 AND gs.is_active = true
      ORDER BY gt.is_primary DESC, u.id
      LIMIT 1`, [studentId])
  ]);
  const lessons = upcoming.rows.map(packLesson);
  const makeupLessons = makeups.rows.filter((item) => item.starts_at && ["planned", "in_progress"].includes(item.status)).map((item) => packLesson({
    ...item,
    id: `makeup-${item.id}`,
    lesson_type: "makeup",
    topic_name: item.reason || "Отработка",
    online_url: null
  }));
  const nextPool = [...lessons, ...makeupLessons]
    .filter((item) => item.ends_at && new Date(item.ends_at).getTime() > Date.now() && !["completed", "cancelled"].includes(item.status))
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const marked = Number(stats.rows[0]?.marked || 0);
  const attended = Number(stats.rows[0]?.attended || 0);
  const topicsTotal = Number(topics.rows[0]?.total || 0);
  const topicsDone = Math.min(topicsTotal, Number(doneTopics.rows[0]?.done || 0));
  return {
    student: {
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
      displayName: student.display_name,
      balance: student.balance,
      groups: groups.rows
    },
    stats: {
      attendancePercent: marked ? Math.round((attended / marked) * 100) : null,
      attended,
      missed: Number(stats.rows[0]?.missed || 0),
      marked,
      openMakeups: Number(stats.rows[0]?.open_makeups || 0),
      topicsDone,
      topicsTotal
    },
    nextLesson: nextPool[0] || null,
    lessons: [...lessons, ...makeupLessons].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)),
    attendance: attendance.rows,
    makeups: makeups.rows,
    transactions,
    teacher: teacher.rows[0] || null
  };
}

export async function assertChatUser(id, role) {
  const expectedRole = role === "admin" ? "teacher" : "admin";
  const user = (await query(`SELECT id, login, email, first_name, last_name, role, is_active
    FROM "user" WHERE id = $1 AND role = $2 AND is_active = true`, [id, expectedRole])).rows[0];
  if (!user) throw new HttpError(404, "Пользователь для переписки не найден");
  return user;
}
