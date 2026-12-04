export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

export const toInt = (value, fallback = null) => {
  const number = Number(value);
  return Number.isInteger(number) ? number : fallback;
};

export function assertInterval(startsAt, endsAt) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new HttpError(400, "Укажите корректный интервал времени");
}

export function assertPublicHttpUrl(value, label = "Ссылка") {
  let url;
  try { url = new URL(String(value || "").trim()); }
  catch { throw new HttpError(400, `${label} должна быть http или https`); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new HttpError(400, `${label} должна быть http или https`);
  return url.toString();
}
