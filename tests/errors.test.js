import test from "node:test";
import assert from "node:assert/strict";
import { conflictMessage } from "../middleware/error.js";
import { assertPublicHttpUrl } from "../utils/http.js";

test("unique conflicts keep a message that matches the constraint", () => {
  assert.equal(conflictMessage({ constraint: "ux_user_login" }), "Логин или email уже используется");
  assert.equal(conflictMessage({ constraint: "user_email_key" }), "Логин или email уже используется");
  assert.equal(conflictMessage({ constraint: "ux_groups_code" }), "Код группы уже используется");
  assert.equal(conflictMessage({ constraint: "ux_makeups_source_student" }), "Отработка для этого пропуска уже есть");
  assert.equal(conflictMessage({ constraint: "ux_students_info_user" }), "Этот аккаунт уже привязан к ученику");
  assert.equal(conflictMessage({ constraint: "ux_groups_students_pair" }), "Такая запись уже существует");
});

test("public urls accept only http and https", () => {
  assert.equal(assertPublicHttpUrl("https://example.com/a"), "https://example.com/a");
  assert.throws(() => assertPublicHttpUrl("javascript:alert(1)"), /http или https/);
  assert.throws(() => assertPublicHttpUrl("not a url"), /http или https/);
});
