-- Age-based child rules per room type. Existing rooms get no policy and empty lists, so their behaviour is unchanged.

-- AlterTable
ALTER TABLE `room` ADD COLUMN `child_fee_policy` JSON NULL,
    ADD COLUMN `child_age_slots` JSON NOT NULL DEFAULT (json_array()),
    ADD COLUMN `child_age_rates` JSON NOT NULL DEFAULT (json_array());
