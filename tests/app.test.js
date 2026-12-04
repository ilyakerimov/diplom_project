import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../app.js";

async function withServer(callback) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
  try {
    return await callback(server.address().port);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("health endpoint responds without database access", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, service: "inkcode-crm-api" });
  });
});

test("protected API rejects requests without a session", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/dashboard`);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "Требуется авторизация");
  });
});

test("registration validates required fields before touching the database", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "Заполните обязательные поля: firstName, email, password");
  });
});

test("logout clears the session without requiring an active session", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/logout`, { method: "POST" });
    assert.equal(response.status, 204);
  });
});
