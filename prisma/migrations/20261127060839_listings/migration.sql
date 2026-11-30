-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ListingActor" AS ENUM ('OWNER', 'ADMIN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'LISTING_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE 'LISTING_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE 'LISTING_CHANGES_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE 'LISTING_REJECTED';
ALTER TYPE "NotificationType" ADD VALUE 'LISTING_ARCHIVED';

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "available_from" DATE NOT NULL,
    "lease_months" INTEGER NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_events" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_type" "ListingActor" NOT NULL,
    "from_status" "ListingStatus",
    "to_status" "ListingStatus" NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "listings_unit_id_idx" ON "listings"("unit_id");

-- CreateIndex
CREATE INDEX "listings_status_submitted_at_idx" ON "listings"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "listing_events_listing_id_created_at_idx" ON "listing_events"("listing_id", "created_at");

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-added (before this migration was ever applied): database-level guards.
-- zod and listing.service.js already enforce these; the database refuses bad
-- rows even if a future code path skips them. Prisma can't express CHECKs or
-- partial indexes and ignores them when diffing, so they don't cause schema drift.
ALTER TABLE "listings"
  ADD CONSTRAINT "listings_lease_months_check" CHECK ("lease_months" BETWEEN 1 AND 24),
  ADD CONSTRAINT "listings_title_check" CHECK (char_length(btrim("title")) BETWEEN 1 AND 80),
  ADD CONSTRAINT "listings_description_check" CHECK (char_length(btrim("description")) BETWEEN 1 AND 2000),
  -- A listing that is waiting for review always has the time it was submitted.
  ADD CONSTRAINT "listings_submitted_at_check" CHECK ("status" <> 'SUBMITTED' OR "submitted_at" IS NOT NULL);

-- One LIVE listing per unit (draft, submitted, changes requested, or approved).
-- Rejected and archived listings don't count, so a unit can be listed again later.
-- This is the backstop for the check in listing.service.js: two "create listing"
-- requests at the same moment can't both succeed.
CREATE UNIQUE INDEX "listings_one_live_per_unit_key" ON "listings"("unit_id")
  WHERE "status" IN ('DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED');

-- Returning a listing for changes always carries the admin's comment.
ALTER TABLE "listing_events"
  ADD CONSTRAINT "listing_events_changes_comment_check"
  CHECK ("to_status" <> 'CHANGES_REQUESTED' OR char_length(btrim(coalesce("comment", ''))) > 0);
