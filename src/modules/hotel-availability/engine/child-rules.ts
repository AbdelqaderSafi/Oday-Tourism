import type { Cents } from './money';

// Age-based child pricing of one room unit, resolved for the visitor's tariff and the stay's nights.
// exemption: each cutoff exempts one child younger than it; every other child pays stayRate.
// ages: each child pays the stay rate of their age; a missing age or a null rate is on request.
export type AgePricing =
  | {
      kind: 'exemption';
      cutoffs: (number | null)[];
      nightlyRate: Cents | null;
      stayRate: Cents | null;
    }
  | { kind: 'ages'; stayRates: ReadonlyMap<number, Cents | null> };

const ascending = (a: number, b: number) => a - b;
const descending = (a: number, b: number) => b - a;

// Largest number of children exempted when each child uses at most one cutoff and qualifies when younger than it.
export function exemptCount(
  ages: number[],
  cutoffs: (number | null)[],
): number {
  const sortedAges = [...ages].sort(ascending);
  const sortedCutoffs = cutoffs
    .filter((cutoff): cutoff is number => cutoff !== null)
    .sort(ascending);
  let matched = 0;
  for (const cutoff of sortedCutoffs) {
    if (matched < sortedAges.length && sortedAges[matched] < cutoff) matched++;
  }
  return matched;
}

// Every child needs a distinct occupancy slot whose cutoff is above their age; a slot may stay empty.
export function fitsChildSlots(ages: number[], slots: number[]): boolean {
  if (ages.length > slots.length) return false;
  const oldestFirst = [...ages].sort(descending);
  const widestFirst = [...slots].sort(descending);
  return oldestFirst.every((age, index) => widestFirst[index] > age);
}

export type ChildCharge = { charged: number; unknown: number; fee: Cents };

export function agePricingCharge(
  pricing: AgePricing,
  ages: number[],
): ChildCharge {
  if (pricing.kind === 'exemption') {
    const paid = ages.length - exemptCount(ages, pricing.cutoffs);
    if (!paid) return { charged: 0, unknown: 0, fee: 0 };
    return pricing.stayRate === null
      ? { charged: paid, unknown: paid, fee: 0 }
      : { charged: paid, unknown: 0, fee: paid * pricing.stayRate };
  }
  let unknown = 0;
  let fee = 0;
  for (const age of ages) {
    const rate = pricing.stayRates.get(age);
    if (rate === undefined || rate === null) unknown++;
    else fee += rate;
  }
  return { charged: ages.length, unknown, fee };
}
