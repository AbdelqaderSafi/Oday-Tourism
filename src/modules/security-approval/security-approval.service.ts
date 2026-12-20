import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AirlinePricing,
  NationalityPricing,
  Prisma,
} from 'generated/prisma/client';
import { DatabaseService } from '../database/database.service';
import type {
  AirlineCatalogItem,
  CreateAirlinePricingDto,
  CreateNationalityPricingDto,
  CreateSecurityServiceTypeDto,
  NationalityCatalogItem,
  UpdateAirlinePricingDto,
  UpdateNationalityPricingDto,
  UpdateSecurityServiceTypeDto,
} from './types/security-approval.dto';
import {
  DEFAULT_AIRLINE_BY_KEY,
  DEFAULT_NATIONALITY_BY_KEY,
} from './catalog/default-catalog';

@Injectable()
export class SecurityApprovalService {
  constructor(
    private readonly prisma: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  // ─── Security Service Types ───────────────────────────────────────────────

  async createServiceType(dto: CreateSecurityServiceTypeDto) {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.securityServiceType.create({
        data: { price: dto.price as Prisma.Decimal },
      });

      for (const translation of dto.translations) {
        await tx.securityServiceTypeTranslation.create({
          data: { service_type_id: record.id, ...translation },
        });
      }

      return tx.securityServiceType.findUniqueOrThrow({
        where: { id: record.id },
        include: { translations: true },
      });
    });
  }

  findAllServiceTypes() {
    return this.prisma.securityServiceType.findMany({
      where: { is_deleted: false },
      include: { translations: true },
      orderBy: { created_at: 'desc' },
    });
  }

  async findOneServiceType(id: string) {
    const record = await this.prisma.securityServiceType.findFirst({
      where: { id, is_deleted: false },
      include: { translations: true },
    });
    if (!record) throw new NotFoundException('نوع الخدمة الأمنية غير موجود');
    return record;
  }

  async updateServiceType(id: string, dto: UpdateSecurityServiceTypeDto) {
    await this.findOneServiceType(id);

    return this.prisma.$transaction(async (tx) => {
      await tx.securityServiceType.update({
        where: { id },
        data: {
          ...(dto.price !== undefined && {
            price: dto.price as Prisma.Decimal,
          }),
        },
      });

      if (dto.translations?.length) {
        for (const translation of dto.translations) {
          await tx.securityServiceTypeTranslation.upsert({
            where: {
              service_type_id_language: {
                service_type_id: id,
                language: translation.language,
              },
            },
            update: {
              name: translation.name,
              description: translation.description,
            },
            create: { service_type_id: id, ...translation },
          });
        }
      }

      return tx.securityServiceType.findUniqueOrThrow({
        where: { id },
        include: { translations: true },
      });
    });
  }

  async removeServiceType(id: string) {
    await this.findOneServiceType(id);
    return this.prisma.securityServiceType.update({
      where: { id },
      data: { is_deleted: true },
    });
  }

  // ─── Catalog helpers ─────────────────────────────────────────────────────

  // The `{ data: [...] }` envelope switches the frontend to full catalog
  // management. It stays off until the data migration is done, so the
  // frontend keeps its old lists and default prices until then.
  isCatalogEnabled() {
    return (
      this.config.get<string>('SECURITY_APPROVAL_CATALOG_ENABLED') === 'true'
    );
  }

  private resolveNames(
    key: string,
    names: { name_ar?: string; name_en?: string },
    defaults: Map<string, { name_ar: string; name_en: string }>,
  ) {
    const fallback = defaults.get(key);
    const name_ar = names.name_ar ?? fallback?.name_ar;
    const name_en = names.name_en ?? fallback?.name_en;
    if (!name_ar || !name_en) {
      throw new BadRequestException({
        message: ['name_ar و name_en مطلوبان عند إضافة مفتاح جديد'],
      });
    }
    return { name_ar, name_en };
  }

  private assertSameKey(sent: string | undefined, stored: string) {
    if (sent !== undefined && sent !== stored) {
      throw new BadRequestException({
        message: ['لا يمكن تغيير المفتاح بعد الإنشاء، عدّل الاسم بدلاً منه'],
      });
    }
  }

  private isUniqueViolation(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  toAirlineItem(record: AirlinePricing): AirlineCatalogItem {
    return {
      id: record.id,
      airline: record.airline,
      name_ar: record.name_ar,
      name_en: record.name_en,
      price: record.price.toFixed(2),
      is_deleted: record.is_deleted,
    };
  }

  toNationalityItem(record: NationalityPricing): NationalityCatalogItem {
    return {
      id: record.id,
      nationality: record.nationality,
      name_ar: record.name_ar,
      name_en: record.name_en,
      price_24h: record.price_24h.toFixed(2),
      price_72h: record.price_72h.toFixed(2),
      is_deleted: record.is_deleted,
    };
  }

  // ─── Airline Pricing ─────────────────────────────────────────────────────

  // Legacy list of keys used by older admin builds to fill a dropdown.
  async getAllAirlines() {
    const rows = await this.prisma.airlinePricing.findMany({
      where: { is_deleted: false },
      orderBy: [{ created_at: 'asc' }, { airline: 'asc' }],
      select: { airline: true },
    });
    return rows.map((r) => r.airline);
  }

  async createAirlinePricing(dto: CreateAirlinePricingDto) {
    const names = this.resolveNames(dto.airline, dto, DEFAULT_AIRLINE_BY_KEY);

    // `airline` is unique across all rows, deleted ones included. Adding a key
    // that was soft-deleted brings the same row back with the new values.
    const existing = await this.prisma.airlinePricing.findUnique({
      where: { airline: dto.airline },
    });
    if (existing && !existing.is_deleted) {
      throw new ConflictException('شركة الطيران بهذا المفتاح موجودة مسبقاً');
    }

    try {
      const record = existing
        ? await this.prisma.airlinePricing.update({
            where: { id: existing.id },
            data: { ...names, price: dto.price, is_deleted: false },
          })
        : await this.prisma.airlinePricing.create({
            data: { airline: dto.airline, ...names, price: dto.price },
          });
      return this.toAirlineItem(record);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('شركة الطيران بهذا المفتاح موجودة مسبقاً');
      }
      throw error;
    }
  }

  async findAllAirlinePricing(view?: string) {
    const records = await this.prisma.airlinePricing.findMany({
      where: { is_deleted: false },
      orderBy: [{ created_at: 'asc' }, { airline: 'asc' }],
    });
    if (view === 'catalog' && this.isCatalogEnabled()) {
      return { data: records.map((r) => this.toAirlineItem(r)) };
    }
    // Older frontends expect the bare array.
    return records;
  }

  async findOneAirlinePricing(id: string) {
    const record = await this.prisma.airlinePricing.findFirst({
      where: { id, is_deleted: false },
    });
    if (!record) throw new NotFoundException('شركة الطيران غير موجودة');
    return record;
  }

  async findAirlinePricingByAirline(airline: string) {
    const record = await this.prisma.airlinePricing.findFirst({
      where: { airline, is_deleted: false },
    });
    if (!record)
      throw new NotFoundException('لا توجد تسعيرة لشركة الطيران هذه');
    return record;
  }

  async updateAirlinePricing(id: string, dto: UpdateAirlinePricingDto) {
    const current = await this.findOneAirlinePricing(id);
    this.assertSameKey(dto.airline, current.airline);

    const record = await this.prisma.airlinePricing.update({
      where: { id },
      data: {
        ...(dto.name_ar !== undefined && { name_ar: dto.name_ar }),
        ...(dto.name_en !== undefined && { name_en: dto.name_en }),
        ...(dto.price !== undefined && { price: dto.price }),
      },
    });
    return this.toAirlineItem(record);
  }

  async removeAirlinePricing(id: string) {
    await this.findOneAirlinePricing(id);
    await this.prisma.airlinePricing.update({
      where: { id },
      data: { is_deleted: true },
    });
  }

  // ─── Nationality Pricing ──────────────────────────────────────────────────

  async getAllNationalities() {
    const rows = await this.prisma.nationalityPricing.findMany({
      where: { is_deleted: false },
      orderBy: [{ created_at: 'asc' }, { nationality: 'asc' }],
      select: { nationality: true },
    });
    return rows.map((r) => r.nationality);
  }

  async createNationalityPricing(dto: CreateNationalityPricingDto) {
    const names = this.resolveNames(
      dto.nationality,
      dto,
      DEFAULT_NATIONALITY_BY_KEY,
    );

    const existing = await this.prisma.nationalityPricing.findUnique({
      where: { nationality: dto.nationality },
    });
    if (existing && !existing.is_deleted) {
      throw new ConflictException('الجنسية بهذا المفتاح موجودة مسبقاً');
    }

    const values = {
      ...names,
      price_24h: dto.price_24h,
      price_72h: dto.price_72h,
    };
    try {
      const record = existing
        ? await this.prisma.nationalityPricing.update({
            where: { id: existing.id },
            data: { ...values, is_deleted: false },
          })
        : await this.prisma.nationalityPricing.create({
            data: { nationality: dto.nationality, ...values },
          });
      return this.toNationalityItem(record);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('الجنسية بهذا المفتاح موجودة مسبقاً');
      }
      throw error;
    }
  }

  async findAllNationalityPricing(view?: string) {
    const records = await this.prisma.nationalityPricing.findMany({
      where: { is_deleted: false },
      orderBy: [{ created_at: 'asc' }, { nationality: 'asc' }],
    });
    if (view === 'catalog' && this.isCatalogEnabled()) {
      return { data: records.map((r) => this.toNationalityItem(r)) };
    }
    return records;
  }

  async findOneNationalityPricing(id: string) {
    const record = await this.prisma.nationalityPricing.findFirst({
      where: { id, is_deleted: false },
    });
    if (!record) throw new NotFoundException('الجنسية غير موجودة');
    return record;
  }

  async findNationalityPricingByNationality(nationality: string) {
    const record = await this.prisma.nationalityPricing.findFirst({
      where: { nationality, is_deleted: false },
    });
    if (!record) throw new NotFoundException('لا توجد تسعيرة لهذه الجنسية');
    return record;
  }

  async updateNationalityPricing(id: string, dto: UpdateNationalityPricingDto) {
    const current = await this.findOneNationalityPricing(id);
    this.assertSameKey(dto.nationality, current.nationality);

    const record = await this.prisma.nationalityPricing.update({
      where: { id },
      data: {
        ...(dto.name_ar !== undefined && { name_ar: dto.name_ar }),
        ...(dto.name_en !== undefined && { name_en: dto.name_en }),
        ...(dto.price_24h !== undefined && { price_24h: dto.price_24h }),
        ...(dto.price_72h !== undefined && { price_72h: dto.price_72h }),
      },
    });
    return this.toNationalityItem(record);
  }

  async removeNationalityPricing(id: string) {
    await this.findOneNationalityPricing(id);
    await this.prisma.nationalityPricing.update({
      where: { id },
      data: { is_deleted: true },
    });
  }
}
