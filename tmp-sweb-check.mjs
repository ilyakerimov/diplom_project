import "dotenv/config";
import pg from "pg";

async function attempt(label, ssl) {
  const started = performance.now();
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl,
    connectionTimeoutMillis: 15000,
    max: 1,
  });
  pool.on("error", () => {});
  try {
    const client = await pool.connect();
    const connectMs = Math.round(performance.now() - started);
    const row = (await client.query("SELECT current_database() AS db, current_user AS login")).rows[0];
    const tables = (await client.query(`SELECT COUNT(*)::int AS tables FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows[0].tables;
    client.release();
    return { label, ok: true, connectMs, database: row.db, login: row.login, tables };
  } catch (error) {
    return {
      label,
      ok: false,
      ms: Math.round(performance.now() - started),
      code: error.code || "failed",
      message: String(error.message || "").slice(0, 160),
    };
  } finally {
    await pool.end().catch(() => {});
  }
}

const plain = await attempt("plain", false);
const secure = await attempt("ssl", { rejectUnauthorized: false });
console.log(JSON.stringify({ plain, secure }));
