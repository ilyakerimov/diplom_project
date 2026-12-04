import { HttpError } from "../utils/http.js";

export const requireFields = (...fields) => (req, res, next) => {
  const missing = fields.filter((field) => req.body?.[field] === undefined || req.body?.[field] === "");
  if (missing.length) return next(new HttpError(400, `Заполните обязательные поля: ${missing.join(", ")}`));
  next();
};
