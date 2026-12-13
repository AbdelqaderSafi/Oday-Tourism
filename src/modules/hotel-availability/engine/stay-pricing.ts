import { Cents, parseAmount } from './money';
import type { AgePricing } from './child-rules';
import type { ChildFee, OccupancyLimits, Party } from './occupancy';
import type { AssignedUnit, RoomPick } from './room-allocation';

export type Currency = 'USD' | 'EGP';
export type VisitorCategory = 'egyptian-resident' | 'other';
export type Rates = Record<Currency, Cents | null>;

export const VISITOR_CURRENCY: Record<VisitorCategory, Currency> = {
  'egyptian-resident': 'EGP',
  other: 'USD',
};

export type CalendarNight = { availableUnits: number; overrides: Rates };

// free is null when the room has no extra-child policy; a rate of 0 is a priced, free extra child.
export type ChildFeePolicy = { free: number | null; nightlyRates: Rates };

// Age rules: childSlots replace the age-band limits when nonempty; childFeePolicy outranks childAgeRates,
// which outrank the legacy childFee.
export type ChildExemptionPolicy = {
  cutoffs: (number | null)[];
  nightlyRates: Rates;
};
export type ChildAgeRate = { age: number; rates: Rates };

export type RoomTypeStock = {
  roomId: string;
  capacity: number;
  limits: OccupancyLimits;
  baseRates: Rates;
  childFee?: ChildFeePolicy;
  childSlots?: number[];
  childFeePolicy?: ChildExemptionPolicy | null;
  childAgeRates?: ChildAgeRate[];
  nights: ReadonlyMap<string, CalendarNight>;
};

export const requiresChildAges = (
  room: Pick<RoomTypeStock, 'childSlots' | 'childFeePolicy' | 'childAgeRates'>,
) =>
  Boolean(room.childSlots?.length) ||
  Boolean(room.childFeePolicy) ||
  Boolean(room.childAgeRates?.length);

export type NightlyRate = { date: string; unitRate: Cents | null };

export type RoomChildFee = ChildFee & { nightlyRate: Cents | null };

export type RoomStayTerms = {
  roomId: string;
  capacity: number;
  limits: OccupancyLimits;
  maxQuantity: number;
  unitStayTotal: Cents | null;
  nightlyRates: NightlyRate[];
  childFee?: RoomChildFee | null;
  childSlots?: number[];
  agePricing?: AgePricing | null;
};

export type UpgradeSelection = {
  addonId: string;
  quantity: number;
  unitRate: Cents | null;
};

export type ExtraChildren = {
  count: number;
  unitNightlyRate: Cents | null;
  subtotal: Cents | null;
};

export type PricedStay = {
  rooms: (RoomPick & {
    subtotal: Cents | null;
    nightlyRates: NightlyRate[];
    extraChildren: ExtraChildren | null;
  })[];
  addons: (UpgradeSelection & { subtotal: Cents | null })[];
  roomTotal: Cents | null;
  addonsTotal: Cents | null;
  extraChildrenTotal: Cents | null;
  total: Cents | null;
};

// A base tariff of zero or less was never set: guests get "on request", not a free room.
export function toBaseRate(amount: string | null): Cents | null {
  const cents = amount === null ? null : parseAmount(amount);
  return cents !== null && cents > 0 ? cents : null;
}

function sumOrNull(values: (Cents | null)[]): Cents | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

function roomChildFee(
  policy: ChildFeePolicy | undefined,
  nightCount: number,
  currency: Currency,
): RoomChildFee | null {
  if (!policy || policy.free === null) return null;
  const nightlyRate = policy.nightlyRates[currency];
  return {
    free: policy.free,
    nightlyRate,
    stayRate: nightlyRate === null ? null : nightlyRate * nightCount,
  };
}

function roomAgePricing(
  room: RoomTypeStock,
  nightCount: number,
  currency: Currency,
): AgePricing | null {
  const forStay = (rate: Cents | null) =>
    rate === null ? null : rate * nightCount;
  if (room.childFeePolicy) {
    const nightlyRate = room.childFeePolicy.nightlyRates[currency];
    return {
      kind: 'exemption',
      cutoffs: room.childFeePolicy.cutoffs,
      nightlyRate,
      stayRate: forStay(nightlyRate),
    };
  }
  if (room.childAgeRates?.length)
    return {
      kind: 'ages',
      stayRates: new Map(
        room.childAgeRates.map(({ age, rates }) => [
          age,
          forStay(rates[currency]),
        ]),
      ),
    };
  return null;
}

