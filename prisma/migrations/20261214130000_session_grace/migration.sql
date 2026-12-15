-- Refresh-token grace: the token each session swapped last, accepted once within 30 s.
CREATE TABLE "session_rotations" (
    "sessionId" TEXT NOT NULL,
    "previousHash" TEXT NOT NULL,
    "rotatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "session_rotations_pkey" PRIMARY KEY ("sessionId")
);

ALTER TABLE "session_rotations" ADD CONSTRAINT "session_rotations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
