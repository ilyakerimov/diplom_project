import { createGroup, findGroup, getGroupStats, listGroups, setGroupStudent, setGroupTeacher, updateGroup } from "../repositories/groups.js";
import { assertPublicHttpUrl, HttpError } from "../utils/http.js";

export async function getGroups(req, res) {
  const [items, stats] = await Promise.all([
    listGroups({ userId: req.auth.sub, role: req.auth.role }),
    getGroupStats({ userId: req.auth.sub, role: req.auth.role })
  ]);
  res.json({ items, stats });
}
export async function getGroup(req, res) {
  const item = await findGroup(req.params.id, { userId: req.auth.sub, role: req.auth.role });
  if (!item) throw new HttpError(404, "Группа не найдена");
  res.json({ item });
}
export async function postGroup(req, res) {
  if (req.auth.role !== "admin") throw new HttpError(403, "Только администратор может создавать группы");
  if (!Array.isArray(req.body.studentIds) || !req.body.studentIds.length) throw new HttpError(400, "Выберите хотя бы одного ученика");
  if (req.body.startsAt || req.body.endsAt) {
    if (!req.body.startsAt || !req.body.endsAt) throw new HttpError(400, "Укажите начало и конец занятия");
    const start = new Date(req.body.startsAt);
    const end = new Date(req.body.endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new HttpError(400, "Некорректное время занятия");
  }
  if (req.body?.onlineUrl) req.body.onlineUrl = assertPublicHttpUrl(req.body.onlineUrl, "Ссылка на занятие");
  res.status(201).json({ item: await createGroup(req.body) });
}
export async function patchGroup(req, res) { res.json({ item: await updateGroup(req.params.id, req.body) }); }
export async function putStudent(req, res) {
  const price = req.body.pricePerLesson;
  const pricePerLesson = price === undefined || price === null || price === "" ? null : Number(price);
  if (pricePerLesson !== null && !Number.isFinite(pricePerLesson)) throw new HttpError(400, "Некорректная цена");
  res.json({ item: await setGroupStudent(req.params.id, req.body.studentId, req.body.isActive !== false, pricePerLesson) });
}
export async function putTeacher(req, res) { res.json({ item: await setGroupTeacher(req.params.id, req.body.teacherId, req.body.isActive !== false, Boolean(req.body.isPrimary)) }); }
