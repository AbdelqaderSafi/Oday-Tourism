import { z } from 'zod';
import { Prisma } from 'generated/prisma/client';

const priceSchema = z.coerce
  .number()
  .min(0)
  .transform((val) => new Prisma.Decimal(val));

const serviceTypeTranslationSchema = z.object({
  language: z.enum(['ar', 'en']),
  name: z.string().min(2).max(255),
  description: z.string().min(2),
});

export const createSecurityServiceTypeSchema = z.object({
  price: priceSchema,
  translations: z.array(serviceTypeTranslationSchema).min(1).max(2),
});

export const updateSecurityServiceTypeSchema = z.object({
  price: priceSchema.optional(),
  translations: z.array(serviceTypeTranslationSchema).min(1).max(2).optional(),
});

// ─── Catalog fields (nationalities and airlines) ─────────────────────────────

// Fits DECIMAL(10, 2): up to 8 integer digits and 2 decimals. Accepts the
// frontend's decimal strings ("100.50") and plain numbers from older clients.
// Unlike z.coerce.number(), "" and "abc" are rejected instead of becoming 0.
const CATALOG_PRICE_RE = /^\d{1,8}(\.\d{1,2})?$/;

export const catalogPriceSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => CATALOG_PRICE_RE.test(v), {
    message:
      'السعر يجب أن يكون رقماً عشرياً غير سالب بحد أقصى 8 خانات قبل الفاصلة وخانتين بعدها',
  })
  .transform((v) => new Prisma.Decimal(v));

export const CATALOG_KEY_RE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export const catalogKeySchema = z
  .string()
  .trim()
  .max(64, 'المفتاح يجب ألا يتجاوز 64 حرفاً')
  .regex(CATALOG_KEY_RE, 'المفتاح يجب أن يكون بصيغة UPPER_SNAKE_CASE');

const catalogNameSchema = z
  .string()
  .trim()
  .min(1, 'الاسم مطلوب')
  .max(255, 'الاسم يجب ألا يتجاوز 255 حرفاً');

const atLeastOne =
  (fields: string[]) =>
  (dto: Record<string, unknown>): boolean =>
    fields.some((f) => dto[f] !== undefined);

// ─── Airline Pricing ──────────────────────────────────────────────────────────

// Names are optional only so older admin builds that send { airline, price }
// keep working for known keys; the service rejects unknown keys without names.
export const createAirlinePricingSchema = z.object({
  airline: catalogKeySchema,
  name_ar: catalogNameSchema.optional(),
  name_en: catalogNameSchema.optional(),
  price: catalogPriceSchema,
});

// `airline` is accepted for older clients but must equal the stored key.
export const updateAirlinePricingSchema = z
  .object({
    airline: catalogKeySchema.optional(),
    name_ar: catalogNameSchema.optional(),
    name_en: catalogNameSchema.optional(),
    price: catalogPriceSchema.optional(),
  })
  .refine(atLeastOne(['name_ar', 'name_en', 'price']), {
    message: 'أرسل حقلاً واحداً على الأقل للتعديل: name_ar أو name_en أو price',
  });

// ─── Nationality Pricing ──────────────────────────────────────────────────────

export const createNationalityPricingSchema = z.object({
  nationality: catalogKeySchema,
  name_ar: catalogNameSchema.optional(),
  name_en: catalogNameSchema.optional(),
  price_24h: catalogPriceSchema,
  price_72h: catalogPriceSchema,
});

export const updateNationalityPricingSchema = z
  .object({
    nationality: catalogKeySchema.optional(),
    name_ar: catalogNameSchema.optional(),
    name_en: catalogNameSchema.optional(),
    price_24h: catalogPriceSchema.optional(),
    price_72h: catalogPriceSchema.optional(),
  })
  .refine(atLeastOne(['name_ar', 'name_en', 'price_24h', 'price_72h']), {
    message:
      'أرسل حقلاً واحداً على الأقل للتعديل: name_ar أو name_en أو price_24h أو price_72h',
  });
