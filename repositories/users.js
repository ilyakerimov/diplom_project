import { query } from "../config/db.js";
import bcrypt from "bcryptjs";

export async function findUserByLogin(login) {
  const { rows } = await query(`SELECT id, login, email, password_hash, first_name, last_name, role, is_active, avatar_url, auth_stamp
    FROM "user" WHERE (LOWER(login) = LOWER($1) OR LOWER(email) = LOWER($1)) LIMIT 1`, [login]);
  return rows[0] || null;
}

export async function findUserById(id) {
  const { rows } = await query(`SELECT id, login, email, first_name, last_name, role, is_active, avatar_url, auth_stamp
    FROM "user" WHERE id = $1`, [id]);
  return rows[0] || null;
}

export async function createRegisteredUser({ login, email, password, firstName, lastName = "" }) {
  const passwordHash = await bcrypt.hash(password, 12);
  const { rows } = await query(`INSERT INTO "user" (login, email, password_hash, first_name, last_name, role)
    VALUES ($1, $2, $3, $4, $5, NULL)
    RETURNING id, login, email, first_name, last_name, role, is_active, avatar_url, auth_stamp`,
    [login, email || null, passwordHash, firstName, lastName]);
  return rows[0];
}

export async function listUsers() {
  const { rows } = await query(`SELECT id, login, email, first_name, last_name, role, is_active, created_at
    FROM "user" ORDER BY created_at DESC, id DESC`);
  return rows;
}
