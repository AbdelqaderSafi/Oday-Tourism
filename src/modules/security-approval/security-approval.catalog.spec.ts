// The generated client is ESM; these tests only need Prisma's real Decimal and
// error class, which the CommonJS runtime package exports.
jest.mock('generated/prisma/client', () => {
  const runtime = jest.requireActual<
    typeof import('@prisma/client-runtime-utils')
  >('@prisma/client-runtime-utils');
  return {
    Prisma: {
      Decimal: runtime.Decimal,
      PrismaClientKnownRequestError: runtime.PrismaClientKnownRequestError,
    },
  };
});
jest.mock('../database/database.service', () => ({
  DatabaseService: class {},
}));

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { SecurityApprovalService } from './security-approval.service';
import {
  createAirlinePricingSchema,
  createNationalityPricingSchema,
  updateAirlinePricingSchema,
  updateNationalityPricingSchema,
} from './util/security-approval.validation';

const dec = (v: string) => new Prisma.Decimal(v);

describe('catalog validation', () => {
  it('accepts decimal strings and numbers for prices', () => {
    const dto = createNationalityPricingSchema.parse({
      nationality: 'JORDANIAN',
      name_ar: 'الأردني',
      name_en: 'Jordanian',
      price_24h: '100.50',
      price_72h: 75,
    });
    expect(dto.price_24h.toFixed(2)).toBe('100.50');
    expect(dto.price_72h.toFixed(2)).toBe('75.00');
  });

  it.each(['', ' ', 'abc', '-1', '1.234', '1e3', '123456789'])(
    'rejects price %p',
    (price) => {
      expect(
        createAirlinePricingSchema.safeParse({
          airline: 'CHAM_WINGS',
          name_ar: 'أجنحة الشام',
          name_en: 'Cham Wings',
          price,
        }).success,
      ).toBe(false);
    },
  );

  it.each([
    'cham_wings',
    'CHAM-WINGS',
    '_CHAM',
    'CHAM__WINGS',
    '1CHAM',
    'A'.repeat(65),
  ])('rejects key %p', (airline) => {
    expect(
      createAirlinePricingSchema.safeParse({ airline, price: '1' }).success,
    ).toBe(false);
  });

  it.each(['OTHER', 'CHAM_WINGS', 'SAINT_KITTS_AND_NEVIS', 'A1_B2'])(
    'accepts key %p',
    (airline) => {
      expect(
        createAirlinePricingSchema.safeParse({ airline, price: '1' }).success,
      ).toBe(true);
    },
  );

  it('rejects blank names', () => {
    expect(
      updateNationalityPricingSchema.safeParse({ name_ar: '   ' }).success,
    ).toBe(false);
  });

  it('accepts a price-only update from older admin builds', () => {
    expect(updateAirlinePricingSchema.safeParse({ price: 20 }).success).toBe(
      true,
    );
    expect(
      updateNationalityPricingSchema.safeParse({ price_24h: '10' }).success,
    ).toBe(true);
  });

  it('rejects an update with nothing to change', () => {
    expect(updateAirlinePricingSchema.safeParse({}).success).toBe(false);
    expect(
      updateNationalityPricingSchema.safeParse({ nationality: 'SYRIAN' })
        .success,
    ).toBe(false);
  });
});

