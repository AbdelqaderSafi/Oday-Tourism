import { LanguageEnum, Prisma } from 'generated/prisma/client';

// ─── Security Service Types ───────────────────────────────────────────────────

export type SecurityServiceTypeTranslationInput = {
  language: LanguageEnum;
  name: string;
  description: string;
};

export type CreateSecurityServiceTypeDto = {
  price: Prisma.Decimal;
  translations: SecurityServiceTypeTranslationInput[];
};

export type UpdateSecurityServiceTypeDto =
  Partial<CreateSecurityServiceTypeDto>;

export type SecurityServiceTypeResponseDTO =
  Prisma.SecurityServiceTypeGetPayload<{
    include: { translations: true };
  }>;

// ─── Airline Pricing ──────────────────────────────────────────────────────────

export type CreateAirlinePricingDto = {
  airline: string;
  name_ar?: string;
  name_en?: string;
  price: Prisma.Decimal;
};

export type UpdateAirlinePricingDto = Partial<CreateAirlinePricingDto>;

// Shape returned by the catalog read and by POST / PATCH.
export type AirlineCatalogItem = {
  id: string;
  airline: string;
  name_ar: string;
  name_en: string;
  price: string;
  is_deleted: boolean;
};

// ─── Nationality Pricing ──────────────────────────────────────────────────────

export type CreateNationalityPricingDto = {
  nationality: string;
  name_ar?: string;
  name_en?: string;
  price_24h: Prisma.Decimal;
  price_72h: Prisma.Decimal;
};

export type UpdateNationalityPricingDto = Partial<CreateNationalityPricingDto>;

export type NationalityCatalogItem = {
  id: string;
  nationality: string;
  name_ar: string;
  name_en: string;
  price_24h: string;
  price_72h: string;
  is_deleted: boolean;
};
