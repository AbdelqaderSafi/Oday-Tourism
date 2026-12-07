import { HttpException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { HotelAvailabilityService } from './hotel-availability.service';
import { addDays, hotelToday } from './engine/stay-dates';
import type { StayQuoteBody } from './types/availability.dto';

// The generated client is ESM; the service only needs Decimal-like amounts, Prisma.join and the destination enum.
class FakeDecimal {
  constructor(private readonly value: string) {}
  toFixed(digits: number) {
    return Number(this.value).toFixed(digits);
  }
}
jest.mock('generated/prisma/client', () => ({
  Prisma: { join: (values: unknown[]) => values },
  DestinatiosnEnum: { SHARM_EL_SHEIKH: 'SHARM_EL_SHEIKH' },
}));
jest.mock('../database/database.service', () => ({
  DatabaseService: class {},
}));
const Prisma = { Decimal: FakeDecimal };

const HOTEL_ID = '11111111-1111-4111-8111-111111111111';
const FAMILY_ID = '22222222-2222-4222-8222-222222222222';

const familyRoom = (overrides: Record<string, unknown> = {}) => ({
  id: FAMILY_ID,
  capacity: 4,
  adult_capacity: 2,
  child_capacity: 2,
  children_under_3_capacity: 1,
  children_under_6_capacity: 2,
  children_6_to_12_capacity: 2,
  free_child_count: 1,
  extra_child_nightly_rate: new Prisma.Decimal('15.00'),
  extra_child_nightly_rate_egp: new Prisma.Decimal('600.00'),
  price: new Prisma.Decimal('150.00'),
  price_egp: new Prisma.Decimal('6000.00'),
  ...overrides,
});

type CalendarRow = {
  room_id: string;
  stay_date: string;
  available_units: number;
  rate_override_usd: string | null;
  rate_override_egp: string | null;
};

function serviceWith(
  room: ReturnType<typeof familyRoom>,
  rows: CalendarRow[] = [],
) {
  const db = {
    hotels: {
      findFirst: jest.fn().mockResolvedValue({
        id: HOTEL_ID,
        rooms: [room],
        addons: [],
      }),
      findMany: jest
        .fn()
        .mockResolvedValueOnce([{ id: HOTEL_ID, rooms: [room] }])
        .mockResolvedValueOnce([{ id: HOTEL_ID }]),
    },
    $queryRaw: jest.fn().mockResolvedValue(rows),
    handleQueryPagination: () => ({ skip: 0, take: 20, page: 1 }),
    formatPaginationResponse: () => ({}),
  };
  return new HotelAvailabilityService(db as unknown as DatabaseService);
}

const checkIn = addDays(hotelToday(), 10);
const checkOut = addDays(checkIn, 3);

const quoteBody = (overrides: Partial<StayQuoteBody> = {}): StayQuoteBody => ({
  check_in: checkIn,
  check_out: checkOut,
  adults: 2,
  children: 2,
  child_ages: [4, 7],
  visitor_category: 'other',
  ...overrides,
});

async function errorCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return ((error as HttpException).getResponse() as { code: string }).code;
  }
  throw new Error('expected the request to fail');
}

