import { cancelSchedule as cancelScheduleRecord, createSchedule, findScheduleById, listSchedule, reschedule } from "../repositories/schedule.js";
import { assertInterval, assertPublicHttpUrl, HttpError } from "../utils/http.js";

function applyOnlineUrl(body) {
  if (body?.onlineUrl) body.onlineUrl = assertPublicHttpUrl(body.onlineUrl, "Ссылка на занятие");
}

export async function getSchedule(req, res) {
  const from = req.query.from ? new Date(req.query.from) : new Date(new Date().setHours(0, 0, 0, 0));
  const to = req.query.to ? new Date(req.query.to) : new Date(from.getTime() + 7 * 86400000);
  res.json({ items: await listSchedule({ from, to, userId: req.auth.sub, role: req.auth.role }) });
}

export async function getScheduleItem(req, res) {
  const item = await findScheduleById(req.params.id);
  if (!item) throw new HttpError(404, "Занятие не найдено");
  if (req.auth.role === "teacher" && String(item.teacher_id) !== String(req.auth.sub)) throw new HttpError(403, "Занятие недоступно");
  res.json({ item });
}

export async function postSchedule(req, res) { assertInterval(req.body.startsAt, req.body.endsAt); applyOnlineUrl(req.body); res.status(201).json({ item: await createSchedule(req.body) }); }
export async function patchSchedule(req, res) { assertInterval(req.body.startsAt, req.body.endsAt); applyOnlineUrl(req.body); const item = await reschedule(req.params.id, req.body, req.auth.sub); if (!item) throw new HttpError(404, "Занятие не найдено или уже завершено"); res.json({ item }); }

export async function cancelSchedule(req, res) {
  const item = await cancelScheduleRecord(req.params.id, req.body.reason, req.auth.sub);
  if (!item) throw new HttpError(404, "Занятие не найдено");
  res.json({ item });
}
