-- CreateEnum
CREATE TYPE "EmailImportStatus" AS ENUM ('PENDING', 'ADDED', 'DISMISSED');

-- CreateTable
CREATE TABLE "mail_inboxes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "confirmUrl" TEXT,
    "confirmCode" TEXT,
    "confirmAt" TIMESTAMP(3),
    "lastEmailAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mail_inboxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_imports" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resendEmailId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fromAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "reader" TEXT NOT NULL,
    "periodStart" TEXT,
    "periodEnd" TEXT,
    "shifts" JSONB NOT NULL,
    "status" "EmailImportStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mail_inboxes_userId_key" ON "mail_inboxes"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "mail_inboxes_token_key" ON "mail_inboxes"("token");

-- CreateIndex
CREATE UNIQUE INDEX "email_imports_resendEmailId_key" ON "email_imports"("resendEmailId");

-- CreateIndex
CREATE INDEX "email_imports_userId_status_idx" ON "email_imports"("userId", "status");

-- AddForeignKey
ALTER TABLE "mail_inboxes" ADD CONSTRAINT "mail_inboxes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_imports" ADD CONSTRAINT "email_imports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
