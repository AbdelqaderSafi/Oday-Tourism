import { applyDecorators } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';

const text = (example: string, description?: string) => ({
  type: 'string',
  example,
  ...(description && { description }),
});

const passportFile = (description: string) => ({
  type: 'string',
  format: 'binary',
  description,
});

const adminErrors = () =>
  ApiResponse({ status: 401, description: 'توكن الأدمن مفقود أو غير صالح' });

export const CreateApprovalRequestSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'إنشاء طلب موافقة أمنية وفتح جلسة دفع (عام)' }),
    ApiConsumes('multipart/form-data'),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description: 'مفتاح ثابت لنفس المحاولة، من 8 إلى 255 حرفاً',
    }),
    ApiBody({
      schema: {
        type: 'object',
        required: [
          'full_name',
          'whatsapp',
          'nationality',
          'service_type',
          'departure_country',
          'departure_airport',
          'airline',
          'flight_ticket_number',
          'lang',
          'agreed_to_policies',
          'expected_amount',
          'expected_currency',
          'passport',
        ],
        properties: {
          full_name: text('Sample Applicant'),
          whatsapp: text('+96200000000'),
          email: text('sample@example.com'),
          nationality: text('IRAQ_DOCUMENT', 'مفتاح الجنسية من الكتالوج'),
          service_type: { type: 'string', enum: ['24h', '72h'] },
          departure_country: text('Jordan'),
          departure_airport: text('AMM'),
          travel_date: text('2027-02-14'),
          airline: text('EGYPTAIR', 'مفتاح شركة الطيران من الكتالوج'),
          custom_airline_name: text('My Airline', 'مطلوب عند airline=OTHER'),
          flight_ticket_number: text(
            '0771234567890',
            'نص؛ فارغ إذا لم يحجز العميل تذكرة بعد',
          ),
          notes: text('ملاحظات'),
          lang: { type: 'string', enum: ['ar', 'en'] },
          agreed_to_policies: { type: 'string', enum: ['true'] },
          expected_amount: text('110.75', 'الإجمالي الذي رآه العميل'),
          expected_currency: { type: 'string', enum: ['USD'] },
          passport: passportFile('JPEG أو PNG أو PDF حتى 10 MiB'),
          passport_extra: passportFile('ملف إضافي اختياري بنفس الشروط'),
        },
      },
    }),
    ApiResponse({
      status: 201,
      description: 'تم إنشاء الطلب والجلسة',
      schema: {
        type: 'object',
        properties: {
          sessionUrl: text(
            'https://payments.kashier.io/sessions/ID#kcs_test_X',
          ),
          trackingToken: text(
            'a1b2c3…',
            'رمز المتابعة المستخدم في GET /security-approval/payments/:trackingToken',
          ),
        },
      },
    }),
    ApiResponse({ status: 200, description: 'إعادة نفس المحاولة: نفس الجلسة' }),
    ApiResponse({ status: 400, description: 'حقول غير صالحة' }),
    ApiResponse({
      status: 409,
      description:
        'PRICE_CHANGED أو IDEMPOTENCY_KEY_REUSED أو REQUEST_IN_PROGRESS',
    }),
    ApiResponse({ status: 413, description: 'حجم الملف أكبر من 10 MiB' }),
    ApiResponse({ status: 415, description: 'نوع الملف غير مدعوم' }),
    ApiResponse({
      status: 422,
      description: 'OPTION_UNAVAILABLE: الجنسية أو الشركة أو المدة غير متاحة',
    }),
    ApiResponse({ status: 429, description: 'طلبات كثيرة' }),
    ApiResponse({ status: 502, description: 'PAYMENT_UNAVAILABLE' }),
    ApiResponse({ status: 503, description: 'الدفع أو التخزين غير مُعدّ' }),
  );

export const PaymentStatusSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'حالة الدفع برمز المتابعة (عام)' }),
    ApiParam({ name: 'trackingToken', description: 'الرمز من رابط العودة' }),
    ApiResponse({
      status: 200,
      description: 'الحالة كما أكدها الخادم',
      schema: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['pending', 'paid', 'failed', 'expired'],
          },
        },
      },
    }),
    ApiResponse({ status: 404, description: 'رمز غير صالح أو غير معروف' }),
  );

export const KashierWebhookSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'إشعارات Kashier (من سيرفر إلى سيرفر)' }),
    ApiHeader({ name: 'x-kashier-signature', required: true }),
    ApiResponse({ status: 200, description: 'تم الاستلام، بدون محتوى' }),
    ApiResponse({ status: 401, description: 'توقيع غير صالح' }),
  );

export const FindApprovalRequestsSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'طلبات الموافقات من الأحدث للأقدم (أدمن)' }),
    ApiQuery({ name: 'page', required: false, example: 1 }),
    ApiQuery({ name: 'limit', required: false, example: 20 }),
    ApiResponse({
      status: 200,
      description: 'الطلبات وعددها الكلي',
      schema: {
        type: 'object',
        properties: {
          data: {
            type: 'array',
            items: {
              type: 'object',
              example: {
                id: 'b1f0c0de-0000-4000-8000-000000000000',
                created_at: '2027-01-20T10:00:00.000Z',
                full_name: 'Sample Applicant',
                whatsapp: '+96200000000',
                email: null,
                nationality_label: 'وثيقة عراقية',
                service_type: '24h',
                departure_country: 'Jordan',
                departure_airport: 'AMM',
                travel_date: null,
                airline_label: 'الخطوط الجوية القطرية',
                flight_ticket_number: '0771234567890',
                notes: null,
                amount: '110.75',
                currency: 'USD',
                payment_status: 'paid',
                has_passport: true,
                has_extra_passport: true,
              },
            },
          },
          total: { type: 'number', example: 1 },
        },
      },
    }),
    adminErrors(),
  );

export const DownloadPassportSwagger = () =>
  applyDecorators(
    ApiOperation({ summary: 'تنزيل مرفق الطلب (أدمن)' }),
    ApiParam({ name: 'id', description: 'معرّف الطلب' }),
    ApiQuery({
      name: 'document',
      required: false,
      enum: ['1', '2'],
      description: '2 للملف الإضافي',
    }),
    ApiProduces('image/jpeg', 'image/png', 'application/pdf'),
    ApiResponse({ status: 200, description: 'محتوى الملف' }),
    adminErrors(),
    ApiResponse({ status: 404, description: 'الطلب أو الملف غير موجود' }),
  );
