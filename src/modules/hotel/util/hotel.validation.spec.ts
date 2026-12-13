// The generated client is ESM; validation only needs a Decimal-like class and the destination enum.
jest.mock('generated/prisma/client', () => {
  class Decimal {
    constructor(private readonly value: string) {}
    toString() {
      return this.value;
    }
    static isDecimal(value: unknown) {
      return value instanceof Decimal;
    }
  }
  return {
    Prisma: { Decimal },
    DestinatiosnEnum: { SHARM_EL_SHEIKH: 'SHARM_EL_SHEIKH' },
  };
});

import { occupancyIssues } from 'src/modules/utils/capacity.util';
import { updateHotelValidationSchema } from './hotel.validation';
import { stayQuoteBodySchema } from '../../hotel-availability/util/availability.validation';
import {
  addDays,
  hotelToday,
} from '../../hotel-availability/engine/stay-dates';

const ROOM_ID = '22222222-2222-4222-8222-222222222222';
const ASSET_ID = '33333333-3333-4333-8333-333333333333';

const fields = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('occupancyIssues for the extra-child policy', () => {
  const decimal = (value: string) => value as never;

  it('bounds the allowance by the child limit, else the capacity', () => {
    expect(
      occupancyIssues({ capacity: 4, child_capacity: 2, free_child_count: 3 }),
    ).toEqual([expect.objectContaining({ field: 'free_child_count' })]);
    expect(occupancyIssues({ capacity: 4, free_child_count: 4 })).toEqual([]);
    expect(occupancyIssues({ capacity: 4, free_child_count: 5 })).toHaveLength(
      1,
    );
  });

  it('catches a reduced child limit that invalidates an existing allowance', () => {
    expect(
      occupancyIssues({ capacity: 4, child_capacity: 0, free_child_count: 1 }),
    ).toEqual([expect.objectContaining({ field: 'free_child_count' })]);
  });

  it('accepts a zero allowance and rejects rates without an allowance', () => {
    expect(
      occupancyIssues({
        capacity: 4,
        free_child_count: 0,
        extra_child_nightly_rate: decimal('0.00'),
      }),
    ).toEqual([]);
    expect(
      occupancyIssues({
        capacity: 4,
        free_child_count: null,
        extra_child_nightly_rate_egp: decimal('600.00'),
      }),
    ).toEqual([
      expect.objectContaining({ field: 'extra_child_nightly_rate_egp' }),
    ]);
  });
});

describe('updateHotelValidationSchema room rows', () => {
  const parse = (rows: unknown[]) =>
    updateHotelValidationSchema.safeParse({
      rooms_write_mode: 'by_id',
      rooms: JSON.stringify(rows),
    });

  it('accepts a targeted tariff update and keeps omitted keys out', () => {
    const result = parse([{ id: ROOM_ID, extra_child_nightly_rate: '20.00' }]);
    expect(result.success).toBe(true);
    const [row] = result.data?.rooms ?? [];
    expect(
      String((row as Record<string, unknown>).extra_child_nightly_rate),
    ).toBe('20.00');
    expect(row).not.toHaveProperty('free_child_count');
    expect(row).not.toHaveProperty('photo_order');
  });

  it('keeps explicit nulls so the service can clear a rate or the policy', () => {
    const result = parse([
      { id: ROOM_ID, free_child_count: null, extra_child_nightly_rate: null },
    ]);
    expect(result.data?.rooms?.[0]).toMatchObject({
      free_child_count: null,
      extra_child_nightly_rate: null,
    });
  });

  it('rejects malformed rates and allowances', () => {
    expect(
      fields(parse([{ id: ROOM_ID, extra_child_nightly_rate: '15.005' }])),
    ).toContain('rooms.0.extra_child_nightly_rate');
    expect(fields(parse([{ id: ROOM_ID, free_child_count: -1 }]))).toContain(
      'rooms.0.free_child_count',
    );
  });

  it('rejects rates on a new room without an allowance', () => {
    const newRoom = {
      price: '100',
      price_egp: '4000',
      capacity: 4,
      extra_child_nightly_rate: '15.00',
      translations: [{ language: 'en', name: 'Family' }],
    };
    expect(fields(parse([newRoom]))).toContain(
      'rooms.0.extra_child_nightly_rate',
    );
  });

  it('parses photo_order entries and rejects mixed, duplicate or oversized galleries', () => {
    const ok = parse([
      {
        id: ROOM_ID,
        photo_order: [
          { asset_id: ASSET_ID },
          { upload_field: 'roomPhotos[0][1]' },
        ],
      },
    ]);
    expect(ok.data?.rooms?.[0]).toMatchObject({
      photo_order: [
        { asset_id: ASSET_ID },
        { upload_field: 'roomPhotos[0][1]' },
      ],
    });
    expect(
      parse([{ id: ROOM_ID, photo_order: [] }]).data?.rooms?.[0],
    ).toMatchObject({ photo_order: [] });
    expect(
      fields(
        parse([
          {
            id: ROOM_ID,
            photo_order: [{ asset_id: ASSET_ID, upload_field: 'x' }],
          },
        ]),
      ),
    ).toContain('rooms.0.photo_order.0');
    expect(
      fields(
        parse([
          {
            id: ROOM_ID,
            photo_order: [{ asset_id: ASSET_ID }, { asset_id: ASSET_ID }],
          },
        ]),
      ),
    ).toContain('rooms.0.photo_order');
    const eleven = Array.from({ length: 11 }, (_, index) => ({
      upload_field: `roomPhotos[0][${index}]`,
    }));
    expect(fields(parse([{ id: ROOM_ID, photo_order: eleven }]))).toContain(
      'rooms.0.photo_order',
    );
  });
});

