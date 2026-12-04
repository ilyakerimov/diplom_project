import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sortMigrationFiles } from "../migrations/order.js";

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

test("migration files apply in numeric order and keep both 011 scripts", () => {
  const files = fs.readdirSync(directory).filter((name) => /^\d+.*\.sql$/.test(name));
  const sorted = sortMigrationFiles(files);
  assert.deepEqual(sorted, [...files].sort((left, right) => {
    const leftNumber = Number(/^(\d+)/.exec(left)?.[1] || 0);
    const rightNumber = Number(/^(\d+)/.exec(right)?.[1] || 0);
    return leftNumber - rightNumber || left.localeCompare(right);
  }));
  assert.ok(sorted.includes("011_lesson_ratings_and_pending_makeups.sql"));
  assert.ok(sorted.includes("011_methodology.sql"));
  assert.ok(sorted.indexOf("011_lesson_ratings_and_pending_makeups.sql") < sorted.indexOf("011_methodology.sql"));
  assert.equal(sorted.at(-1), "017_auth_stamp.sql");
  assert.equal(new Set(sorted).size, sorted.length);
});
