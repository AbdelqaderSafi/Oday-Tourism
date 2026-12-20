// Lists that used to live only in the frontend (lib/airport-config.ts) and in
// the old Prisma enums. They are used in three places:
//   1. the migration that backfills name_ar / name_en (copied into its SQL),
//   2. prisma/seed-security-approval.ts, which creates missing records,
//   3. legacy POST requests that send a known key without names.
// Admins manage the live list through the API; editing this file does not
// change records that already exist.

export type DefaultNationality = {
  key: string;
  name_ar: string;
  name_en: string;
  // Prices the frontend showed when no record existed. null = unknown here:
  // the seed script will not create the record until a price is filled in.
  default_price_24h: string | null;
  default_price_72h: string | null;
};

export type DefaultAirline = {
  key: string;
  name_ar: string;
  name_en: string;
};

// Fill the two prices from the frontend's lib/airport-config.ts, as strings in
// USD ('100.50'; '0' = that processing time is not offered). Only used to
// create a nationality that has no saved record yet.
const nationality = (
  key: string,
  name_ar: string,
  name_en: string,
  default_price_24h: string | null = null,
  default_price_72h: string | null = null,
): DefaultNationality => ({
  key,
  name_ar,
  name_en,
  default_price_24h,
  default_price_72h,
});

export const DEFAULT_NATIONALITIES: DefaultNationality[] = [
  nationality('PALESTINIAN', 'الفلسطيني', 'Palestinian'),
  nationality('PALESTINIAN_SYRIAN', 'الفلسطيني السوري', 'Palestinian (Syria)'),
  nationality('SYRIAN', 'السوري', 'Syrian'),
  nationality('LEBANESE', 'اللبناني', 'Lebanese'),
  nationality('IRAQI', 'العراقي', 'Iraqi'),
  nationality('IRAQ_DOCUMENT', 'وثيقة عراقية', 'Iraqi travel document'),
  nationality('LIBYAN', 'الليبي', 'Libyan'),
  nationality('YEMENI', 'اليمني', 'Yemeni'),
  nationality('AFRICAN', 'الأفريقي', 'African'),
  nationality('ASIAN', 'الآسيوي', 'Asian'),
  nationality('KAZAKHSTAN', 'الكازاخستاني', 'Kazakhstan'),
  nationality('UZBEKISTAN', 'الأوزبكستاني', 'Uzbekistan'),
  nationality('TURKMENISTAN', 'التركمانستاني', 'Turkmenistan'),
  nationality('KYRGYZSTAN', 'القيرغيزستاني', 'Kyrgyzstan'),
  nationality('TAJIKISTAN', 'الطاجيكستاني', 'Tajikistan'),
  nationality('SUDANESE', 'السوداني', 'Sudanese'),
  nationality(
    'SAINT_KITTS_AND_NEVIS',
    'سانت كيتس ونيفيس',
    'Saint Kitts and Nevis',
  ),
  nationality('DOMINICA', 'دومينيكا', 'Dominica'),
];

export const DEFAULT_AIRLINES: DefaultAirline[] = [
  {
    key: 'QATAR_AIRWAYS',
    name_ar: 'الخطوط الجوية القطرية',
    name_en: 'Qatar Airways',
  },
  { key: 'EMIRATES', name_ar: 'طيران الإمارات', name_en: 'Emirates' },
  { key: 'AEGEAN', name_ar: 'طيران إيجة', name_en: 'Aegean Airlines' },
  {
    key: 'TURKISH_AIRLINES',
    name_ar: 'الخطوط الجوية التركية',
    name_en: 'Turkish Airlines',
  },
  { key: 'OMAN_AIR', name_ar: 'الطيران العماني', name_en: 'Oman Air' },
  { key: 'SAUDIA', name_ar: 'الخطوط السعودية', name_en: 'Saudia' },
  { key: 'ETIHAD', name_ar: 'الاتحاد للطيران', name_en: 'Etihad Airways' },
  { key: 'AIR_ARABIA', name_ar: 'العربية للطيران', name_en: 'Air Arabia' },
  {
    key: 'ROYAL_JORDANIAN',
    name_ar: 'الملكية الأردنية',
    name_en: 'Royal Jordanian',
  },
  {
    key: 'ROYAL_AIR_MAROC',
    name_ar: 'الخطوط الملكية المغربية',
    name_en: 'Royal Air Maroc',
  },
  {
    key: 'AIR_ALGERIE',
    name_ar: 'الخطوط الجوية الجزائرية',
    name_en: 'Air Algerie',
  },
  { key: 'NILE_AIR', name_ar: 'طيران النيل', name_en: 'Nile Air' },
  { key: 'AIR_CAIRO', name_ar: 'إير كايرو', name_en: 'Air Cairo' },
  { key: 'EGYPTAIR', name_ar: 'مصر للطيران', name_en: 'EgyptAir' },
  // Opens a free-text airline name field in the customer form.
  { key: 'OTHER', name_ar: 'أخرى', name_en: 'Other' },
];

const byKey = <T extends { key: string }>(list: T[]) =>
  new Map(list.map((item) => [item.key, item]));

export const DEFAULT_NATIONALITY_BY_KEY = byKey(DEFAULT_NATIONALITIES);
export const DEFAULT_AIRLINE_BY_KEY = byKey(DEFAULT_AIRLINES);
