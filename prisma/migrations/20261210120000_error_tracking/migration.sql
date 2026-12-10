-- Error tracking: one row per kind of error, and its last few occurrences.
CREATE TABLE "error_groups" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "where" TEXT NOT NULL,
    "topFrame" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "hourStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hourCount" INTEGER NOT NULL DEFAULT 1,
    "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'open',
    "verdict" TEXT,
    "triage" JSONB,
    "triagedAt" TIMESTAMP(3),
    "emailedAt" TIMESTAMP(3),
    "regression" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "error_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "error_samples" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stack" TEXT,
    "userId" TEXT,
    "release" TEXT,
    "userAgent" TEXT,
    "statusCode" INTEGER,
    CONSTRAINT "error_samples_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "error_groups_fingerprint_key" ON "error_groups"("fingerprint");
CREATE INDEX "error_groups_status_verdict_idx" ON "error_groups"("status", "verdict");
CREATE INDEX "error_groups_lastSeen_idx" ON "error_groups"("lastSeen");
CREATE INDEX "error_samples_groupId_at_idx" ON "error_samples"("groupId", "at");

ALTER TABLE "error_samples" ADD CONSTRAINT "error_samples_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "error_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
