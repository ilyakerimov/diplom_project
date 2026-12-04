import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "../config/db.js";
import { sortMigrationFiles } from "./order.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const files = sortMigrationFiles((await fs.readdir(root)).filter((name) => /^\d+.*\.sql$/.test(name)));
const client = await pool.connect();
let applied = 0;
try {
  await client.query("SELECT pg_advisory_lock(842015)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  for (const file of files) {
    const exists = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [file]);
    if (exists.rowCount) continue;
    await client.query("BEGIN");
    try {
      await client.query(await fs.readFile(path.join(root, file), "utf8"));
      await client.query("INSERT INTO schema_migrations(version) VALUES($1)", [file]);
      await client.query("COMMIT");
      applied += 1;
      console.log(`Applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      error.message = `${file}: ${error.message}`;
      throw error;
    }
  }
  console.log(applied ? `Готово: применено ${applied}` : `Готово: схема актуальна, файлов ${files.length}`);
} finally {
  await client.query("SELECT pg_advisory_unlock(842015)").catch(() => {});
  client.release();
  await pool.end();
}
