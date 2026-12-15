-- Lifecycle emails already sent, so each goes once (or once a week).
CREATE TABLE "lifecycle_emails" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lifecycle_emails_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "lifecycle_emails_userId_kind_key_key" ON "lifecycle_emails"("userId", "kind", "key");
CREATE INDEX "lifecycle_emails_userId_sentAt_idx" ON "lifecycle_emails"("userId", "sentAt");
