import { AgePricing, exemptCount, fitsChildSlots } from './child-rules';
import {
  AllocationTooComplex,
  assignParty,
  createWorkBudget,
  HostUnit,
  NO_LIMITS,
  Party,
} from './occupancy';
import {
  AllocationCandidate,
  assignSelection,
  chooseAllocation,
  compareIds,
  compareRoomPicks,
  RoomPick,
} from './room-allocation';
import { nightOffers } from './stay-calendar';
import { priceStay, roomStayTerms, RoomTypeStock } from './stay-pricing';

const family = (adults: number, childAges: number[]): Party => ({
  adults,
  children: childAges.length,
  childAges,
});

const exemption = (
  cutoffs: (number | null)[],
  stayRate: number | null,
): AgePricing => ({
  kind: 'exemption',
  cutoffs,
  nightlyRate: stayRate,
  stayRate,
});

describe('exemptCount (exclusive cutoffs, one child per cutoff)', () => {
  it.each([
    [[2, 2], 2],
    [[3, 6], 2],
    [[6, 3], 2],
    [[4, 4], 1],
    [[3, 10], 1],
    [[10, 3], 1],
    [[10], 0],
  ])('policy [4, 7] exempts %j -> %i', (ages, free) => {
    expect(exemptCount(ages, [4, 7])).toBe(free);
  });

  it('applies the inclusive dashboard labels through exclusive cutoffs', () => {
    expect(exemptCount([3], [4])).toBe(1);
    expect(exemptCount([4], [4])).toBe(0);
    expect(exemptCount([6], [7])).toBe(1);
    expect(exemptCount([7], [7])).toBe(0);
    expect(exemptCount([12], [13])).toBe(1);
    expect(exemptCount([12], [12])).toBe(0);
  });

  it('ignores null slots and allows repeated cutoffs', () => {
    expect(exemptCount([2, 2], [4, null])).toBe(1);
    expect(exemptCount([2, 2], [null, null])).toBe(0);
    expect(exemptCount([3, 3], [4, 4])).toBe(2);
  });

  it('maximises exemptions regardless of slot order', () => {
    expect(exemptCount([5, 2], [3, 7])).toBe(2);
    expect(exemptCount([5, 2], [7, 3])).toBe(2);
  });
});

describe('fitsChildSlots', () => {
  it('needs a distinct slot above each age, oldest child first', () => {
    expect(fitsChildSlots([1, 2], [3, 12])).toBe(true);
    expect(fitsChildSlots([2, 10], [12, 3])).toBe(true);
    expect(fitsChildSlots([4, 10], [3, 12])).toBe(false);
    expect(fitsChildSlots([12], [3, 12])).toBe(false);
    expect(fitsChildSlots([12], [13])).toBe(true);
    expect(fitsChildSlots([2, 2, 2], [3, 12])).toBe(false);
    expect(fitsChildSlots([], [3])).toBe(true);
  });
});

