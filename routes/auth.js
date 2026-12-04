import { Router } from "express";
import { login, logout, me, register } from "../controllers/auth.js";
import { authenticate } from "../middleware/auth.js";
import { requireFields } from "../middleware/validate.js";
import { asyncHandler } from "../utils/http.js";

const router = Router();
router.post("/register", requireFields("firstName", "email", "password"), asyncHandler(register));
router.post("/login", requireFields("login", "password"), asyncHandler(login));
router.get("/me", authenticate, asyncHandler(me));
router.post("/logout", asyncHandler(logout));
export default router;
