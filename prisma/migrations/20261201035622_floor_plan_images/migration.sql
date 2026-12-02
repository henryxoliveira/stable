-- AlterTable
ALTER TABLE "floor_plans" ADD COLUMN     "image_key" TEXT,
ADD COLUMN     "image_type" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "floor_plans_image_key_key" ON "floor_plans"("image_key");


-- Rules the database enforces even if the app has a bug (written by hand, since
-- Prisma's schema file can't express CHECK constraints): an image has both a key
-- and a type or neither, and the type is one of the three accepted image types.
ALTER TABLE "floor_plans"
  ADD CONSTRAINT "floor_plans_image_pair_check" CHECK (("image_key" IS NULL) = ("image_type" IS NULL)),
  ADD CONSTRAINT "floor_plans_image_type_check" CHECK ("image_type" IS NULL OR "image_type" IN ('image/jpeg', 'image/png', 'image/webp'));
