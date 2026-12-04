import { completeLesson, getLesson, saveAttendance, startLesson } from "../repositories/lessons.js";
import { HttpError } from "../utils/http.js";

export async function getLessonController(req, res) { const item = await getLesson(req.params.id, req.auth); if (!item) throw new HttpError(404, "Занятие не найдено"); res.json({ item }); }
export async function putAttendance(req, res) { res.json({ item: await saveAttendance(req.params.id, req.body.attendance || [], req.auth) }); }
export async function start(req, res) { res.json({ item: await startLesson(req.params.id, req.auth) }); }
export async function complete(req, res) { res.json({ item: await completeLesson(req.params.id, req.auth, req.body.topicId, req.body.note) }); }
