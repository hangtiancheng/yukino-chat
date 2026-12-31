import "dotenv/config";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { databaseProviders, databaseUrlFor } from "./database.js";

const optionalText = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

export const envSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(8000),
    HOST: z.string().default("0.0.0.0"),
    DATABASE_PROVIDER: z.enum(databaseProviders).default("pg"),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().default("redis://localhost:6379"),
    JWT_SECRET: z
      .string()
      .trim()
      .min(32)
      .default(() => {
        if (process.env.NODE_ENV === "production") throw new Error("Set JWT_SECRET in production");
        return randomBytes(32).toString("hex");
      }),
    TRUST_PROXY: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    TOKEN_EXPIRE_HOURS: z.coerce.number().int().positive().max(8760).default(336),
    CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    STATIC_AVATAR_DIR: z.string().default("./static/avatars"),
    STATIC_FILE_DIR: z.string().default("./static/files"),
    STATIC_CHUNK_DIR: z.string().default("./static/chunks"),
    SENTRY_LOG_DIR: z.string().default("./logs"),
    AGENT_WS_MAX_MESSAGE_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(2147483647)
      .default(4 * 1024 * 1024),
    AGENT_IDLE_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(2147483647)
      .default(30 * 60 * 1000),
    AGENT_QUEUE_CAP: z.coerce.number().int().positive().max(2147483647).default(8),
    AGENT_INTERACTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(2147483647)
      .default(5 * 60 * 1000),
    YUKINO_CONFIG_PATH: optionalText,
    YUKINO_READONLY_MCP_TOOLS: z.string().default(""),
    YUKINO_AI_PROVIDER: optionalText,
    YUKINO_AI_PROTOCOL: z.enum(["", "anthropic", "openai", "openai-compat"]).default(""),
    YUKINO_AI_BASE_URL: z.union([z.literal(""), z.url({ protocol: /^https?$/u })]).default(""),
    YUKINO_AI_API_KEY: z.string().trim().default(""),
    YUKINO_AI_MODEL: z.string().trim().default(""),
    TURN_HOST: z.string().trim().default(""),
    TURN_SECRET: z.string().trim().default(""),
    TURN_PORT: z.coerce.number().int().min(1).max(65535).default(3478),
    TURN_TTL_SECONDS: z.coerce.number().int().positive().max(86400).default(86400),
  })
  .transform((value) => ({
    ...value,
    DATABASE_URL: databaseUrlFor(value.DATABASE_PROVIDER, value.DATABASE_URL),
  }))
  .refine(
    (value) =>
      value.DATABASE_PROVIDER === "sqlite"
        ? /^file:.+/.test(value.DATABASE_URL)
        : /^postgres(ql)?:\/\//.test(value.DATABASE_URL),
    { message: "DATABASE_URL must match DATABASE_PROVIDER", path: ["DATABASE_URL"] },
  );

export const env = envSchema.parse(process.env);
