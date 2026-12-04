import bcrypt from "bcryptjs";
import { pool } from "../config/db.js";

const [login, password, firstName = "Администратор", lastName = ""] = process.argv.slice(2);
if (!login || !password) throw new Error("Usage: npm run create-admin -- admin login-password First Last");
const hash = await bcrypt.hash(password, 12);
await pool.query(`INSERT INTO "user" (login, email, password_hash, first_name, last_name, role)
  VALUES ($1,$1,$2,$3,$4,'admin') ON CONFLICT (login) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', is_active = true,
  auth_stamp = md5(("user".id)::text || clock_timestamp()::text || random()::text)`, [login, hash, firstName, lastName]);
console.log(`Admin ${login} is ready`);
await pool.end();