describe('assignParty with an exemption policy', () => {
  // The handoff's boundary room: capacity 4, two adults, two child places, free_under_by_slot [4, 4], 40.00 a night.
  const room = (cutoffs: (number | null)[]): HostUnit => ({
    capacity: 4,
    limits: { ...NO_LIMITS, adults: 2, children: 2 },
    agePricing: exemption(cutoffs, 4000),
  });

  it.each([
    [[3, 3], 0],
    [[3, 10], 4000],
    [[10, 3], 4000],
    [[4, 4], 8000],
    [[10], 4000],
  ])('cutoffs [4, 4]: ages %j pay %i a night', (ages, fee) => {
    expect(assignParty([room([4, 4])], family(2, ages))?.fee).toBe(fee);
  });

  it('matches the sample policy [4, 7] table', () => {
    const sample = room([4, 7]);
    expect(assignParty([sample], family(2, [2, 2]))?.fee).toBe(0);
    expect(assignParty([sample], family(2, [3, 6]))?.fee).toBe(0);
    expect(assignParty([sample], family(2, [4, 4]))?.fee).toBe(4000);
    expect(assignParty([sample], family(2, [3, 10]))?.fee).toBe(4000);
    expect(assignParty([sample], family(2, [10]))?.fee).toBe(4000);
    expect(assignParty([sample], family(2, [1, 2, 3]))).toBeNull();
  });

  it('never lets an exemption decide whether a child fits', () => {
    const small: HostUnit = {
      ...room([13, 13]),
      limits: { ...NO_LIMITS, adults: 2, children: 1 },
    };
    expect(assignParty([small], family(2, [2, 2]))).toBeNull();
  });

  it('is on request only when a paid child has no rate in the tariff', () => {
    const noRate: HostUnit = {
      ...room([4, 4]),
      agePricing: exemption([4, 4], null),
    };
    expect(assignParty([noRate], family(2, [3, 3]))?.fee).toBe(0);
    expect(assignParty([noRate], family(2, [3, 10]))?.fee).toBeNull();
  });

  it('spreads children across units to use more exemptions', () => {
    const one: HostUnit = {
      capacity: 3,
      limits: { ...NO_LIMITS, children: 2 },
      agePricing: exemption([4], 4000),
    };
    expect(assignParty([one, one], family(2, [2, 3]))).toMatchObject({
      children: [1, 1],
      fee: 0,
    });
  });
});

describe('assignParty with child age slots and age rates (Tanoak compatibility)', () => {
  const tanoakRates = (nights: number, egp: number | null = null) =>
    new Map<number, number | null>(
      Array.from({ length: 12 }, (_, age) => [
        age,
        age < 3 ? 0 : egp === null ? 4000 * nights : egp * nights,
      ]),
    );
  const tanoak = (nights = 1): HostUnit => ({
    capacity: 4,
    limits: { ...NO_LIMITS, adults: 2, children: 2, under3: 0 },
    childSlots: [3, 12],
    agePricing: { kind: 'ages', stayRates: tanoakRates(nights) },
  });

  it.each([
    [[1, 2], 1, 0],
    [[3], 1, 4000],
    [[10], 1, 4000],
    [[2, 10], 2, 8000],
  ])('ages %j for %i night(s) cost %i', (ages, nights, fee) => {
    expect(assignParty([tanoak(nights)], family(2, ages))?.fee).toBe(fee);
  });

  it('has no valid allocation for ages 4 and 10, or for a 12-year-old', () => {
    expect(assignParty([tanoak()], family(2, [4, 10]))).toBeNull();
    expect(assignParty([tanoak()], family(2, [12]))).toBeNull();
  });

  it('lets the slots supersede the legacy age bands (under3 is 0 here)', () => {
    expect(assignParty([tanoak()], family(2, [1]))).not.toBeNull();
  });

  it('is on request for a missing age rule or a null rate', () => {
    const egpMissing: HostUnit = {
      ...tanoak(),
      agePricing: {
        kind: 'ages',
        stayRates: new Map<number, number | null>([
          [0, 0],
          [1, 0],
          [2, 0],
          [3, null],
        ]),
      },
    };
    expect(assignParty([egpMissing], family(2, [2]))?.fee).toBe(0);
    expect(assignParty([egpMissing], family(2, [3]))?.fee).toBeNull();
    expect(assignParty([egpMissing], family(2, [10]))?.fee).toBeNull();
  });

  it('requires ages for rooms with age rules', () => {
    expect(
      assignParty([tanoak()], { adults: 2, children: 1, childAges: null }),
    ).toBeNull();
  });
});