describe('age-based child rules on room rows', () => {
  const parse = (rows: unknown[]) =>
    updateHotelValidationSchema.safeParse({
      rooms_write_mode: 'by_id',
      rooms: JSON.stringify(rows),
    });
  const row = (extra: object) => parse([{ id: ROOM_ID, ...extra }]);

  it('normalises a policy: amounts to two decimals, missing tariff to null', () => {
    const result = row({
      child_capacity: 2,
      child_fee_policy: { free_under_by_slot: [4, null], nightly_rate: 40 },
    });
    expect(result.data?.rooms?.[0]).toMatchObject({
      child_fee_policy: {
        free_under_by_slot: [4, null],
        nightly_rate: '40.00',
        nightly_rate_egp: null,
      },
    });
  });

  it('accepts every exemption cutoff and rejects others', () => {
    expect(
      row({
        child_capacity: 6,
        child_fee_policy: { free_under_by_slot: [3, 4, 6, 7, 12, 13] },
      }).success,
    ).toBe(true);
    expect(
      fields(
        row({
          child_capacity: 1,
          child_fee_policy: { free_under_by_slot: [5] },
        }),
      ),
    ).toContain('rooms.0.child_fee_policy.free_under_by_slot.0');
  });

  it('keeps an explicit null policy so the service can clear it', () => {
    expect(row({ child_fee_policy: null }).data?.rooms?.[0]).toMatchObject({
      child_fee_policy: null,
    });
    expect(row({}).data?.rooms?.[0]).not.toHaveProperty('child_fee_policy');
  });

  it('accepts slot cutoffs 3, 6, 12, 13 and [] but rejects null and other cutoffs', () => {
    expect(
      row({ child_capacity: 2, child_age_slots: [3, 13] }).data?.rooms?.[0],
    ).toMatchObject({ child_age_slots: [3, 13] });
    expect(row({ child_age_slots: [] }).data?.rooms?.[0]).toMatchObject({
      child_age_slots: [],
    });
    expect(fields(row({ child_age_slots: null }))).toContain(
      'rooms.0.child_age_slots',
    );
    expect(fields(row({ child_capacity: 1, child_age_slots: [4] }))).toContain(
      'rooms.0.child_age_slots.0',
    );
  });

  it('validates age rates: ages 0-12 once each, a price per rule, sorted output', () => {
    const ok = row({
      child_age_rates: [
        { age: 3, nightly_rate: '40', nightly_rate_egp: null },
        { age: 0, nightly_rate: '0.00', nightly_rate_egp: 0 },
      ],
    });
    expect(ok.data?.rooms?.[0]).toMatchObject({
      child_age_rates: [
        { age: 0, nightly_rate: '0.00', nightly_rate_egp: '0.00' },
        { age: 3, nightly_rate: '40.00', nightly_rate_egp: null },
      ],
    });
    expect(
      fields(
        row({
          child_age_rates: [
            { age: 3, nightly_rate: '1' },
            { age: 3, nightly_rate: '2' },
          ],
        }),
      ),
    ).toContain('rooms.0.child_age_rates');
    expect(
      fields(row({ child_age_rates: [{ age: 4, nightly_rate: null }] })),
    ).toContain('rooms.0.child_age_rates.0');
    expect(
      fields(row({ child_age_rates: [{ age: 13, nightly_rate: '1' }] })),
    ).toContain('rooms.0.child_age_rates.0.age');
    expect(fields(row({ child_age_rates: null }))).toContain(
      'rooms.0.child_age_rates',
    );
  });

  it('requires list lengths to match child_capacity on a new room', () => {
    const newRoom = (extra: object) =>
      parse([
        {
          price: '100',
          price_egp: '4000',
          capacity: 4,
          translations: [{ language: 'en', name: 'Family' }],
          ...extra,
        },
      ]);
    expect(
      newRoom({
        child_capacity: 2,
        child_fee_policy: { free_under_by_slot: [4, 7], nightly_rate: '40' },
        child_age_slots: [3, 12],
      }).success,
    ).toBe(true);
    expect(
      fields(
        newRoom({
          child_capacity: 2,
          child_fee_policy: { free_under_by_slot: [4] },
        }),
      ),
    ).toContain('rooms.0.child_fee_policy');
    expect(
      fields(newRoom({ child_fee_policy: { free_under_by_slot: [4] } })),
    ).toContain('rooms.0.child_fee_policy');
    expect(
      fields(newRoom({ child_capacity: 1, child_age_slots: [3, 12] })),
    ).toContain('rooms.0.child_age_slots');
    expect(
      fields(newRoom({ child_capacity: 2, child_age_slots: [12] })),
    ).toContain('rooms.0.child_age_slots');
    expect(
      fields(
        newRoom({
          child_capacity: 3,
          child_fee_policy: { free_under_by_slot: [4, 7] },
        }),
      ),
    ).toContain('rooms.0.child_fee_policy');
  });
});

