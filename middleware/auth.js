import { timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { HttpError } from "../utils/http.js";
import { findUserById } from "../repositories/users.js";

function stampsEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || left.length !== right.length) return false;
  return timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export function sessionMatches(payload, user) {
  if (!user?.is_active || !payload?.stamp || !user.auth_stamp) return false;
  return stampsEqual(String(payload.stamp), String(user.auth_stamp));
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role ?? null, stamp: user.auth_stamp },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

export function setAuthCookie(res, token) {
  res.cookie("ink_session", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    maxAge: 8 * 60 * 60 * 1000,
    path: "/"
  });
}

export function clearAuthCookie(res) {
  res.clearCookie("ink_session", { httpOnly: true, sameSite: "lax", secure: env.cookieSecure, path: "/" });
}

export async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  const token = req.cookies.ink_session || (header?.startsWith("Bearer ") ? header.slice(7) : null);
  if (!token) return next(new HttpError(401, "Требуется авторизация"));
  try {
    const tokenPayload = jwt.verify(token, env.jwtSecret);
    const user = await findUserById(tokenPayload.sub);
    if (!user || !user.is_active) return next(new HttpError(401, "Аккаунт отключён или больше не существует"));
    if (!sessionMatches(tokenPayload, user)) return next(new HttpError(401, "Сессия недействительна. Войдите снова"));
    const role = user.role ? String(user.role).toLowerCase() : null;
    if (role && !["admin", "teacher", "student"].includes(role)) return next(new HttpError(403, "Некорректная роль пользователя"));
    req.auth = { sub: user.id, role };
    next();
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(401, "Сессия истекла или недействительна"));
  }
}

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.auth || !roles.includes(req.auth.role)) return next(new HttpError(403, "Недостаточно прав"));
  next();
};
