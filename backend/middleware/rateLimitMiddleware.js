import rateLimit from "express-rate-limit";

// Configurable via env so load tests can raise it without a code change
// (server.js imports "dotenv/config" first, so .env is loaded by now).
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.AUTH_RATE_LIMIT_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many auth attempts, please try again later." },
});
