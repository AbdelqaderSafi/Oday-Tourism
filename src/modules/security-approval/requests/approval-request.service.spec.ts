// See security-approval.catalog.spec.ts: the generated client is ESM, so only the real runtime classes are used.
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
jest.mock('src/modules/database/database.service', () => ({
  DatabaseService: class {},
}));

import { Prisma } from 'generated/prisma/client';
import { ApprovalRequestService } from './approval-request.service';
import {
  createApprovalRequestSchema,
  type PassportFiles,
} from './approval-request.validation';

type Row = Record<string, unknown>;

describe('ApprovalRequestService.create', () => {
  const sessionUrl = 'https://payments.kashier.io/sessions/s1#kcs_test_x';
  const dto = createApprovalRequestSchema.parse({
    full_name: 'Sample Applicant',
    whatsapp: '+96200000000',
    nationality: 'LIBYAN',
    service_type: '72h',
    departure_country: 'Jordan',
    departure_airport: 'AMM',
    airline: 'EGYPTAIR',
    flight_ticket_number: '',
    lang: 'en',
    agreed_to_policies: 'true',
    expected_amount: '55.00',
    expected_currency: 'USD',
  });
  const files: PassportFiles = {
    main: { bytes: Buffer.from('%PDF-1.4'), type: 'application/pdf' },
  };

  const makeService = () => {
    let row: Row | null = null;
    const update = ({ data }: { data: Row }) => {
      row = { ...row, ...data };
      return Promise.resolve({ count: 1 });
    };
    const prisma = {
      nationalityPricing: {
        findFirst: () =>
          Promise.resolve({
            name_ar: 'الليبي',
            price_24h: new Prisma.Decimal(0),
            price_72h: new Prisma.Decimal(55),
          }),
      },
      airlinePricing: {
        findFirst: () =>
          Promise.resolve({
            name_ar: 'مصر للطيران',
            price: new Prisma.Decimal(0),
          }),
      },
      securityApprovalRequest: {
        findUnique: () => Promise.resolve(row),
        findUniqueOrThrow: () => Promise.resolve(row),
        create: ({ data }: { data: Row }) => {
          row = { session_attempts: 0, session_url: null, ...data };
          return Promise.resolve(row);
        },
        updateMany: update,
        update,
      },
    };
    const kashier = {
      assertConfigured: jest.fn(),
      createSession: jest
        .fn()
        .mockResolvedValue({ sessionId: 's1', sessionUrl }),
    };
    const storage = { assertConfigured: jest.fn(), save: jest.fn() };
    const service = new ApprovalRequestService(
      prisma as never,
      kashier as never,
      storage as never,
      {} as never,
    );
    return { service, kashier };
  };

  it('returns the session link with the token used in the return address, and the same pair on a retry', async () => {
    const { service, kashier } = makeService();

    const created = await service.create('attempt-1', dto, files);
    expect(created).toEqual({
      sessionUrl,
      trackingToken: expect.stringMatching(/^[a-f0-9]{64}$/) as string,
      replayed: false,
    });
    expect(kashier.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ trackingToken: created.trackingToken }),
    );

    await expect(service.create('attempt-1', dto, files)).resolves.toEqual({
      ...created,
      replayed: true,
    });
    expect(kashier.createSession).toHaveBeenCalledTimes(1);
  });
});
