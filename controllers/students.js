import { getStudent, getStudentCabinet } from "../repositories/students.js";
import { HttpError } from "../utils/http.js";

export async function getStudentController(req, res) {
  const item = await getStudent(req.params.id, req.auth);
  if (!item) throw new HttpError(404, "Ученик не найден или недоступен");
  res.json({ item });
}

export async function getCabinet(req, res) {
  const cabinet = await getStudentCabinet(req.auth.sub);
  if (!cabinet) throw new HttpError(404, "К этому аккаунту ещё не привязана карточка ученика");
  res.json(cabinet);
}
