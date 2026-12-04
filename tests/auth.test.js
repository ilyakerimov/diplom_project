import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { requireRole, sessionMatches, signToken } from "../middleware/auth.js";

test("signToken binds the session to the account stamp", () => {
  const token = signToken({ id: 7, role: "teacher", auth_stamp: "stamp-a" });
  const payload = jwt.verify(token, env.jwtSecret);
  assert.equal(payload.sub, 7);
  assert.equal(payload.role, "teacher");
  assert.equal(payload.stamp, "stamp-a");
});

test("sessionMatches rejects a cookie after the account stamp changes", () => {
  const user = { is_active: true, auth_stamp: "current-stamp" };
  assert.equal(sessionMatches({ stamp: "current-stamp" }, user), true);
  assert.equal(sessionMatches({ stamp: "old-stamp" }, user), false);
  assert.equal(sessionMatches({}, user), false);
  assert.equal(sessionMatches({ stamp: "current-stamp" }, { ...user, is_active: false }), false);
});

test("requireRole rejects a teacher in an admin route", () => {
  let status = 200;
  let error;
  requireRole("admin")({ auth: { role: "teacher" } }, { }, (value) => { error = value; status = value.status; });
  assert.equal(status, 403);
  assert.equal(error.message, "Недостаточно прав");
});

test("requireRole allows an admin to conduct a makeup", () => {
  let status = 0;
  requireRole("admin", "teacher")({ auth: { role: "admin" } }, {}, (error) => { status = error?.status || 0; });
  assert.equal(status, 0);
});

test("requireRole rejects an ordinary account without a role", () => {
  let status = 200;
  requireRole("admin", "teacher")({ auth: { role: null } }, {}, (error) => { status = error.status; });
  assert.equal(status, 403);
});
