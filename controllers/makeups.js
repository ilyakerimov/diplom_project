import { cancelMakeup, completeMakeup, createMakeup, findMakeup, listMakeups, rescheduleMakeup, startMakeup, waiveMakeup } from "../repositories/makeups.js";
import { assertInterval } from "../utils/http.js";

export async function getMakeups(req, res) { res.json({ items: await listMakeups({ userId: req.auth.sub, role: req.auth.role, status: req.query.status }) }); }
export async function getMakeup(req, res) { const item = await findMakeup(req.params.id, req.auth); if (!item) return res.status(404).json({ error: "Отработка не найдена" }); res.json({ item }); }
export async function postMakeup(req, res) { assertInterval(req.body.startsAt, req.body.endsAt); res.status(201).json({ item: await createMakeup(req.body) }); }
export async function start(req, res) { res.json({ item: await startMakeup(req.params.id, req.auth) }); }
export async function complete(req, res) { res.json({ item: await completeMakeup(req.params.id, req.auth) }); }
export async function patch(req, res) {
  assertInterval(req.body.startsAt, req.body.endsAt);
  const item = await rescheduleMakeup(req.params.id, req.body, req.auth);
  if (!item) return res.status(404).json({ error: "Отработка не найдена или уже начата" });
  res.json({ item });
}
export async function cancel(req, res) { res.json({ item: await cancelMakeup(req.params.id, req.body.reason, req.auth.sub) }); }
export async function waive(req, res) { res.json({ item: await waiveMakeup(req.params.id, req.auth.sub) }); }
