-- Extra-child fees per room type. All nullable and not backfilled: null keeps a legacy room's pricing unchanged.

-- AlterTable
ALTER TABLE `room` ADD COLUMN `free_child_count` TINYINT UNSIGNED NULL,
    ADD COLUMN `extra_child_nightly_rate` DECIMAL(10, 2) NULL,
    ADD COLUMN `extra_child_nightly_rate_egp` DECIMAL(10, 2) NULL;

-- AlterTable: ordered photo galleries for room types and upgrades
ALTER TABLE `assets` ADD COLUMN `room_id` VARCHAR(36) NULL,
    ADD COLUMN `addon_id` VARCHAR(36) NULL,
    ADD COLUMN `position` TINYINT UNSIGNED NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX `assets_room_id_idx` ON `assets`(`room_id`);
CREATE INDEX `assets_addon_id_idx` ON `assets`(`addon_id`);

-- AlterEnum: add ROOM_IMAGE and ADDON_IMAGE to AssetKind
ALTER TABLE `assets` MODIFY COLUMN `kind` ENUM('HOTEL_MAIN_IMAGE', 'HOTEL_GALLERY_IMAGE', 'TRIP_MAIN_IMAGE', 'TRIP_GALLERY_IMAGE', 'OFFER_IMAGE', 'GALLERY_IMAGE', 'PHOTO_GALLERY_IMAGE', 'DESTINATION_IMAGE', 'ROOM_IMAGE', 'ADDON_IMAGE') NOT NULL;

-- AddForeignKey
ALTER TABLE `assets` ADD CONSTRAINT `assets_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `room`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `assets` ADD CONSTRAINT `assets_addon_id_fkey` FOREIGN KEY (`addon_id`) REFERENCES `hotel_addons`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
