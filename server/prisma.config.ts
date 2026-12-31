import "dotenv/config";
import { defineConfig } from "prisma/config";
import { z } from "zod";

import { databaseProviders, databaseUrlFor, resolveDatabaseUrl } from "./src/config/database.js";

const prismaEnvSchema = z.object({
  DATABASE_PROVIDER: z.enum(databaseProviders).default("pg"),
  DATABASE_URL: z.string().min(1).optional(),
});

const prismaEnv = prismaEnvSchema.parse(process.env);
const isSqlite = prismaEnv.DATABASE_PROVIDER === "sqlite";
const url = databaseUrlFor(prismaEnv.DATABASE_PROVIDER, prismaEnv.DATABASE_URL);
if (!(isSqlite ? /^file:.+/ : /^postgres(ql)?:\/\//).test(url))
  throw new Error("DATABASE_URL must match DATABASE_PROVIDER");

export default defineConfig({
  schema: isSqlite ? "prisma-sqlite/schema.prisma" : "prisma/schema.prisma",
  datasource: {
    url: resolveDatabaseUrl(prismaEnv.DATABASE_PROVIDER, url),
  },
  migrations: {
    path: isSqlite ? "prisma-sqlite/migrations" : "prisma/migrations",
  },
});
