CREATE UNIQUE INDEX "user_info_active_phone" ON "user_info" ("telephone") WHERE "deleted_at" IS NULL;