// Independent oracle: every guest-to-unit assignment, every slot permutation, every exemption matching.
function bruteForce(
  units: HostUnit[],
  party: Party,
): { fee: number | null } | null {
  const ages = party.childAges ?? [];
  const guests = [...Array<number>(party.adults).fill(-1), ...ages];
  const within = (count: number, limit: number | null) =>
    limit === null || count <= limit;
  const permutations = (items: number[]): number[][] =>
    items.length <= 1
      ? [items]
      : items.flatMap((item, index) =>
          permutations(items.filter((_, other) => other !== index)).map(
            (rest) => [item, ...rest],
          ),
        );
  const slotsFit = (kids: number[], slots: number[]) =>
    kids.length <= slots.length &&
    permutations(slots).some((order) =>
      kids.every((age, index) => order[index] > age),
    );
  const maxExempt = (kids: number[], cutoffs: number[]): number => {
    if (!kids.length) return 0;
    const [first, ...rest] = kids;
    let best = maxExempt(rest, cutoffs);
    cutoffs.forEach((cutoff, index) => {
      if (first < cutoff)
        best = Math.max(
          best,
          1 +
            maxExempt(
              rest,
              cutoffs.filter((_, other) => other !== index),
            ),
        );
    });
    return best;
  };
  let best: { unknown: number; fee: number } | null = null;
  const placement: number[] = [];
  const visit = (index: number) => {
    if (index === guests.length) {
      let unknown = 0;
      let fee = 0;
      for (const [u, room] of units.entries()) {
        const here = guests.filter((_, g) => placement[g] === u);
        const kids = here.filter((age) => age >= 0);
        const { limits } = room;
        if (here.length < 1 || here.length > room.capacity) return;
        if (!within(here.length - kids.length, limits.adults)) return;
        if (!within(kids.length, limits.children)) return;
        if (room.childSlots?.length) {
          if (!slotsFit(kids, room.childSlots)) return;
        } else if (
          !within(kids.filter((a) => a <= 2).length, limits.under3) ||
          !within(kids.filter((a) => a >= 3 && a <= 5).length, limits.under6) ||
          !within(kids.filter((a) => a >= 6).length, limits.age6to12)
        )
          return;
        const pricing = room.agePricing;
        if (pricing?.kind === 'exemption') {
          const paid =
            kids.length -
            maxExempt(
              kids,
              pricing.cutoffs.filter((c): c is number => c !== null),
            );
          if (paid && pricing.stayRate === null) unknown += paid;
          else fee += paid * (pricing.stayRate ?? 0);
        } else if (pricing?.kind === 'ages') {
          for (const age of kids) {
            const rate = pricing.stayRates.get(age);
            if (rate === undefined || rate === null) unknown++;
            else fee += rate;
          }
        } else if (room.childFee) {
          const paid = Math.max(0, kids.length - room.childFee.free);
          if (paid && room.childFee.stayRate === null) unknown += paid;
          else fee += paid * (room.childFee.stayRate ?? 0);
        }
      }
      if (
        !best ||
        unknown < best.unknown ||
        (unknown === best.unknown && fee < best.fee)
      )
        best = { unknown, fee };
      return;
    }
    for (let u = 0; u < units.length; u++) {
      placement[index] = u;
      visit(index + 1);
    }
  };
  if (party.adults >= 1) visit(0);
  if (!best) return null;
  const found = best as { unknown: number; fee: number };
  return { fee: found.unknown ? null : found.fee };
}

describe('assignParty with age rules against brute force', () => {
  it('finds the same cheapest fee on random small inputs', () => {
    let state = 20261213;
    const random = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const pick = (min: number, max: number) =>
      min + Math.floor(random() * (max - min + 1));
    const maybe = (max: number) => (random() < 0.5 ? null : pick(0, max));
    const cutoff = () => [3, 4, 6, 7, 12, 13][pick(0, 5)];
    const rate = () => (random() < 0.2 ? null : pick(0, 4) * 100);
    for (let run = 0; run < 600; run++) {
      const units = Array.from({ length: pick(1, 3) }, (): HostUnit => {
        const children = pick(0, 3);
        const kind = pick(0, 3);
        return {
          capacity: pick(1, 4),
          limits: {
            adults: random() < 0.5 ? null : pick(1, 3),
            children,
            under3: maybe(2),
            under6: maybe(2),
            age6to12: maybe(2),
          },
          childSlots:
            random() < 0.4
              ? Array.from(
                  { length: children },
                  () => [3, 6, 12, 13][pick(0, 3)],
                )
              : [],
          agePricing:
            kind === 0
              ? exemption(
                  Array.from({ length: children }, () =>
                    random() < 0.2 ? null : cutoff(),
                  ),
                  rate(),
                )
              : kind === 1
                ? {
                    kind: 'ages',
                    stayRates: new Map(
                      Array.from({ length: 13 }, (_, age) => age)
                        .filter(() => random() < 0.8)
                        .map((age) => [age, rate()]),
                    ),
                  }
                : null,
          childFee: kind === 2 ? { free: pick(0, 2), stayRate: rate() } : null,
        };
      });
      const party = family(
        pick(1, 3),
        Array.from({ length: pick(0, 3) }, () => pick(0, 12)),
      );
      const result = assignParty(units, party);
      expect({ run, fee: result && { fee: result.fee } }).toEqual({
        run,
        fee: bruteForce(units, party),
      });
    }
  });
});

