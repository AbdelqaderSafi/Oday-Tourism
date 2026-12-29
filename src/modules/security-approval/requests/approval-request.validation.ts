import {
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';
import { detectImageType } from 'src/modules/file/image-type';
import {
  catalogKeySchema,
  catalogPriceSchema,
} from '../util/security-approval.validation';

export const APPROVAL_CURRENCY = 'USD';
export const MAX_PASSPORT_BYTES = 10 * 1024 * 1024;

const text = (max: number) =>
  z.string().trim().min(1, 'الحقل مطلوب').max(max, `الحد الأقصى ${max} حرفاً`);

// The form drops empty optional fields; an empty string is treated the same way.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema.optional(),
  );

export const createApprovalRequestSchema = z
  .object({
    full_name: text(255),
    whatsapp: z
      .string()
      .trim()
      .regex(/^\+?[\d\s()-]{6,32}$/, 'رقم الواتساب غير صالح')
      .max(32),
    email: optional(z.email('البريد الإلكتروني غير صالح').max(255)),
    nationality: catalogKeySchema,
    service_type: z.enum(['24h', '72h']),
    departure_country: text(100),
    departure_airport: text(100),
    travel_date: optional(z.iso.date('التاريخ يجب أن يكون بصيغة YYYY-MM-DD')),
    airline: catalogKeySchema,
    custom_airline_name: optional(text(255)),
    // Kept as text for leading zeros; an empty string means no ticket yet.
    flight_ticket_number: z
      .string()
      .trim()
      .max(64)
      .transform((value) => value || null),
    notes: optional(text(2000)),
    lang: z.enum(['ar', 'en']),
    agreed_to_policies: z.literal('true', 'يجب الموافقة على السياسات'),
    expected_amount: catalogPriceSchema,
    expected_currency: z.literal(APPROVAL_CURRENCY),
  })
  .refine((dto) => dto.airline !== 'OTHER' || dto.custom_airline_name, {
    path: ['custom_airline_name'],
    message: 'اسم شركة الطيران مطلوب',
  });

export type CreateApprovalRequestDto = z.infer<
  typeof createApprovalRequestSchema
>;

export const approvalListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;

export const passportQuerySchema = z.object({
  document: z.enum(['1', '2']).default('1'),
});

export type PassportQuery = z.infer<typeof passportQuerySchema>;

export function parseIdempotencyKey(key: string | undefined): string {
  const value = key?.trim() ?? '';
  if (value.length < 8 || value.length > 255) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: 'ترويسة Idempotency-Key مطلوبة، من 8 إلى 255 حرفاً',
      field: 'Idempotency-Key',
    });
  }
  return value;
}

export type PassportType = 'image/jpeg' | 'image/png' | 'application/pdf';
export type PassportFile = { bytes: Buffer; type: PassportType };
export type PassportFiles = { main: PassportFile; extra?: PassportFile };

// Reads the content, so a renamed file is caught whatever type it declares.
function detectPassportType(bytes: Buffer): PassportType | null {
  if (bytes.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  const image = detectImageType(bytes);
  return image === 'image/webp' ? null : image;
}

function checkFile(field: string, file: Express.Multer.File): PassportFile {
  const type = detectPassportType(file.buffer);
  if (!type) {
    throw new UnsupportedMediaTypeException({
      code: 'UNSUPPORTED_FILE',
      message: 'الملف يجب أن يكون بصيغة JPEG أو PNG أو PDF',
      field,
    });
  }
  return { bytes: file.buffer, type };
}

export type UploadedPassports = {
  passport?: Express.Multer.File[];
  passport_extra?: Express.Multer.File[];
};

export function checkPassports(files?: UploadedPassports): PassportFiles {
  const main = files?.passport?.[0];
  const extra = files?.passport_extra?.[0];
  if (!main) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: 'صورة الجواز مطلوبة',
      field: 'passport',
    });
  }
  return {
    main: checkFile('passport', main),
    ...(extra && { extra: checkFile('passport_extra', extra) }),
  };
}
