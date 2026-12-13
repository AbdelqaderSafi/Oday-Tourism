import { HttpException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { HotelAvailabilityService } from './hotel-availability.service';
import * as occupancy from './engine/occupancy';
import * as roomAllocation from './engine/room-allocation';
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

  it('prices an exemption policy ahead of the legacy fee, with the policy rate in extra_children', async () => {
    const room = familyRoom({
      child_fee_policy: {
        free_under_by_slot: [4, 7],
        nightly_rate: '40.00',
        nightly_rate_egp: null,
      },
    });
    const free = await serviceWith(room).quote(
      HOTEL_ID,
      quoteBody({
        child_ages: [3, 6],
        rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
      }),
    );
    expect(free.extra_children_total).toBe('0.00');
    const paid = await serviceWith(room).quote(
      HOTEL_ID,
      quoteBody({
        child_ages: [4, 4],
        rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
      }),
    );
    expect(paid).toMatchObject({
      extra_children_total: '120.00',
      total: '570.00',
      rooms: [
        {
          extra_children: {
            count: 1,
            unit_nightly_rate: '40.00',
            subtotal: '120.00',
          },
        },
      ],
    });
  });

  it('prices age rates per child, omits extra_children, and returns the slots', async () => {
    const room = familyRoom({
      child_age_slots: [3, 12],
      child_age_rates: [
        { age: 2, nightly_rate: '0.00', nightly_rate_egp: '0.00' },
        { age: 10, nightly_rate: '40.00', nightly_rate_egp: null },
      ],
    });
    const quote = await serviceWith(room).quote(
      HOTEL_ID,
      quoteBody({
        child_ages: [2, 10],
        rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
      }),
    );
    expect(quote.extra_children_total).toBe('120.00');
    expect(quote.total).toBe('570.00');
    expect(quote.rooms[0].extra_children).toBeUndefined();
    expect(quote.available_room_types[0].child_age_slots).toEqual([3, 12]);
    expect(
      await errorCode(
        serviceWith(room).quote(
          HOTEL_ID,
          quoteBody({
            child_ages: [4, 10],
            rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
          }),
        ),
      ),
    ).toBe('ROOM_CAPACITY_EXCEEDED');
    const egp = await serviceWith(room).quote(
      HOTEL_ID,
      quoteBody({
        child_ages: [2, 10],
        visitor_category: 'egyptian-resident',
        rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
      }),
    );
    expect(egp).toMatchObject({
      pricing_status: 'ON_REQUEST',
      extra_children_total: null,
      total: null,
    });
  });

  it('requires ages for a selected room with age rules, whatever REQUIRE_CHILD_AGES says', async () => {
    const room = familyRoom({ child_age_slots: [12, 12] });
    expect(
      await errorCode(
        serviceWith(room).quote(
          HOTEL_ID,
          quoteBody({
            child_ages: undefined,
            rooms: [{ room_id: FAMILY_ID, quantity: 1 }],
          }),
        ),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      await errorCode(
        serviceWith(room).quote(HOTEL_ID, quoteBody({ child_ages: undefined })),
      ),
    ).toBe('STAY_UNAVAILABLE');
    const legacy = await serviceWith(familyRoom()).quote(
      HOTEL_ID,
      quoteBody({ children: 1, child_ages: undefined }),
    );
    expect(legacy.rooms[0].room_id).toBe(FAMILY_ID);
  });

  it('answers STAY_UNAVAILABLE, not a capacity error, when the search budget runs out', async () => {
    const spy = jest
      .spyOn(occupancy, 'createWorkBudget')
      .mockImplementation(() => ({ remaining: 0 }));
    try {
      const room = familyRoom({ child_age_slots: [12, 12] });
      const exact = serviceWith(room).quote(
        HOTEL_ID,
        quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
      );
      expect(await errorCode(exact)).toBe('STAY_UNAVAILABLE');
      expect(
        await errorCode(serviceWith(room).quote(HOTEL_ID, quoteBody())),
      ).toBe('STAY_UNAVAILABLE');
      const legacy = await serviceWith(familyRoom()).quote(
        HOTEL_ID,
        quoteBody({ rooms: [{ room_id: FAMILY_ID, quantity: 1 }] }),
      );
      expect(legacy.total).toBe('495.00');
    } finally {
      spy.mockRestore();
    }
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

  it('shares one work budget across every hotel in a search', async () => {
    const hotelB = '33333333-3333-4333-8333-333333333333';
    const roomB = '44444444-4444-4444-8444-444444444444';
    const budget = { remaining: 77 };
    const create = jest
      .spyOn(occupancy, 'createWorkBudget')
      .mockReturnValue(budget);
    const choose = jest
      .spyOn(roomAllocation, 'chooseAllocation')
      .mockReturnValue(null);
    const db = {
      hotels: {
        findMany: jest.fn().mockResolvedValue([
          { id: HOTEL_ID, rooms: [familyRoom()] },
          { id: hotelB, rooms: [familyRoom({ id: roomB })] },
        ]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      handleQueryPagination: () => ({ skip: 0, take: 20, page: 1 }),
      formatPaginationResponse: () => ({}),
    };
    try {
      await new HotelAvailabilityService(
        db as unknown as DatabaseService,
      ).search({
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
      expect(create).toHaveBeenCalledTimes(1);
      expect(choose.mock.calls.map((call) => call[2])).toEqual([
        budget,
        budget,
      ]);
    } finally {
      create.mockRestore();
      choose.mockRestore();
    }
  });
});
