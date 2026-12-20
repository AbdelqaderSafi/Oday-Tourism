import { applyDecorators } from '@nestjs/common';
import {
  ApiOperation,
  ApiBody,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';

const translationExample = (
  nameAr: string,
  nameEn: string,
  withDesc = false,
) =>
  withDesc
    ? [
        { language: 'ar', name: nameAr, description: 'وصف بالعربي' },
        { language: 'en', name: nameEn, description: 'Description in English' },
      ]
    : [
        { language: 'ar', name: nameAr },
        { language: 'en', name: nameEn },
      ];

const serviceTypeTranslationItem = {
  type: 'object',
  required: ['language', 'name', 'description'],
  properties: {
    language: { type: 'string', enum: ['ar', 'en'], example: 'ar' },
    name: { type: 'string', example: 'تأشيرة دخول' },
    description: {
      type: 'string',
      example: 'استخراج تأشيرة الدخول للوجهة المطلوبة',
    },
  },
};

// ─── Security Service Types ───────────────────────────────────────────────────

export const CreateSecurityServiceTypeSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'إضافة نوع خدمة أمنية جديد' }),
    ApiBody({
      schema: {
        type: 'object',
        required: ['price', 'translations'],
        properties: {
          price: { type: 'number', example: 150, minimum: 0 },
          translations: {
            type: 'array',
            items: serviceTypeTranslationItem,
            example: translationExample('تأشيرة دخول', 'Entry Visa', true),
          },
        },
      },
    }),
    ApiResponse({ status: 201, description: 'تم إنشاء نوع الخدمة بنجاح' }),
    ApiResponse({ status: 400, description: 'بيانات غير صحيحة' }),
  );

export const FindAllSecurityServiceTypesSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب جميع أنواع الخدمات الأمنية' }),
    ApiResponse({
      status: 200,
      description: 'قائمة أنواع الخدمات الأمنية مع الترجمات',
    }),
  );

export const FindOneSecurityServiceTypeSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب نوع خدمة أمنية بالـ ID' }),
    ApiParam({ name: 'id', description: 'معرّف نوع الخدمة (UUID)' }),
    ApiResponse({ status: 200, description: 'بيانات نوع الخدمة مع الترجمات' }),
    ApiResponse({ status: 404, description: 'نوع الخدمة غير موجود' }),
  );

export const UpdateSecurityServiceTypeSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'تعديل نوع خدمة أمنية' }),
    ApiParam({ name: 'id', description: 'معرّف نوع الخدمة (UUID)' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          price: { type: 'number', example: 200, minimum: 0 },
          translations: {
            type: 'array',
            items: serviceTypeTranslationItem,
          },
        },
      },
    }),
    ApiResponse({ status: 200, description: 'تم التعديل بنجاح' }),
    ApiResponse({ status: 404, description: 'نوع الخدمة غير موجود' }),
  );

export const DeleteSecurityServiceTypeSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'حذف نوع خدمة أمنية' }),
    ApiParam({ name: 'id', description: 'معرّف نوع الخدمة (UUID)' }),
    ApiResponse({ status: 200, description: 'تم الحذف بنجاح' }),
    ApiResponse({ status: 404, description: 'نوع الخدمة غير موجود' }),
  );

// ─── Catalog (nationalities and airlines) ─────────────────────────────────────

const keySchema = (example: string) => ({
  type: 'string',
  pattern: '^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$',
  maxLength: 64,
  example,
  description:
    'مفتاح ثابت بصيغة UPPER_SNAKE_CASE، فريد ضمن النوع ولا يتغير بعد الإنشاء',
});
const nameSchema = (example: string) => ({
  type: 'string',
  minLength: 1,
  maxLength: 255,
  example,
});
const priceSchema = (example: string, description: string) => ({
  type: 'string',
  pattern: '^\\d{1,8}(\\.\\d{1,2})?$',
  example,
  description,
});

const airlineItem = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'air_01' },
    airline: keySchema('CHAM_WINGS'),
    name_ar: nameSchema('أجنحة الشام'),
    name_en: nameSchema('Cham Wings Airlines'),
    price: priceSchema('12.50', 'رسم إضافي بالدولار، 0 = بدون رسوم'),
    is_deleted: { type: 'boolean', example: false },
  },
};

const nationalityItem = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'nat_01' },
    nationality: keySchema('JORDANIAN'),
    name_ar: nameSchema('الأردني'),
    name_en: nameSchema('Jordanian'),
    price_24h: priceSchema('100.50', 'بالدولار، 0 = مدة 24 ساعة غير متاحة'),
    price_72h: priceSchema('75.00', 'بالدولار، 0 = مدة 72 ساعة غير متاحة'),
    is_deleted: { type: 'boolean', example: false },
  },
};

const catalogViewQuery = () =>
  ApiQuery({
    name: 'view',
    required: false,
    enum: ['catalog'],
    description:
      'catalog: يرجع { data: [...] } بالأسماء والأسعار كنصوص (عند تفعيل SECURITY_APPROVAL_CATALOG_ENABLED). بدونه: المصفوفة القديمة.',
  });

const writeErrors = () =>
  applyDecorators(
    ApiResponse({
      status: 400,
      description: 'بيانات غير صالحة؛ message نص أو مصفوفة نصوص',
    }),
    ApiResponse({ status: 401, description: 'توكن الأدمن مفقود أو غير صالح' }),
  );

// ─── Airline Pricing ──────────────────────────────────────────────────────────

