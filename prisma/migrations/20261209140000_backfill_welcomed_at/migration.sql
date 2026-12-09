-- Accounts verified before the welcome email existed were already welcomed: never send them one
UPDATE "users" SET "welcomedAt" = "createdAt" WHERE "isEmailVerified" = true AND "welcomedAt" IS NULL;
