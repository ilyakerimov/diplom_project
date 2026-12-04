import { createCourse, createTopic, createTopicFile, deleteCourse, deleteTopic, deleteTopicFile, listCourses, updateTopic } from "../repositories/courses.js";
import { assertPublicHttpUrl, HttpError } from "../utils/http.js";

export async function getCourses(req, res) { res.json({ items: await listCourses() }); }
export async function postCourse(req, res) { res.status(201).json({ item: await createCourse(req.body) }); }
export async function postTopic(req, res) { res.status(201).json({ item: await createTopic(req.body) }); }
export async function patchTopic(req, res) { const item = await updateTopic(req.params.id, req.body); if (!item) throw new HttpError(404, "Тема не найдена"); res.json({ item }); }
export async function postTopicFile(req, res) {
  if (!req.body?.name || !req.body?.url) throw new HttpError(400, "Укажите название и ссылку на файл");
  req.body.url = assertPublicHttpUrl(req.body.url, "Ссылка на файл");
  const item = await createTopicFile(req.params.id, req.body);
  if (!item) throw new HttpError(404, "Тема не найдена");
  res.status(201).json({ item });
}
export async function removeTopicFile(req, res) {
  const removed = await deleteTopicFile(req.params.id);
  if (!removed) throw new HttpError(404, "Файл не найден");
  res.status(204).end();
}

export async function removeCourse(req, res) {
  try {
    const item = await deleteCourse(req.params.id);
    if (!item) throw new HttpError(404, "Курс не найден");
    res.json({ item });
  } catch (error) {
    if (error?.code === "23502") throw new HttpError(409, "У групп курс обязателен в базе. Сначала примените миграции.");
    if (error?.code === "23503") throw new HttpError(409, "Курс связан с другими записями и не может быть удалён");
    throw error;
  }
}

export async function removeTopic(req, res) {
  try {
    const item = await deleteTopic(req.params.id);
    if (!item) throw new HttpError(404, "Тема не найдена");
    res.json({ item });
  } catch (error) {
    if (error?.code === "23503") throw new HttpError(409, "Тема связана с другими записями и не может быть удалена");
    throw error;
  }
}