// childAges null means the request carried no ages: a room with age rules is then not offered to children.
export function roomStayTerms(
  room: RoomTypeStock,
  nights: string[],
  party: Pick<Party, 'adults' | 'children'> & {
    childAges?: number[] | null;
  },
  currency: Currency,
): RoomStayTerms {
  const nightlyRates = nights.map((date) => ({
    date,
    unitRate:
      room.nights.get(date)?.overrides[currency] ?? room.baseRates[currency],
  }));
  // Units are an open/closed switch, not stock: a night without a row is open, 0 closes it.
  const closed = nights.some(
    (date) => (room.nights.get(date)?.availableUnits ?? 1) <= 0,
  );
  // A type shows only to parties with at least its adult capacity in adults (a double from 2 adults up).
  const shown = party.adults >= (room.limits.adults ?? 1);
  const agesMissing =
    party.children > 0 && party.childAges === null && requiresChildAges(room);
  const agePricing = roomAgePricing(room, nights.length, currency);
  return {
    roomId: room.roomId,
    capacity: room.capacity,
    limits: room.limits,
    // A type without a verified capacity is never offered (spec 6.4). Every room needs a guest, so at most one per guest.
    maxQuantity:
      nights.length && room.capacity >= 1 && !closed && shown && !agesMissing
        ? party.adults + party.children
        : 0,
    unitStayTotal: sumOrNull(nightlyRates.map((night) => night.unitRate)),
    nightlyRates,
    childFee: agePricing
      ? null
      : roomChildFee(room.childFee, nights.length, currency),
    childSlots: room.childSlots ?? [],
    agePricing,
  };
}

// The block describes one nightly rate shared by every charged child, so age-priced types omit it.
function extraChildrenFor(
  roomId: string,
  roomTerms: RoomStayTerms,
  units: AssignedUnit[],
): ExtraChildren | null {
  if (roomTerms.agePricing?.kind === 'ages') return null;
  const roomUnits = units.filter((unit) => unit.roomId === roomId);
  const count = roomUnits.reduce((sum, unit) => sum + unit.charged, 0);
  if (!count) return null;
  const unitNightlyRate =
    roomTerms.agePricing?.kind === 'exemption'
      ? roomTerms.agePricing.nightlyRate
      : (roomTerms.childFee?.nightlyRate ?? null);
  return {
    count,
    unitNightlyRate,
    subtotal: sumOrNull(roomUnits.map((unit) => unit.fee)),
  };
}

// units is the child placement for these rooms, with each unit's child fee for the whole stay.
export function priceStay(
  rooms: RoomPick[],
  terms: RoomStayTerms[],
  upgrades: UpgradeSelection[],
  nightCount: number,
  units: AssignedUnit[] = [],
): PricedStay {
  const termsById = new Map(
    terms.map((roomTerms) => [roomTerms.roomId, roomTerms]),
  );
  const roomLines = rooms.map(({ roomId, quantity }) => {
    const roomTerms = termsById.get(roomId);
    if (!roomTerms) throw new Error(`No stay terms for room ${roomId}`);
    return {
      roomId,
      quantity,
      subtotal:
        roomTerms.unitStayTotal === null
          ? null
          : roomTerms.unitStayTotal * quantity,
      nightlyRates: roomTerms.nightlyRates,
      extraChildren: extraChildrenFor(roomId, roomTerms, units),
    };
  });
  const addonLines = upgrades.map((upgrade) => ({
    ...upgrade,
    subtotal:
      upgrade.unitRate === null
        ? null
        : upgrade.unitRate * upgrade.quantity * nightCount,
  }));
  const roomTotal = sumOrNull(roomLines.map((line) => line.subtotal));
  const addonsTotal = sumOrNull(addonLines.map((line) => line.subtotal));
  const extraChildrenTotal = sumOrNull(units.map((unit) => unit.fee));
  return {
    rooms: roomLines,
    addons: addonLines,
    roomTotal,
    addonsTotal,
    extraChildrenTotal,
    total: sumOrNull([roomTotal, addonsTotal, extraChildrenTotal]),
  };
}
