-- Buddy's look and loading style, on the account so every device matches. NULL = never chosen.
ALTER TABLE "users" ADD COLUMN "buddyLook" TEXT;
ALTER TABLE "users" ADD COLUMN "buddyLoading" TEXT;
