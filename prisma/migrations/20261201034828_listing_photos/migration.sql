-- CreateTable
CREATE TABLE "listing_photos" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "listing_photos_storage_key_key" ON "listing_photos"("storage_key");

-- CreateIndex
CREATE INDEX "listing_photos_listing_id_position_idx" ON "listing_photos"("listing_id", "position");

-- AddForeignKey
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules the database enforces even if the app has a bug (Prisma's schema file
-- can't express CHECK constraints, so they are written here by hand):
-- a photo is 1 byte to 5 MB, one of the three image types, and its position is not negative.
ALTER TABLE "listing_photos"
  ADD CONSTRAINT "listing_photos_byte_size_check" CHECK ("byte_size" BETWEEN 1 AND 5242880),
  ADD CONSTRAINT "listing_photos_content_type_check" CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD CONSTRAINT "listing_photos_position_check" CHECK ("position" >= 0);
