
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "./env.js";

const { Pool } = pg;

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const caPath = path.resolve(currentDir, "../certificates/ca.pem");

const ssl = env.nodeEnv === "production"
    ? {
        ca: fs.readFileSync(caPath, "utf8"),
        rejectUnauthorized: true
    }
    : false;

export const pool = new Pool({
    connectionString: env.databaseUrl,
    ssl,
    max: 15,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000
});

pool.on("connect", () => {
    console.log("PostgreSQL: соединение установлено");
});

pool.on("error", (error) => {
    console.error("PostgreSQL: ошибка соединения:", error.message);
});

export const query = (text, params) => {
    return pool.query(text, params);
};

export async function withTransaction(callback) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        const result = await callback(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            console.error("Ошибка отката транзакции:", rollbackError.message);
        }

        throw error;
    } finally {
        client.release();
    }
}
