-- Security approval catalog: admins can add, rename, reprice and delete
-- nationalities and airlines at runtime.
--   * The key columns become VARCHAR(64) instead of a fixed ENUM, so new
--     UPPER_SNAKE_CASE keys can be stored. MySQL keeps every existing value
--     when converting ENUM to VARCHAR, so keys and ids stay the same.
--   * name_ar / name_en are added and filled from the lists the frontend used
--     (src/modules/security-approval/catalog/default-catalog.ts).
--   * Every airline the frontend offered gets a record. A missing airline gets
--     price 0 (no extra fee). Existing prices and soft-deleted rows are kept.
--   * Nationalities without a record are NOT created here: their default prices
--     live in the frontend config. Run `npm run seed:security-approval` after
--     filling those prices (see README, "Security approval catalog").

-- ─── nationality_pricing ────────────────────────────────────────────────────

ALTER TABLE `nationality_pricing`
    MODIFY `nationality` VARCHAR(64) NOT NULL,
    ADD COLUMN `name_ar` VARCHAR(255) NOT NULL DEFAULT '',
    ADD COLUMN `name_en` VARCHAR(255) NOT NULL DEFAULT '';

CREATE TEMPORARY TABLE `tmp_default_nationalities` (
    `k` VARCHAR(64) NOT NULL,
    `ar` VARCHAR(255) NOT NULL,
    `en` VARCHAR(255) NOT NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `tmp_default_nationalities` (`k`, `ar`, `en`) VALUES
    ('PALESTINIAN', 'الفلسطيني', 'Palestinian'),
    ('PALESTINIAN_SYRIAN', 'الفلسطيني السوري', 'Palestinian (Syria)'),
    ('SYRIAN', 'السوري', 'Syrian'),
    ('LEBANESE', 'اللبناني', 'Lebanese'),
    ('IRAQI', 'العراقي', 'Iraqi'),
    ('IRAQ_DOCUMENT', 'وثيقة عراقية', 'Iraqi travel document'),
    ('LIBYAN', 'الليبي', 'Libyan'),
    ('YEMENI', 'اليمني', 'Yemeni'),
    ('AFRICAN', 'الأفريقي', 'African'),
    ('ASIAN', 'الآسيوي', 'Asian'),
    ('KAZAKHSTAN', 'الكازاخستاني', 'Kazakhstan'),
    ('UZBEKISTAN', 'الأوزبكستاني', 'Uzbekistan'),
    ('TURKMENISTAN', 'التركمانستاني', 'Turkmenistan'),
    ('KYRGYZSTAN', 'القيرغيزستاني', 'Kyrgyzstan'),
    ('TAJIKISTAN', 'الطاجيكستاني', 'Tajikistan'),
    ('SUDANESE', 'السوداني', 'Sudanese'),
    ('SAINT_KITTS_AND_NEVIS', 'سانت كيتس ونيفيس', 'Saint Kitts and Nevis'),
    ('DOMINICA', 'دومينيكا', 'Dominica');

UPDATE `nationality_pricing` n
JOIN `tmp_default_nationalities` d ON n.`nationality` = d.`k`
SET n.`name_ar` = d.`ar`, n.`name_en` = d.`en`;

DROP TEMPORARY TABLE `tmp_default_nationalities`;

-- Any key outside the list keeps a readable placeholder instead of ''.
UPDATE `nationality_pricing`
SET `name_ar` = `nationality`, `name_en` = `nationality`
WHERE `name_ar` = '' OR `name_en` = '';

ALTER TABLE `nationality_pricing`
    MODIFY `name_ar` VARCHAR(255) NOT NULL,
    MODIFY `name_en` VARCHAR(255) NOT NULL;

-- ─── airline_pricing ────────────────────────────────────────────────────────

ALTER TABLE `airline_pricing`
    MODIFY `airline` VARCHAR(64) NOT NULL,
    ADD COLUMN `name_ar` VARCHAR(255) NOT NULL DEFAULT '',
    ADD COLUMN `name_en` VARCHAR(255) NOT NULL DEFAULT '';

CREATE TEMPORARY TABLE `tmp_default_airlines` (
    `k` VARCHAR(64) NOT NULL,
    `ar` VARCHAR(255) NOT NULL,
    `en` VARCHAR(255) NOT NULL,
    `pos` INT NOT NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `tmp_default_airlines` (`k`, `ar`, `en`, `pos`) VALUES
    ('QATAR_AIRWAYS', 'الخطوط الجوية القطرية', 'Qatar Airways', 1),
    ('EMIRATES', 'طيران الإمارات', 'Emirates', 2),
    ('AEGEAN', 'طيران إيجة', 'Aegean Airlines', 3),
    ('TURKISH_AIRLINES', 'الخطوط الجوية التركية', 'Turkish Airlines', 4),
    ('OMAN_AIR', 'الطيران العماني', 'Oman Air', 5),
    ('SAUDIA', 'الخطوط السعودية', 'Saudia', 6),
    ('ETIHAD', 'الاتحاد للطيران', 'Etihad Airways', 7),
    ('AIR_ARABIA', 'العربية للطيران', 'Air Arabia', 8),
    ('ROYAL_JORDANIAN', 'الملكية الأردنية', 'Royal Jordanian', 9),
    ('ROYAL_AIR_MAROC', 'الخطوط الملكية المغربية', 'Royal Air Maroc', 10),
    ('AIR_ALGERIE', 'الخطوط الجوية الجزائرية', 'Air Algerie', 11),
    ('NILE_AIR', 'طيران النيل', 'Nile Air', 12),
    ('AIR_CAIRO', 'إير كايرو', 'Air Cairo', 13),
    ('EGYPTAIR', 'مصر للطيران', 'EgyptAir', 14),
    ('OTHER', 'أخرى', 'Other', 15);

UPDATE `airline_pricing` a
JOIN `tmp_default_airlines` d ON a.`airline` = d.`k`
SET a.`name_ar` = d.`ar`, a.`name_en` = d.`en`;

UPDATE `airline_pricing`
SET `name_ar` = `airline`, `name_en` = `airline`
WHERE `name_ar` = '' OR `name_en` = '';

-- Missing airlines: price 0 = no extra fee. created_at is staggered by list
-- position so the catalog keeps the frontend's order (OTHER last).
INSERT INTO `airline_pricing`
    (`id`, `airline`, `name_ar`, `name_en`, `price`, `is_deleted`, `created_at`, `updated_at`)
SELECT UUID(), d.`k`, d.`ar`, d.`en`, 0, false,
       TIMESTAMPADD(MICROSECOND, d.`pos` * 1000, CURRENT_TIMESTAMP(3)), CURRENT_TIMESTAMP(3)
FROM `tmp_default_airlines` d
WHERE NOT EXISTS (
    SELECT 1 FROM `airline_pricing` a WHERE a.`airline` = d.`k`
);

DROP TEMPORARY TABLE `tmp_default_airlines`;

ALTER TABLE `airline_pricing`
    MODIFY `name_ar` VARCHAR(255) NOT NULL,
    MODIFY `name_en` VARCHAR(255) NOT NULL;