describe('age classes in the exact search', () => {
  it('keeps ages on both sides of a slot cutoff apart', () => {
    // Without the 12 boundary, ages 11 and 12 would share a class and both fit slots [12, 12].
    const slotsOnly: HostUnit = {
      capacity: 3,
      limits: NO_LIMITS,
      childSlots: [12, 12],
    };
    expect(assignParty([slotsOnly], family(1, [11, 12]))).toBeNull();
    expect(assignParty([slotsOnly], family(1, [11, 11]))).not.toBeNull();
  });
});

describe('chooseAllocation with age rules against per-plan evaluation', () => {
  // Every plan evaluated on its own (fresh search, no shared memo), ranked like bestPlan.
  function perPlan(candidates: AllocationCandidate[], party: Party) {
    const types = [...candidates].sort((a, b) =>
      compareIds(a.roomId, b.roomId),
    );
    const options: {
      rooms: RoomPick[];
      count: number;
      total: number | null;
    }[] = [];
    const visit = (index: number, rooms: RoomPick[], count: number) => {
      if (index === types.length) {
        if (!count) return;
        const units = rooms.flatMap(({ roomId, quantity }) => {
          const type = types.find(
            (t) => t.roomId === roomId,
          ) as AllocationCandidate;
          return Array.from({ length: quantity }, () => ({ ...type }));
        });
        const assignment = assignParty(units, party);
        if (!assignment) return;
        const roomCost = rooms.reduce(
          (sum, pick) => {
            const rate = types.find(
              (t) => t.roomId === pick.roomId,
            )?.unitStayTotal;
            return sum === null || rate === null || rate === undefined
              ? null
              : sum + rate * pick.quantity;
          },
          0 as number | null,
        );
        options.push({
          rooms,
          count,
          total:
            roomCost === null || assignment.fee === null
              ? null
              : roomCost + assignment.fee,
        });
        return;
      }
      const type = types[index];
      visit(index + 1, rooms, count);
      for (let q = 1; q <= type.maxQuantity; q++)
        visit(
          index + 1,
          [...rooms, { roomId: type.roomId, quantity: q }],
          count + q,
        );
    };
    visit(0, [], 0);
    const priced = options.filter((option) => option.total !== null);
    const pool = priced.length ? priced : options;
    const [best] = [...pool].sort(
      (a, b) =>
        (a.total ?? 0) - (b.total ?? 0) ||
        a.count - b.count ||
        compareRoomPicks(a.rooms, b.rooms),
    );
    return best
      ? { rooms: best.rooms, total: priced.length ? best.total : null }
      : null;
  }

  it('matches on random hotels whose plans share room prefixes', () => {
    let state = 77;
    const random = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const pick = (min: number, max: number) =>
      min + Math.floor(random() * (max - min + 1));
    for (let run = 0; run < 250; run++) {
      const candidates = Array.from(
        { length: pick(2, 3) },
        (_, i): AllocationCandidate => {
          const children = pick(0, 2);
          return {
            roomId: `r${i}`,
            capacity: pick(1, 3),
            maxQuantity: pick(1, 2),
            unitStayTotal: random() < 0.15 ? null : pick(1, 5) * 100,
            limits: { ...NO_LIMITS, children },
            childSlots:
              random() < 0.5
                ? Array.from(
                    { length: children },
                    () => [3, 6, 12, 13][pick(0, 3)],
                  )
                : [],
            agePricing:
              random() < 0.5
                ? exemption(
                    Array.from(
                      { length: children },
                      () => [4, 7, 13][pick(0, 2)],
                    ),
                    pick(0, 3) * 50,
                  )
                : {
                    kind: 'ages',
                    stayRates: new Map(
                      Array.from({ length: 13 }, (_, age) => [
                        age,
                        pick(0, 3) * 25,
                      ]),
                    ),
                  },
          };
        },
      );
      const party = family(
        pick(1, 2),
        Array.from({ length: pick(0, 3) }, () => pick(0, 12)),
      );
      expect({ run, result: chooseAllocation(candidates, party) }).toEqual({
        run,
        result: perPlan(candidates, party),
      });
    }
  });
});