describe('HotelAvailabilityService child fees and capacity', () => {
  it('charges one extra child for three nights in one room (USD and EGP)', async () => {
    const usd = await serviceWith(familyRoom()).quote(
      HOTEL_ID,
      quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
    );
    expect(usd).toMatchObject({
      currency: 'USD',
      nights: 3,
      room_total: '450.00',
      addons_total: '0.00',
      extra_children_total: '45.00',
      total: '495.00',
      pricing_status: 'PRICED',
      rooms: [
        {
          room_id: FAMILY_ID,
          quantity: 1,
          subtotal: '450.00',
          extra_children: {
            count: 1,
            unit_nightly_rate: '15.00',
            subtotal: '45.00',
          },
        },
      ],
    });
    const egp = await serviceWith(familyRoom()).quote(
      HOTEL_ID,
      quoteBody({
        visitor_category: 'egyptian-resident',
        rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
      }),
    );
    expect(egp.rooms[0].extra_children?.subtotal).toBe('1800.00');
    expect(egp.extra_children_total).toBe('1800.00');
  });

  it('splits the children across two allowances when two units are requested', async () => {
    const quote = await serviceWith(familyRoom()).quote(
      HOTEL_ID,
      quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 2 }] }),
    );
    expect(quote.rooms).toHaveLength(1);
    expect(quote.rooms[0].quantity).toBe(2);
    expect(quote.rooms[0].extra_children).toBeUndefined();
    expect(quote.extra_children_total).toBe('0.00');
    expect(quote.total).toBe('900.00');
  });

  it('returns fresh occupancy limits for each available room type', async () => {
    const quote = await serviceWith(familyRoom({ child_capacity: null })).quote(
      HOTEL_ID,
      quoteBody({ children: 1, child_ages: [7] }),
    );
    expect(quote.available_room_types[0]).toMatchObject({
      room_id: FAMILY_ID,
      capacity: 4,
      adult_capacity: 2,
      child_capacity: null,
      children_under_3_capacity: 1,
      children_under_6_capacity: 2,
      children_6_to_12_capacity: 2,
    });
  });

  it('rejects one unit for three adults and one child, and recommends two', async () => {
    const party = { adults: 3, children: 1, child_ages: [7] };
    expect(
      await errorCode(
        serviceWith(familyRoom()).quote(
          HOTEL_ID,
          quoteBody({ ...party, rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
        ),
      ),
    ).toBe('ROOM_CAPACITY_EXCEEDED');
    const recommended = await serviceWith(familyRoom()).quote(
      HOTEL_ID,
      quoteBody(party),
    );
    expect(recommended.rooms).toMatchObject([
      { room_id: FAMILY_ID, quantity: 2 },
    ]);
  });

  it('accepts an exact two-unit selection when every night has available_units 1', async () => {
    const openOne = [0, 1, 2].map((offset) => ({
      room_id: FAMILY_ID,
      stay_date: addDays(checkIn, offset),
      available_units: 1,
      rate_override_usd: null,
      rate_override_egp: null,
    }));
    const quote = await serviceWith(familyRoom(), openOne).quote(
      HOTEL_ID,
      quoteBody({
        adults: 3,
        children: 1,
        child_ages: [7],
        rooms: [{ room_id: FAMILY_ID, quantity: 2 }],
      }),
    );
    expect(quote.rooms).toMatchObject([{ room_id: FAMILY_ID, quantity: 2 }]);
    expect(quote.available_room_types[0].max_quantity).toBe(4);
  });

  it('rejects an age-band mismatch as a capacity error', async () => {
    expect(
      await errorCode(
        serviceWith(familyRoom()).quote(
          HOTEL_ID,
          quoteBody({
            child_ages: [1, 2],
            rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
          }),
        ),
      ),
    ).toBe('ROOM_CAPACITY_EXCEEDED');
  });

  it('keeps stock and date conflicts as STAY_UNAVAILABLE', async () => {
    const closed = [
      {
        room_id: FAMILY_ID,
        stay_date: addDays(checkIn, 1),
        available_units: 0,
        rate_override_usd: null,
        rate_override_egp: null,
      },
    ];
    expect(
      await errorCode(
        serviceWith(familyRoom(), closed).quote(
          HOTEL_ID,
          quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
        ),
      ),
    ).toBe('STAY_UNAVAILABLE');
  });

  it('is on request only when a child above the allowance has no rate', async () => {
    const noUsd = familyRoom({ extra_child_nightly_rate: null });
    const within = await serviceWith(noUsd).quote(
      HOTEL_ID,
      quoteBody({ children: 1, child_ages: [7] }),
    );
    expect(within.pricing_status).toBe('PRICED');
    expect(within.extra_children_total).toBe('0.00');
    const above = await serviceWith(noUsd).quote(
      HOTEL_ID,
      quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
    );
    expect(above).toMatchObject({
      pricing_status: 'ON_REQUEST',
      room_total: '450.00',
      extra_children_total: null,
      total: null,
      rooms: [
        {
          extra_children: { count: 1, unit_nightly_rate: null, subtotal: null },
        },
      ],
    });
  });

  it('prices an explicit zero rate as a zero surcharge', async () => {
    const quote = await serviceWith(
      familyRoom({ extra_child_nightly_rate: new Prisma.Decimal('0.00') }),
    ).quote(
      HOTEL_ID,
      quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
    );
    expect(quote.pricing_status).toBe('PRICED');
    expect(quote.rooms[0].extra_children).toEqual({
      count: 1,
      unit_nightly_rate: '0.00',
      subtotal: '0.00',
    });
    expect(quote.total).toBe('450.00');
  });

  it('keeps a legacy room without an allowance priced as before', async () => {
    const quote = await serviceWith(
      familyRoom({
        free_child_count: null,
        extra_child_nightly_rate: null,
        extra_child_nightly_rate_egp: null,
      }),
    ).quote(
      HOTEL_ID,
      quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
    );
    expect(quote.extra_children_total).toBe('0.00');
    expect(quote.total).toBe('450.00');
  });

  it('includes the same child fee in search and calendar totals', async () => {
    const search = await serviceWith(familyRoom()).search({
      destination: 'SHARM_EL_SHEIKH',
      check_in: checkIn,
      check_out: checkOut,
      adults: 2,
      children: 2,
      child_ages: [4, 7],
      visitor_category: 'other',
      page: 1,
      limit: 20,
    });
    // One unit costs 450 + 45; two units cost 900, so the recommendation is one unit.
    expect(search.data[0].stay_offer).toMatchObject({
      total: '495.00',
      rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
    });
    const calendar = await serviceWith(familyRoom()).stayCalendar(HOTEL_ID, {
      from: checkIn,
      to: addDays(checkIn, 1),
      adults: 2,
      children: 2,
      child_ages: [4, 7],
      visitor_category: 'other',
    });
    expect(calendar.days[0]).toEqual({
      date: checkIn,
      available: true,
      total: '165.00',
    });
  });
});