describe('SecurityApprovalService catalog', () => {
  const airlineRow = {
    id: 'air_01',
    airline: 'CHAM_WINGS',
    name_ar: 'أجنحة الشام',
    name_en: 'Cham Wings Airlines',
    price: dec('12.5'),
    is_deleted: false,
    created_at: new Date(),
    updated_at: new Date(),
  };

  const makeService = (catalog = 'true') => {
    const prisma = {
      airlinePricing: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      nationalityPricing: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    const config = { get: jest.fn().mockReturnValue(catalog) };
    const service = new SecurityApprovalService(
      prisma as never,
      config as never,
    );
    return { service, prisma };
  };

  it('wraps the catalog read and formats prices as strings', async () => {
    const { service, prisma } = makeService();
    prisma.airlinePricing.findMany.mockResolvedValue([airlineRow]);
    await expect(service.findAllAirlinePricing('catalog')).resolves.toEqual({
      data: [
        {
          id: 'air_01',
          airline: 'CHAM_WINGS',
          name_ar: 'أجنحة الشام',
          name_en: 'Cham Wings Airlines',
          price: '12.50',
          is_deleted: false,
        },
      ],
    });
    expect(prisma.airlinePricing.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { is_deleted: false } }),
    );
  });

  it('keeps the bare array without view=catalog or while the flag is off', async () => {
    const on = makeService('true');
    on.prisma.airlinePricing.findMany.mockResolvedValue([airlineRow]);
    await expect(on.service.findAllAirlinePricing()).resolves.toEqual([
      airlineRow,
    ]);

    const off = makeService('false');
    off.prisma.airlinePricing.findMany.mockResolvedValue([airlineRow]);
    await expect(off.service.findAllAirlinePricing('catalog')).resolves.toEqual(
      [airlineRow],
    );
  });

  it('returns 409 for an active duplicate key', async () => {
    const { service, prisma } = makeService();
    prisma.airlinePricing.findUnique.mockResolvedValue(airlineRow);
    await expect(
      service.createAirlinePricing({
        airline: 'CHAM_WINGS',
        name_ar: 'x',
        name_en: 'x',
        price: dec('1'),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps a unique-index race to 409', async () => {
    const { service, prisma } = makeService();
    prisma.airlinePricing.findUnique.mockResolvedValue(null);
    prisma.airlinePricing.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.createAirlinePricing({
        airline: 'CHAM_WINGS',
        name_ar: 'x',
        name_en: 'x',
        price: dec('1'),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('revives a soft-deleted key with the new names and price', async () => {
    const { service, prisma } = makeService();
    prisma.airlinePricing.findUnique.mockResolvedValue({
      ...airlineRow,
      is_deleted: true,
    });
    prisma.airlinePricing.update.mockResolvedValue({
      ...airlineRow,
      name_en: 'New',
    });
    await service.createAirlinePricing({
      airline: 'CHAM_WINGS',
      name_ar: 'جديد',
      name_en: 'New',
      price: dec('3'),
    });
    expect(prisma.airlinePricing.update).toHaveBeenCalledWith({
      where: { id: 'air_01' },
      data: {
        name_ar: 'جديد',
        name_en: 'New',
        price: dec('3'),
        is_deleted: false,
      },
    });
  });

  it('fills names for a known key from older clients and rejects unknown keys without names', async () => {
    const { service, prisma } = makeService();
    prisma.nationalityPricing.findUnique.mockResolvedValue(null);
    prisma.nationalityPricing.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => ({
        id: 'n1',
        is_deleted: false,
        ...data,
      }),
    );
    const created = await service.createNationalityPricing({
      nationality: 'IRAQ_DOCUMENT',
      price_24h: dec('10'),
      price_72h: dec('0'),
    });
    expect(created.name_ar).toBe('وثيقة عراقية');
    expect(created.price_72h).toBe('0.00');

    await expect(
      service.createNationalityPricing({
        nationality: 'JORDANIAN',
        price_24h: dec('10'),
        price_72h: dec('5'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps the key fixed on update', async () => {
    const { service, prisma } = makeService();
    prisma.airlinePricing.findFirst.mockResolvedValue(airlineRow);
    await expect(
      service.updateAirlinePricing('air_01', {
        airline: 'OTHER',
        price: dec('1'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.airlinePricing.update.mockResolvedValue({
      ...airlineRow,
      price: dec('20'),
    });
    const updated = await service.updateAirlinePricing('air_01', {
      airline: 'CHAM_WINGS',
      price: dec('20'),
    });
    expect(updated.price).toBe('20.00');
    expect(prisma.airlinePricing.update).toHaveBeenCalledWith({
      where: { id: 'air_01' },
      data: { price: dec('20') },
    });
  });

  it('returns 404 when updating or deleting a missing or deleted record', async () => {
    const { service, prisma } = makeService();
    prisma.nationalityPricing.findFirst.mockResolvedValue(null);
    await expect(
      service.updateNationalityPricing('nope', { price_24h: dec('1') }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.removeNationalityPricing('nope'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
