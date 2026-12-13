import { assignParty, HostUnit, NO_LIMITS, Party } from './occupancy';
import {
  AllocationCandidate,
  assignSelection,
  chooseAllocation,
} from './room-allocation';
import { priceStay, roomStayTerms, RoomTypeStock } from './stay-pricing';

const family = (adults: number, childAges: number[]): Party => ({
  adults,
  children: childAges.length,
  childAges,
});

// The handoff example: four guests, two adults, two children, one child free, 15.00 USD / 600.00 EGP per night.
const familyLimits = {
  ...NO_LIMITS,
  adults: 2,
  children: 2,
  under3: 1,
  under6: 2,
  age6to12: 2,
};
const unit = (stayRate: number | null, free = 1): HostUnit => ({
  capacity: 4,
  limits: familyLimits,
  childFee: { free, stayRate },
});

const familyStock: RoomTypeStock = {
  roomId: 'room-family',
  capacity: 4,
  limits: familyLimits,
  baseRates: { USD: 15000, EGP: 600000 },
  childFee: { free: 1, nightlyRates: { USD: 1500, EGP: 60000 } },
  nights: new Map(),
};
const nights = ['2026-12-20', '2026-12-21', '2026-12-22'];

describe('assignParty with extra-child fees', () => {
  it('charges each child above the allowance once per room unit', () => {
    expect(assignParty([unit(4500)], family(2, [4, 7]))).toEqual({
      children: [2],
      charged: [1],
      fees: [4500],
      fee: 4500,
    });
  });

  it('splits children across units so each uses its own allowance', () => {
    expect(assignParty([unit(4500), unit(4500)], family(2, [4, 7]))).toEqual({
      children: [1, 1],
      charged: [0, 0],
      fees: [0, 0],
      fee: 0,
    });
  });

  it('treats a zero allowance as charging every child', () => {
    expect(assignParty([unit(4500, 0)], family(2, [4, 7]))?.fee).toBe(9000);
  });

  it('is on request only when a charged child has no rate', () => {
    expect(assignParty([unit(null)], family(2, [4]))).toEqual({
      children: [1],
      charged: [0],
      fees: [0],
      fee: 0,
    });
    expect(assignParty([unit(null)], family(2, [4, 7]))?.fee).toBeNull();
  });

  it('prices an explicit zero rate as a free extra child', () => {
    expect(assignParty([unit(0)], family(2, [4, 7]))).toMatchObject({
      charged: [1],
      fee: 0,
    });
  });

  it('keeps the legacy behaviour for a room without an allowance', () => {
    const legacy: HostUnit = { capacity: 4, limits: familyLimits };
    expect(assignParty([legacy], family(2, [4, 7]))?.fee).toBe(0);
  });

  it('still applies age-band limits to the actual placement', () => {
    expect(assignParty([unit(4500)], family(2, [2, 7]))).not.toBeNull();
    expect(assignParty([unit(4500)], family(2, [1, 2]))).toBeNull();
  });

  it('prefers a priced placement over a cheaper-looking one on request', () => {
    const priced: HostUnit = {
      capacity: 3,
      limits: NO_LIMITS,
      childFee: { free: 0, stayRate: 100 },
    };
    const unpriced: HostUnit = {
      capacity: 3,
      limits: NO_LIMITS,
      childFee: { free: 0, stayRate: null },
    };
    expect(assignParty([unpriced, priced], family(1, [5, 7]))).toEqual({
      children: [0, 2],
      charged: [0, 2],
      fees: [0, 200],
      fee: 200,
    });
  });
});

// Tries every guest-to-unit assignment. Returns null if none fits, else the best fee: priced placements first.
function bruteForceFee(
  units: HostUnit[],
  party: Party,
): { fee: number | null } | null {
  const ages = party.childAges ?? [];
  const guests = [...Array<number>(party.adults).fill(-1), ...ages];
  const within = (count: number, limit: number | null) =>
    limit === null || count <= limit;
  let best: { fee: number | null } | null = null;
  const placement: number[] = [];
  const visit = (index: number) => {
    if (index === guests.length) {
      let fee: number | null = 0;
      for (const [u, room] of units.entries()) {
        const here = guests.filter((_, g) => placement[g] === u);
        const kids = here.filter((age) => age >= 0);
        if (
          here.length < 1 ||
          here.length > room.capacity ||
          !within(here.length - kids.length, room.limits.adults) ||
          !within(kids.length, room.limits.children) ||
          !within(kids.filter((a) => a <= 2).length, room.limits.under3) ||
          !within(
            kids.filter((a) => a >= 3 && a <= 5).length,
            room.limits.under6,
          ) ||
          !within(kids.filter((a) => a >= 6).length, room.limits.age6to12)
        )
          return;
        const charged = room.childFee
          ? Math.max(0, kids.length - room.childFee.free)
          : 0;
        if (charged && fee !== null)
          fee =
            room.childFee?.stayRate == null
              ? null
              : fee + charged * room.childFee.stayRate;
      }
      const better =
        !best ||
        (best.fee === null && fee !== null) ||
        (best.fee !== null && fee !== null && fee < best.fee);
      if (better) best = { fee };
      return;
    }
    for (let u = 0; u < units.length; u++) {
      placement[index] = u;
      visit(index + 1);
    }
  };
  if (party.adults >= 1) visit(0);
  return best;
}

