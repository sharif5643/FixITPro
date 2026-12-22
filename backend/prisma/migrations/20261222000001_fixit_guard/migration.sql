-- FixIT Guard: remember addresses that attack the site, block them in steps (15 min, 1 h, 1 day,
-- 7 days) and never block an address a signed-in shop uses. Starts in watch mode (no row in
-- GuardSetting = WATCH). Additive only: four new tables, no existing data is touched.
CREATE TABLE "GuardIp" (
    "ip" TEXT NOT NULL,
    "isNetwork" BOOLEAN NOT NULL DEFAULT false,
    "level" INTEGER NOT NULL DEFAULT 0,
    "lastOffenseAt" TIMESTAMP(3) NOT NULL,
    "lastReason" TEXT NOT NULL,
    "lastPath" TEXT,
    "blockedUntil" TIMESTAMP(3),
    "enforced" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GuardIp_pkey" PRIMARY KEY ("ip")
);
CREATE INDEX "GuardIp_blockedUntil_idx" ON "GuardIp"("blockedUntil");
CREATE INDEX "GuardIp_lastOffenseAt_idx" ON "GuardIp"("lastOffenseAt");

CREATE TABLE "GuardEvent" (
    "id" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "path" TEXT,
    "action" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "until" TIMESTAMP(3),
    "tenantId" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GuardEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GuardEvent_createdAt_idx" ON "GuardEvent"("createdAt");
CREATE INDEX "GuardEvent_ip_createdAt_idx" ON "GuardEvent"("ip", "createdAt");

CREATE TABLE "GuardShopIp" (
    "ip" TEXT NOT NULL,
    "tenantId" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GuardShopIp_pkey" PRIMARY KEY ("ip")
);
CREATE INDEX "GuardShopIp_lastSeenAt_idx" ON "GuardShopIp"("lastSeenAt");

CREATE TABLE "GuardSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL DEFAULT 'WATCH',
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GuardSetting_pkey" PRIMARY KEY ("id")
);