export const GetAllAirlinesSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'مفاتيح شركات الطيران النشطة (للواجهات القديمة)' }),
    ApiResponse({ status: 200, description: 'مصفوفة مفاتيح' }),
  );

export const CreateAirlinePricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'إضافة شركة طيران' }),
    ApiBody({
      schema: {
        type: 'object',
        required: ['airline', 'name_ar', 'name_en', 'price'],
        properties: {
          airline: keySchema('CHAM_WINGS'),
          name_ar: nameSchema('أجنحة الشام'),
          name_en: nameSchema('Cham Wings Airlines'),
          price: priceSchema('12.50', 'رسم إضافي بالدولار، 0 = بدون رسوم'),
        },
      },
    }),
    ApiResponse({
      status: 201,
      description: 'السجل الكامل',
      schema: airlineItem,
    }),
    writeErrors(),
    ApiResponse({
      status: 409,
      description: 'المفتاح مستخدم لشركة طيران نشطة',
    }),
  );

export const FindAllAirlinePricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'قائمة شركات الطيران النشطة (عامة)' }),
    catalogViewQuery(),
    ApiResponse({
      status: 200,
      description: 'view=catalog: { data: Airline[] }',
      schema: {
        type: 'object',
        properties: { data: { type: 'array', items: airlineItem } },
      },
    }),
  );

export const FindOneAirlinePricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب شركة طيران بالـ ID' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiResponse({ status: 200, description: 'بيانات شركة الطيران' }),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );

export const FindAirlinePricingByAirlineSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب شركة طيران بالمفتاح' }),
    ApiParam({ name: 'airline', description: 'المفتاح (مثال: EMIRATES)' }),
    ApiResponse({ status: 200, description: 'بيانات شركة الطيران' }),
    ApiResponse({ status: 404, description: 'لا يوجد سجل بهذا المفتاح' }),
  );

export const UpdateAirlinePricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'تعديل اسم شركة الطيران أو سعرها (المفتاح ثابت)' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          name_ar: nameSchema('أجنحة الشام'),
          name_en: nameSchema('Cham Wings'),
          price: priceSchema('15.00', 'رسم إضافي بالدولار'),
        },
      },
    }),
    ApiResponse({
      status: 200,
      description: 'السجل الكامل',
      schema: airlineItem,
    }),
    writeErrors(),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );

export const DeleteAirlinePricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'حذف شركة طيران (حذف منطقي)' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiResponse({ status: 204, description: 'تم الحذف، بدون محتوى' }),
    ApiResponse({ status: 401, description: 'توكن الأدمن مفقود أو غير صالح' }),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );

// ─── Nationality Pricing ──────────────────────────────────────────────────────

export const GetAllNationalitiesSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'مفاتيح الجنسيات النشطة (للواجهات القديمة)' }),
    ApiResponse({ status: 200, description: 'مصفوفة مفاتيح' }),
  );

export const CreateNationalityPricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'إضافة جنسية' }),
    ApiBody({
      schema: {
        type: 'object',
        required: [
          'nationality',
          'name_ar',
          'name_en',
          'price_24h',
          'price_72h',
        ],
        properties: {
          nationality: keySchema('JORDANIAN'),
          name_ar: nameSchema('الأردني'),
          name_en: nameSchema('Jordanian'),
          price_24h: priceSchema('100.50', 'بالدولار، 0 = غير متاحة'),
          price_72h: priceSchema('75', 'بالدولار، 0 = غير متاحة'),
        },
      },
    }),
    ApiResponse({
      status: 201,
      description: 'السجل الكامل',
      schema: nationalityItem,
    }),
    writeErrors(),
    ApiResponse({ status: 409, description: 'المفتاح مستخدم لجنسية نشطة' }),
  );

export const FindAllNationalityPricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'قائمة الجنسيات النشطة (عامة)' }),
    catalogViewQuery(),
    ApiResponse({
      status: 200,
      description: 'view=catalog: { data: Nationality[] }',
      schema: {
        type: 'object',
        properties: { data: { type: 'array', items: nationalityItem } },
      },
    }),
  );

export const FindOneNationalityPricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب جنسية بالـ ID' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiResponse({ status: 200, description: 'بيانات الجنسية' }),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );

export const FindNationalityPricingByNationalitySwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'جلب جنسية بالمفتاح' }),
    ApiParam({ name: 'nationality', description: 'المفتاح (مثال: LIBYAN)' }),
    ApiResponse({ status: 200, description: 'بيانات الجنسية' }),
    ApiResponse({ status: 404, description: 'لا يوجد سجل بهذا المفتاح' }),
  );

export const UpdateNationalityPricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'تعديل اسم الجنسية أو أسعارها (المفتاح ثابت)' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiBody({
      schema: {
        type: 'object',
        properties: {
          name_ar: nameSchema('الأردني'),
          name_en: nameSchema('Jordanian'),
          price_24h: priceSchema('110', 'بالدولار'),
          price_72h: priceSchema('80', 'بالدولار'),
        },
      },
    }),
    ApiResponse({
      status: 200,
      description: 'السجل الكامل',
      schema: nationalityItem,
    }),
    writeErrors(),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );

export const DeleteNationalityPricingSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'حذف جنسية (حذف منطقي)' }),
    ApiParam({ name: 'id', description: 'معرّف السجل (UUID)' }),
    ApiResponse({ status: 204, description: 'تم الحذف، بدون محتوى' }),
    ApiResponse({ status: 401, description: 'توكن الأدمن مفقود أو غير صالح' }),
    ApiResponse({ status: 404, description: 'السجل غير موجود' }),
  );