describe('assignParty against brute force', () => {
  it('finds the same cheapest fee on random small inputs', () => {
    let state = 20261205;
    const random = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const pick = (min: number, max: number) =>
      min + Math.floor(random() * (max - min + 1));
    const maybe = (max: number) => (random() < 0.4 ? null : pick(0, max));
    for (let run = 0; run < 500; run++) {
      const units = Array.from(
        { length: pick(1, 3) },
        (): HostUnit => ({
          capacity: pick(1, 4),
          limits: {
            adults: random() < 0.5 ? null : pick(1, 3),
            children: maybe(3),
            under3: maybe(2),
            under6: maybe(2),
            age6to12: maybe(2),
          },
          childFee:
            random() < 0.3
              ? null
              : {
                  free: pick(0, 2),
                  stayRate: random() < 0.25 ? null : pick(0, 5) * 100,
                },
        }),
      );
      const party = family(
        pick(1, 3),
        Array.from({ length: pick(0, 3) }, () => pick(0, 12)),
      );
      const result = assignParty(units, party);
      expect({ units, party, fee: result && { fee: result.fee } }).toEqual({
        units,
        party,
        fee: bruteForceFee(units, party),
      });
    }
  });
});

describe('chooseAllocation with extra-child fees', () => {
  const candidate = (
    roomId: string,
    unitStayTotal: number,
    stayRate: number | null,
  ): AllocationCandidate => ({
    roomId,
    capacity: 4,
    maxQuantity: 4,
    unitStayTotal,
    limits: NO_LIMITS,
    childFee: { free: 0, stayRate },
  });

  it('compares room rates and child fees together', () => {
    // a: 100 + 2 children x 80 = 260; b: 200 with free children.
    const cheapRoom = candidate('a', 100, 80);
    const freeKids = { ...candidate('b', 200, 0) };
    expect(chooseAllocation([cheapRoom, freeKids], family(2, [5, 7]))).toEqual({
      rooms: [{ roomId: 'b', quantity: 1 }],
      total: 200,
    });
  });

  it('falls back to on request when only an unpriced child fee fits', () => {
    expect(
      chooseAllocation([candidate('a', 100, null)], family(2, [5])),
    ).toEqual({ rooms: [{ roomId: 'a', quantity: 1 }], total: null });
  });

  it('places children in the exact selection without changing it', () => {
    const terms = roomStayTerms(familyStock, nights, family(2, [4, 7]), 'USD');
    const one = assignSelection(
      [{ roomId: 'room-family', quantity: 1 }],
      [terms],
      family(2, [4, 7]),
    );
    expect(one?.childFee).toBe(4500);
    const two = assignSelection(
      [{ roomId: 'room-family', quantity: 2 }],
      [terms],
      family(2, [4, 7]),
    );
    expect(two?.childFee).toBe(0);
    expect(two?.units).toHaveLength(2);
  });
});

describe('priceStay with extra-child fees', () => {
  const party = family(2, [4, 7]);
  const rooms = [{ roomId: 'room-family', quantity: 1 }];

  it.each([
    ['USD', 1500, 4500],
    ['EGP', 60000, 180000],
  ] as const)(
    'adds the %s surcharge for one room over three nights',
    (currency, nightly, subtotal) => {
      const terms = roomStayTerms(familyStock, nights, party, currency);
      const placement = assignSelection(rooms, [terms], party);
      const quote = priceStay(rooms, [terms], [], 3, placement?.units);
      expect(quote.rooms[0].extraChildren).toEqual({
        count: 1,
        unitNightlyRate: nightly,
        subtotal,
      });
      expect(quote.extraChildrenTotal).toBe(subtotal);
      expect(quote.total).toBe((quote.roomTotal as number) + subtotal);
    },
  );

  it('returns a zero surcharge and no line when no child is charged', () => {
    const terms = roomStayTerms(familyStock, nights, family(2, [4]), 'USD');
    const placement = assignSelection(rooms, [terms], family(2, [4]));
    const quote = priceStay(rooms, [terms], [], 3, placement?.units);
    expect(quote.rooms[0].extraChildren).toBeNull();
    expect(quote.extraChildrenTotal).toBe(0);
  });

  it('turns the surcharge and total on request when the tariff has no rate', () => {
    const noUsd: RoomTypeStock = {
      ...familyStock,
      childFee: { free: 1, nightlyRates: { USD: null, EGP: 60000 } },
    };
    const terms = roomStayTerms(noUsd, nights, party, 'USD');
    const placement = assignSelection(rooms, [terms], party);
    const quote = priceStay(rooms, [terms], [], 3, placement?.units);
    expect(quote.rooms[0].extraChildren).toEqual({
      count: 1,
      unitNightlyRate: null,
      subtotal: null,
    });
    expect(quote.extraChildrenTotal).toBeNull();
    expect(quote.total).toBeNull();
    expect(quote.roomTotal).toBe(45000);
  });
});
