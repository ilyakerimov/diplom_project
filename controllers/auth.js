import bcrypt from "bcryptjs";
import { createRegisteredUser, findUserById, findUserByLogin } from "../repositories/users.js";
import { clearAuthCookie, setAuthCookie, signToken } from "../middleware/auth.js";
import { HttpError } from "../utils/http.js";

const publicUser = (user) => ({
  id: user.id,
  login: user.login,
  email: user.email,
  firstName: user.first_name,
  lastName: user.last_name,
  role: user.role ? String(user.role).toLowerCase() : null,
  isActive: user.is_active,
  avatarUrl: user.avatar_url
});

const normalizeLogin = (value) => String(value || "").trim().toLowerCase();

export async function register(req, res) {
  const firstName = String(req.body.firstName || "").trim();
  const lastName = String(req.body.lastName || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const loginValue = normalizeLogin(req.body.login || email);
  const password = String(req.body.password || "");

  if (!firstName) throw new HttpError(400, "Укажите имя и фамилию");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Укажите корректный email");
  if (!loginValue) throw new HttpError(400, "Укажите логин");
  if (password.length < 8) throw new HttpError(400, "Пароль должен содержать минимум 8 символов");

  const user = await createRegisteredUser({ login: loginValue, email, password, firstName, lastName });
  setAuthCookie(res, signToken({ ...user, role: null }));
  res.status(201).json({ user: publicUser(user) });
}

export async function login(req, res) {
  const { login: loginValue, password } = req.body;
  const user = await findUserByLogin(loginValue);
  if (!user || !user.is_active || !(await bcrypt.compare(password, user.password_hash))) throw new HttpError(401, "Неверный логин или пароль");
  const role = user.role ? String(user.role).toLowerCase() : null;
  setAuthCookie(res, signToken({ ...user, role }));
  res.json({ user: publicUser(user) });
}

export async function me(req, res) {
  const user = await findUserById(req.auth.sub);
  if (!user || !user.is_active) throw new HttpError(401, "Пользователь недоступен");
  res.json({ user: publicUser(user) });
}

export function logout(req, res) { clearAuthCookie(res); res.status(204).end(); }
