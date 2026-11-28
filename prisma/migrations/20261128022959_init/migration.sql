-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'STAFF');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('WAITING', 'CALLED', 'SERVING', 'COMPLETED', 'SKIPPED', 'CANCELLED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'STAFF',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceType" (
    "id" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameNl" TEXT NOT NULL,
    "nameFr" TEXT NOT NULL,
    "descEn" TEXT NOT NULL,
    "descNl" TEXT NOT NULL,
    "descFr" TEXT NOT NULL,
    "defaultMinutes" INTEGER NOT NULL DEFAULT 8,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ServiceType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Counter" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CounterService" (
    "counterId" TEXT NOT NULL,
    "serviceTypeId" TEXT NOT NULL,

    CONSTRAINT "CounterService_pkey" PRIMARY KEY ("counterId","serviceTypeId")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "queueDate" DATE NOT NULL,
    "serviceTypeId" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'WAITING',
    "token" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "calledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "counterId" TEXT,
    "callCount" INTEGER NOT NULL DEFAULT 0,
    "transferCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpeningHour" (
    "dow" INTEGER NOT NULL,
    "opens" TEXT NOT NULL DEFAULT '09:00',
    "closes" TEXT NOT NULL DEFAULT '17:00',
    "closed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "OpeningHour_pkey" PRIMARY KEY ("dow")
);

-- CreateTable
CREATE TABLE "Setting" (
    "id" INTEGER NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/Brussels',
    "maxWaiting" INTEGER NOT NULL DEFAULT 40,
    "maxCalls" INTEGER NOT NULL DEFAULT 3,
    "displayTitle" TEXT NOT NULL DEFAULT 'Now serving',
    "displayNext" INTEGER NOT NULL DEFAULT 5,
    "announcement" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceType_prefix_key" ON "ServiceType"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "Counter_name_key" ON "Counter"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_token_key" ON "Ticket"("token");

-- CreateIndex
CREATE INDEX "Ticket_status_serviceTypeId_queuedAt_idx" ON "Ticket"("status", "serviceTypeId", "queuedAt");

-- CreateIndex
CREATE INDEX "Ticket_queueDate_idx" ON "Ticket"("queueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_prefix_queueDate_seq_key" ON "Ticket"("prefix", "queueDate", "seq");

-- AddForeignKey
ALTER TABLE "CounterService" ADD CONSTRAINT "CounterService_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "Counter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CounterService" ADD CONSTRAINT "CounterService_serviceTypeId_fkey" FOREIGN KEY ("serviceTypeId") REFERENCES "ServiceType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_serviceTypeId_fkey" FOREIGN KEY ("serviceTypeId") REFERENCES "ServiceType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "Counter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A ticket is in exactly the state its timestamps and counter say it is.
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_state_consistent" CHECK (
  ("status" = 'WAITING' AND "counterId" IS NULL) OR
  ("status" IN ('CALLED', 'SERVING') AND "counterId" IS NOT NULL AND "calledAt" IS NOT NULL) OR
  ("status" = 'COMPLETED' AND "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL) OR
  ("status" IN ('SKIPPED', 'CANCELLED'))
);
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_seq_positive" CHECK ("seq" >= 1 AND "callCount" >= 0 AND "transferCount" >= 0);
ALTER TABLE "ServiceType" ADD CONSTRAINT "ServiceType_values" CHECK ("prefix" ~ '^[A-Z]{1,2}$' AND "defaultMinutes" BETWEEN 1 AND 240);
ALTER TABLE "OpeningHour" ADD CONSTRAINT "OpeningHour_dow" CHECK ("dow" BETWEEN 0 AND 6);
