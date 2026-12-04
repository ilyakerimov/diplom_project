import "dotenv/config";

const requiredInProduction = ["DATABASE_URL", "JWT_SECRET"];
if (process.env.NODE_ENV === "production") {
  const missing = requiredInProduction.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
}

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || "development",
  databaseUrl: process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/school_db",
  jwtSecret: process.env.JWT_SECRET || "local-development-secret-change-me",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "8h",
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
  cookieSecure: process.env.COOKIE_SECURE === "false" ? false : process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production"
};
