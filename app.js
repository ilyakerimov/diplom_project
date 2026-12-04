import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { env } from "./config/env.js";
import authRoutes from "./routes/auth.js";
import apiRoutes from "./routes/api.js";
import { errorHandler, notFound } from "./middleware/error.js";

export const app = express();
app.use(cors({ origin: env.frontendOrigin, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.get("/health", (req, res) => res.json({ ok: true, service: "inkcode-crm-api" }));
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }), authRoutes);
app.use("/api", apiRoutes);
app.use(notFound);
app.use(errorHandler);