describe('child ages on stay quotes', () => {
  const checkIn = addDays(hotelToday(), 10);
  const body = (children: number, child_ages?: number[]) =>
    stayQuoteBodySchema.safeParse({
      check_in: checkIn,
      check_out: addDays(checkIn, 3),
      adults: 2,
      children,
      child_ages,
      visitor_category: 'other',
    });

  it('accepts ages 0 through 12 and an omitted or empty list for no children', () => {
    expect(body(6, [0, 2, 3, 5, 6, 12]).success).toBe(true);
    expect(body(0).success).toBe(true);
    expect(body(0, []).success).toBe(true);
  });

  it('rejects age 13 and mismatched age counts', () => {
    expect(fields(body(1, [13]))).toContain('child_ages');
    expect(fields(body(2, [4]))).toContain('child_ages');
  });

  describe('with REQUIRE_CHILD_AGES=true', () => {
    const previous = process.env.REQUIRE_CHILD_AGES;
    beforeAll(() => (process.env.REQUIRE_CHILD_AGES = 'true'));
    afterAll(() => (process.env.REQUIRE_CHILD_AGES = previous));

    it('rejects absent ages for a booking with children', () => {
      expect(fields(body(2))).toContain('child_ages');
    });

    it('still accepts an omitted list for zero children', () => {
      expect(body(0).success).toBe(true);
    });
  });

  it('accepts absent ages while REQUIRE_CHILD_AGES is off', () => {
    const previous = process.env.REQUIRE_CHILD_AGES;
    process.env.REQUIRE_CHILD_AGES = 'false';
    try {
      expect(body(2).success).toBe(true);
    } finally {
      process.env.REQUIRE_CHILD_AGES = previous;
    }
  });
});
