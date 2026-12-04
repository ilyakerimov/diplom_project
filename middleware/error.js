export function notFound(req, res) {
  res.status(404).json({ error: "Маршрут не найден" });
}

export function conflictMessage(error) {
  const name = String(error.constraint || "");
  if (name.includes("login") || name.includes("email")) return "Логин или email уже используется";
  if (name.includes("groups_code")) return "Код группы уже используется";
  if (name.includes("makeups_source")) return "Отработка для этого пропуска уже есть";
  if (name.includes("students_info_user")) return "Этот аккаунт уже привязан к ученику";
  return "Такая запись уже существует";
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error.status || (error.code === "23505" ? 409 : 500);
  const message = status === 500
    ? "Внутренняя ошибка сервера"
    : error.code === "23505"
      ? conflictMessage(error)
      : error.message;
  if (status === 500) console.error(error);
  res.status(status).json({ error: message, details: error.details || undefined });
}
