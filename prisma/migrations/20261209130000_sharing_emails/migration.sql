-- AlterTable
ALTER TABLE "share_grants" ADD COLUMN     "changedAt" TIMESTAMP(3),
ADD COLUMN     "firstChangedAt" TIMESTAMP(3),
ADD COLUMN     "inviteSentAt" TIMESTAMP(3),
ADD COLUMN     "lastSendError" TEXT,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3),
ADD COLUMN     "notifiedAt" TIMESTAMP(3),
ADD COLUMN     "notifiedSnapshot" JSONB,
ADD COLUMN     "sendAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sendingUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "remindedFor" JSONB,
ADD COLUMN     "timeZone" TEXT;


-- CreateIndex
CREATE INDEX "share_grants_changedAt_idx" ON "share_grants"("changedAt");