describe('search step budget', () => {
  const distinctRates: AgePricing = {
    kind: 'ages',
    stayRates: new Map(
      Array.from({ length: 13 }, (_, age) => [age, 100 + age]),
    ),
  };
  const heavy = (i: number): AllocationCandidate => ({
    roomId: `r${i}`,
    capacity: 2 + (i % 3),
    maxQuantity: 20,
    unitStayTotal: 1000 + i,
    limits: { ...NO_LIMITS, children: 2 },
    childSlots: i % 2 ? [3, 12] : [],
    agePricing: distinctRates,
  });
  const crowd = family(
    2,
    Array.from({ length: 18 }, (_, i) => i % 13),
  );

  it('gives up quickly on an adversarial party instead of hanging', () => {
    const started = Date.now();
    expect(chooseAllocation([heavy(0), heavy(1), heavy(2)], crowd)).toBeNull();
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('answers unavailable rather than a partial plan when the budget runs out', () => {
    const tanoakLike: AllocationCandidate = {
      ...heavy(1),
      maxQuantity: 4,
    };
    const party = family(2, [2, 10]);
    expect(chooseAllocation([tanoakLike], party)).not.toBeNull();
    expect(
      chooseAllocation([tanoakLike], party, createWorkBudget(0)),
    ).toBeNull();
    expect(() =>
      assignSelection(
        [{ roomId: 'r1', quantity: 2 }],
        [tanoakLike],
        party,
        createWorkBudget(0),
      ),
    ).toThrow(AllocationTooComplex);
  });

  it('spends no budget on rooms without age rules', () => {
    const legacy: AllocationCandidate = {
      roomId: 'legacy',
      capacity: 4,
      maxQuantity: 4,
      unitStayTotal: 1000,
      limits: NO_LIMITS,
      childFee: { free: 1, stayRate: 100 },
    };
    const budget = createWorkBudget(0);
    expect(chooseAllocation([legacy], family(2, [2, 10]), budget)).toEqual({
      rooms: [{ roomId: 'legacy', quantity: 1 }],
      total: 1100,
    });
    expect(budget.remaining).toBe(0);
  });

  it('shares one budget across the nights of a calendar', () => {
    const stock: RoomTypeStock = {
      roomId: 'r1',
      capacity: 4,
      limits: { ...NO_LIMITS, children: 2 },
      baseRates: { USD: 1000, EGP: null },
      childSlots: [12, 12],
      childAgeRates: [{ age: 10, rates: { USD: 100, EGP: null } }],
      nights: new Map(),
    };
    const dates = ['2026-12-20', '2026-12-21', '2026-12-22'];
    const budget = createWorkBudget(1_000);
    const open = nightOffers([stock], dates, family(2, [10]), 'USD', budget);
    expect(open.every((night) => night.available)).toBe(true);
    expect(
      nightOffers(
        [stock],
        dates,
        family(2, [10]),
        'USD',
        createWorkBudget(0),
      ).some((night) => night.available),
    ).toBe(false);
  });
});

describe('stay terms and quote lines for age rules', () => {
  const nights = ['2026-12-20', '2026-12-21'];
  const base: RoomTypeStock = {
    roomId: 'room-tanoak',
    capacity: 4,
    limits: { ...NO_LIMITS, adults: 2, children: 2 },
    baseRates: { USD: 10000, EGP: 400000 },
    childFee: { free: 1, nightlyRates: { USD: 1500, EGP: 60000 } },
    nights: new Map(),
  };
  const ageRates = [
    { age: 2, rates: { USD: 0, EGP: 0 } },
    { age: 10, rates: { USD: 4000, EGP: null } },
  ];
  const policy = { cutoffs: [4, 7], nightlyRates: { USD: 4000, EGP: null } };

  it('ranks the exemption policy over age rates over the legacy fee', () => {
    const party = family(2, [10]);
    const all = roomStayTerms(
      { ...base, childFeePolicy: policy, childAgeRates: ageRates },
      nights,
      party,
      'USD',
    );
    expect(all.agePricing?.kind).toBe('exemption');
    expect(all.childFee).toBeNull();
    const rates = roomStayTerms(
      { ...base, childAgeRates: ageRates },
      nights,
      party,
      'USD',
    );
    expect(rates.agePricing?.kind).toBe('ages');
    expect(rates.childFee).toBeNull();
    const legacy = roomStayTerms(base, nights, party, 'USD');
    expect(legacy.agePricing).toBeNull();
    expect(legacy.childFee?.free).toBe(1);
  });

  it('does not offer a room with age rules to children without ages', () => {
    const unknownAges = { adults: 2, children: 1, childAges: null };
    expect(
      roomStayTerms(
        { ...base, childSlots: [12, 12] },
        nights,
        unknownAges,
        'USD',
      ).maxQuantity,
    ).toBe(0);
    expect(roomStayTerms(base, nights, unknownAges, 'USD').maxQuantity).toBe(3);
    expect(
      roomStayTerms(
        { ...base, childSlots: [12, 12] },
        nights,
        { adults: 2, children: 0, childAges: null },
        'USD',
      ).maxQuantity,
    ).toBe(2);
  });

  it('omits extra_children for age-priced rooms but counts the fee once in the total', () => {
    const party = family(2, [2, 10]);
    const terms = roomStayTerms(
      { ...base, childAgeRates: ageRates },
      nights,
      party,
      'USD',
    );
    const rooms = [{ roomId: 'room-tanoak', quantity: 1 }];
    const placement = assignSelection(rooms, [terms], party);
    const quote = priceStay(rooms, [terms], [], 2, placement?.units);
    expect(quote.rooms[0].extraChildren).toBeNull();
    expect(quote.extraChildrenTotal).toBe(8000);
    expect(quote.total).toBe(20000 + 8000);
  });

  it('describes exemption fees with the policy rate in extra_children', () => {
    const party = family(2, [4, 4]);
    const terms = roomStayTerms(
      { ...base, childFeePolicy: policy },
      nights,
      party,
      'USD',
    );
    const rooms = [{ roomId: 'room-tanoak', quantity: 1 }];
    const placement = assignSelection(rooms, [terms], party);
    const quote = priceStay(rooms, [terms], [], 2, placement?.units);
    expect(quote.rooms[0].extraChildren).toEqual({
      count: 1,
      unitNightlyRate: 4000,
      subtotal: 8000,
    });
    expect(quote.extraChildrenTotal).toBe(8000);
  });

  it('keeps age-rate EGP on request when the business has not priced it', () => {
    const party = family(2, [10]);
    const terms = roomStayTerms(
      { ...base, childAgeRates: ageRates },
      nights,
      party,
      'EGP',
    );
    const rooms = [{ roomId: 'room-tanoak', quantity: 1 }];
    const placement = assignSelection(rooms, [terms], party);
    const quote = priceStay(rooms, [terms], [], 2, placement?.units);
    expect(quote.extraChildrenTotal).toBeNull();
    expect(quote.total).toBeNull();
  });
});
