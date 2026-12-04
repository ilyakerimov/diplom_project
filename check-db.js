
import "dotenv/config";
import pg from "pg";

const { Pool } = pg;

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 5000,
});

try {
    const results = await Promise.all(
        Array.from({ length: 5 }, (_, index) =>
            pool.query("SELECT $1::int AS test, NOW() AS db_time", [index + 1])
        )
    );

    console.log("Подключение успешно!");

    results.forEach((result) => {
        console.log(result.rows[0]);
    });
} catch (error) {
    console.error("Ошибка подключения:", {
        message: error.message,
        code: error.code,
        detail: error.detail,
        cause: error.cause?.message,
    });

    process.exitCode = 1;
} finally {
    await pool.end();
}
