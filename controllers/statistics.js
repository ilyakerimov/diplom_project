import { getStatistics } from "../repositories/statistics.js";
import { HttpError } from "../utils/http.js";

export async function getStats(req, res) {
  const to = req.query.to ? new Date(req.query.to) : new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(to.getTime() - 30 * 86400000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    throw new HttpError(400, "Укажите корректный период");
  }
  let teacherId = null;
  if (req.query.teacherId != null && String(req.query.teacherId).trim() !== "") {
    if (req.auth.role !== "admin") throw new HttpError(403, "Фильтр по преподавателю доступен только администратору");
    const parsed = Number(req.query.teacherId);
    if (!Number.isInteger(parsed) || parsed <= 0) throw new HttpError(400, "Укажите преподавателя");
    teacherId = parsed;
  }
  res.json(await getStatistics({ userId: req.auth.sub, role: req.auth.role, from, to, teacherId }));
}
