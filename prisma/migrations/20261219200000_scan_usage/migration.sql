-- How many schedules each person scanned on each of their days (SCANS_PER_DAY, services/scanUsage.service.js).
CREATE TABLE "scan_usage" (
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "scan_usage_pkey" PRIMARY KEY ("userId", "day")
);

ALTER TABLE "scan_usage" ADD CONSTRAINT "scan_usage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
