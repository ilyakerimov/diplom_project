CREATE TABLE IF NOT EXISTS "user" (
  id SERIAL PRIMARY KEY, login VARCHAR(120) NOT NULL UNIQUE, email VARCHAR(255) UNIQUE,
  password_hash TEXT NOT NULL, first_name VARCHAR(120) NOT NULL, last_name VARCHAR(120) NOT NULL DEFAULT '',
  role VARCHAR(20) NOT NULL DEFAULT 'teacher' CHECK (role IN ('admin','teacher')), is_active BOOLEAN NOT NULL DEFAULT TRUE,
  avatar_url TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS courses (
  id SERIAL PRIMARY KEY, name VARCHAR(200) NOT NULL, description TEXT, is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS topics (
  id SERIAL PRIMARY KEY, course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE, title VARCHAR(255) NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS groups (
  id SERIAL PRIMARY KEY, name VARCHAR(200) NOT NULL, code VARCHAR(80) NOT NULL UNIQUE, course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')), price_per_lesson NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS students_info (
  id SERIAL PRIMARY KEY, first_name VARCHAR(120) NOT NULL, last_name VARCHAR(120) NOT NULL DEFAULT '', email VARCHAR(255), phone VARCHAR(60),
  balance NUMERIC(12,2) NOT NULL DEFAULT 0, is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS groups_students (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, student_id INTEGER NOT NULL REFERENCES students_info(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE, joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (group_id, student_id)
);
CREATE TABLE IF NOT EXISTS groups_teachers (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, teacher_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE, is_active BOOLEAN NOT NULL DEFAULT TRUE, PRIMARY KEY (group_id, teacher_id)
);
CREATE TABLE IF NOT EXISTS schedules (
  id SERIAL PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE RESTRICT, teacher_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL, completed_topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
  starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL, actual_started_at TIMESTAMPTZ, actual_ended_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled')),
  lesson_type VARCHAR(20) NOT NULL DEFAULT 'group' CHECK (lesson_type IN ('group','makeup')), online_url TEXT, teacher_note TEXT, cancelled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (ends_at > starts_at)
);
CREATE TABLE IF NOT EXISTS lesson_attendance (
  id SERIAL PRIMARY KEY, schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE, student_id INTEGER NOT NULL REFERENCES students_info(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL CHECK (status IN ('present','absent','excused','unmarked')), comment TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(schedule_id, student_id)
);
CREATE TABLE IF NOT EXISTS makeups (
  id SERIAL PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_info(id) ON DELETE RESTRICT, group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  teacher_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT, source_schedule_id INTEGER REFERENCES schedules(id) ON DELETE SET NULL,
  reason TEXT NOT NULL, starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL, actual_started_at TIMESTAMPTZ, actual_ended_at TIMESTAMPTZ,
  comment TEXT, status VARCHAR(20) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled','no_show')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), CHECK (ends_at > starts_at)
);
CREATE TABLE IF NOT EXISTS balance_transactions (
  id SERIAL PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students_info(id) ON DELETE RESTRICT, schedule_id INTEGER REFERENCES schedules(id) ON DELETE SET NULL,
  makeup_id INTEGER REFERENCES makeups(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL, kind VARCHAR(40) NOT NULL, description TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, schedule_id, kind)
);
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, title VARCHAR(200) NOT NULL,
  body TEXT, kind VARCHAR(40) NOT NULL DEFAULT 'info', is_read BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
