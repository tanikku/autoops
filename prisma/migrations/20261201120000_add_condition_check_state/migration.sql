-- AlterTable
ALTER TABLE "RunHistory" ADD COLUMN     "conditionState" TEXT;

-- AlterTable
ALTER TABLE "WebsiteSource" ADD COLUMN     "conditionCheckState" TEXT,
ADD COLUMN     "conditionCheckedAt" TIMESTAMP(3),
ADD COLUMN     "conditionCheckedHash" TEXT;
