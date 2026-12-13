import type { Cents } from './money';
import {
  AgePricing,
  agePricingCharge,
  ChildCharge,
  fitsChildSlots,
} from './child-rules';

// Per-room occupancy limits. null means "no limit beyond the room's total capacity"; 0 forbids the category.
export type OccupancyLimits = {
  adults: number | null;
  children: number | null;
  under3: number | null;
  under6: number | null;
  age6to12: number | null;
};

export const NO_LIMITS: OccupancyLimits = {
  adults: null,
  children: null,
  under3: null,
  under6: null,
  age6to12: null,
};

// childAges is null when the request carried no ages: those children count only toward the total and child limits.
export type Party = {
  adults: number;
  children: number;
  childAges: number[] | null;
};

// Each child above `free` in one unit costs stayRate (nightly rate x nights); a null stayRate is priced on request.
export type ChildFee = { free: number; stayRate: Cents | null };

// childSlots (exclusive age cutoffs) replace the age-band limits when nonempty; agePricing replaces childFee.
// key names the unit's room type, so searches for different plans can share work on identical rooms.
export type HostUnit = {
  key?: string;
  capacity: number;
  limits: OccupancyLimits;
  childFee?: ChildFee | null;
  childSlots?: number[];
  agePricing?: AgePricing | null;
};

// Per unit, in input order: children placed there, how many of them are charged, and the unit's child fee
// (null when a charged child has no rate).
export type PartyAssignment = {
  children: number[];
  charged: number[];
  fees: (Cents | null)[];
  fee: Cents | null;
};

const usesAgeRules = (unit: HostUnit) =>
  Boolean(unit.childSlots?.length) || Boolean(unit.agePricing);

export const partyGuests = (party: Party) => party.adults + party.children;

const BIG = 1_000_000;
const cap = (limit: number | null) => (limit === null ? BIG : limit);

// Compared in order: rooms left empty, children charged without a rate, then the fee in minor units.
type Cost = readonly [number, number, number];
const FREE: Cost = [0, 0, 0];
const addCost = (a: Cost, b: Cost): Cost => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
const negate = (a: Cost): Cost => [-a[0], -a[1], -a[2]];
const cheaper = (a: Cost, b: Cost) =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

class FlowNetwork {
  private readonly to: number[] = [];
  private readonly residual: number[] = [];
  private readonly cost: Cost[] = [];
  private readonly outgoing: number[][];

  constructor(private readonly size: number) {
    this.outgoing = Array.from({ length: size }, () => []);
  }

  addEdge(from: number, to: number, capacity: number, cost = FREE): number {
    const id = this.to.length;
    this.to.push(to, from);
    this.residual.push(capacity, 0);
    this.cost.push(cost, negate(cost));
    this.outgoing[from].push(id);
    this.outgoing[to].push(id + 1);
    return id;
  }

  flowOn(edge: number): number {
    return this.residual[edge ^ 1];
  }

  // Successive shortest paths: the cheapest maximum flow. The network starts acyclic, so no negative cycle exists.
  maxFlowMinCost(source: number, sink: number): number {
    let flow = 0;
    for (;;) {
      const distance = new Array<Cost | null>(this.size).fill(null);
      const via = new Array<number>(this.size).fill(-1);
      const queued = new Array<boolean>(this.size).fill(false);
      distance[source] = FREE;
      const queue = [source];
      queued[source] = true;
      while (queue.length) {
        const node = queue.shift() as number;
        queued[node] = false;
        for (const edge of this.outgoing[node]) {
          if (this.residual[edge] <= 0) continue;
          const next = this.to[edge];
          const candidate = addCost(distance[node] as Cost, this.cost[edge]);
          const known = distance[next];
          if (known === null || cheaper(candidate, known)) {
            distance[next] = candidate;
            via[next] = edge;
            if (!queued[next]) {
              queued[next] = true;
              queue.push(next);
            }
          }
        }
      }
      if (distance[sink] === null) return flow;
      let push = Number.POSITIVE_INFINITY;
      for (let node = sink; node !== source; node = this.to[via[node] ^ 1])
        push = Math.min(push, this.residual[via[node]]);
      for (let node = sink; node !== source; node = this.to[via[node] ^ 1]) {
        this.residual[via[node]] -= push;
        this.residual[via[node] ^ 1] += push;
      }
      flow += push;
    }
  }
}

// Places the party in these room units, or returns null if they cannot hold it. The booking needs an adult and every
// room needs a guest; a room may hold children only, so a lone adult can book a second room for the children.
// Age bands are separate: ages 0-2 <= under3, ages 3-5 <= under6, ages 6-12 <= age6to12, all children <= children,
// adults <= adults, everyone <= capacity. Among valid placements it picks the cheapest in extra-child fees,
// preferring placements whose fees are all priced.
export function assignParty(
  units: HostUnit[],
  party: Party,
  search?: AgeSearch,
): PartyAssignment | null {
  const rooms = units.length;
  if (rooms < 1 || party.adults < 1 || partyGuests(party) < rooms) return null;
  if (units.some((unit) => unit.capacity < 1 || cap(unit.limits.adults) < 1))
    return null;
  if (units.some(usesAgeRules)) return assignByAge(units, party, search);

  const ages = party.childAges;
  const demand = [
    party.adults,
    ages ? ages.filter((age) => age <= 2).length : 0,
    ages ? ages.filter((age) => age >= 3 && age <= 5).length : 0,
    ages ? ages.filter((age) => age >= 6).length : 0,
    ages ? 0 : party.children,
  ];
  const needed = demand.reduce((sum, count) => sum + count, 0);

  // Nodes: 0 source, 1 sink, 2..6 guest groups, then per room: total, adults, children, under6, under3, 6-12.
  const SOURCE = 0;
  const SINK = 1;
  const network = new FlowNetwork(7 + rooms * 6);
  demand.forEach((count, group) => network.addEdge(SOURCE, 2 + group, count));
  const occupied: number[] = [];
  const childEdges: { free: number; charged: number | null }[] = [];
  units.forEach((unit, index) => {
    const [total, adults, children, under6, under3, sixToTwelve] = Array.from(
      { length: 6 },
      (_, k) => 7 + index * 6 + k,
    );
    const { limits, childFee } = unit;
    // The first guest in each room earns a reward, so the cheapest maximum flow leaves no room empty if it can.
    occupied.push(network.addEdge(total, SINK, 1, [-1, 0, 0]));
    if (unit.capacity > 1) network.addEdge(total, SINK, unit.capacity - 1);
    network.addEdge(adults, total, cap(limits.adults));
    const childLimit = cap(limits.children);
    if (childFee) {
      const free = Math.min(childFee.free, childLimit);
      childEdges.push({
        free: network.addEdge(children, total, free),
        charged: network.addEdge(
          children,
          total,
          childLimit - free,
          childFee.stayRate === null ? [0, 1, 0] : [0, 0, childFee.stayRate],
        ),
      });
    } else {
      childEdges.push({
        free: network.addEdge(children, total, childLimit),
        charged: null,
      });
    }
    network.addEdge(under6, children, cap(limits.under6));
    network.addEdge(under3, children, cap(limits.under3));
    network.addEdge(sixToTwelve, children, cap(limits.age6to12));
    network.addEdge(2, adults, BIG);
    network.addEdge(3, under3, BIG);
    network.addEdge(4, under6, BIG);
    network.addEdge(5, sixToTwelve, BIG);
    network.addEdge(6, children, BIG);
  });

  if (network.maxFlowMinCost(SOURCE, SINK) !== needed) return null;
  if (occupied.some((edge) => network.flowOn(edge) !== 1)) return null;

  const charged = childEdges.map((edge) =>
    edge.charged === null ? 0 : network.flowOn(edge.charged),
  );
  const children = childEdges.map(
    (edge, index) => network.flowOn(edge.free) + charged[index],
  );
  const fees = units.map((unit, index): Cents | null => {
    if (!charged[index]) return 0;
    const stayRate = unit.childFee?.stayRate ?? null;
    return stayRate === null ? null : charged[index] * stayRate;
  });
  return { children, charged, fees, fee: totalFee(fees) };
}

function totalFee(fees: (Cents | null)[]): Cents | null {
  let total = 0;
  for (const fee of fees) {
    if (fee === null) return null;
    total += fee;
  }
  return total;
}

function fitsUnit(unit: HostUnit, adults: number, ages: number[]): boolean {
  const { limits } = unit;
  if (adults > cap(limits.adults) || ages.length > cap(limits.children))
    return false;
  if (unit.childSlots?.length) return fitsChildSlots(ages, unit.childSlots);
  const count = (min: number, max: number) =>
    ages.filter((age) => age >= min && age <= max).length;
  return (
    count(0, 2) <= cap(limits.under3) &&
    count(3, 5) <= cap(limits.under6) &&
    count(6, 12) <= cap(limits.age6to12)
  );
}

function unitCharge(unit: HostUnit, ages: number[]): ChildCharge {
  if (unit.agePricing) return agePricingCharge(unit.agePricing, ages);
  const fee = unit.childFee;
  const charged = fee ? Math.max(0, ages.length - fee.free) : 0;
  if (!charged || !fee) return { charged: 0, unknown: 0, fee: 0 };
  return fee.stayRate === null
    ? { charged, unknown: charged, fee: 0 }
    : { charged, unknown: 0, fee: charged * fee.stayRate };
}

type AgePlan = {
  unknown: number;
  fee: Cents;
  units: { children: number; charge: ChildCharge }[];
};

// The exact search is the only allocation path whose cost explodes with the party, and the stay endpoints are
// public, so one request (every hotel of a search, every night of a calendar) shares this many steps.
export const AGE_SEARCH_STEP_LIMIT = 400_000;

export type WorkBudget = { remaining: number };

export const createWorkBudget = (
  limit: number = AGE_SEARCH_STEP_LIMIT,
): WorkBudget => ({ remaining: limit });

// Thrown when a request spends its budget: callers treat the stay as unavailable, never as a partial answer.
export class AllocationTooComplex extends Error {
  constructor() {
    super('Allocation search exceeded its step budget');
  }
}

// Shared by every plan one allocation call tries for one party: solved room prefixes, the age classes and the
// request's step budget.
export type AgeSearch = {
  memo: Map<string, AgePlan | null>;
  classOf: (age: number) => string;
  budget: WorkBudget;
};

// Ages in one class behave the same under every band, slot cutoff, exemption cutoff and age rate of these units,
// so the search treats them as interchangeable.
export function createAgeSearch(
  units: HostUnit[],
  budget: WorkBudget = createWorkBudget(),
): AgeSearch {
  const boundaries = [
    ...new Set([
      3,
      6,
      ...units.flatMap((unit) => unit.childSlots ?? []),
      ...units.flatMap((unit) =>
        unit.agePricing?.kind === 'exemption'
          ? unit.agePricing.cutoffs.filter(
              (cutoff): cutoff is number => cutoff !== null,
            )
          : [],
      ),
    ]),
  ];
  const rateTables = [
    ...new Set(
      units.flatMap((unit) =>
        unit.agePricing?.kind === 'ages' ? [unit.agePricing.stayRates] : [],
      ),
    ),
  ];
  return {
    memo: new Map(),
    budget,
    classOf: (age) =>
      [
        boundaries.filter((boundary) => age >= boundary).length,
        ...rateTables.map((rates) => String(rates.get(age))),
      ].join(':'),
  };
}

// Exact search for rooms with age-based rules, which a flow cannot express: the last unit takes some adults and
// a sub-multiset of the age classes, and the units before it share the rest. Ranking matches the flow: fewest
// children charged without a rate, then the lowest fee. A solved prefix of units is memoised on its unit keys,
// so plans that start with the same rooms reuse it.
function assignByAge(
  units: HostUnit[],
  party: Party,
  search: AgeSearch = createAgeSearch(units),
): PartyAssignment | null {
  const ages = party.childAges;
  if (ages === null && party.children > 0) return null;
  const classes = new Map<string, number[]>();
  for (const age of ages ?? [])
    classes.set(search.classOf(age), [
      ...(classes.get(search.classOf(age)) ?? []),
      age,
    ]);
  const classKeys = [...classes.keys()].sort();
  const representative = classKeys.map(
    (key) => (classes.get(key) as number[])[0],
  );
  const counts = classKeys.map((key) => (classes.get(key) as number[]).length);
  const keyed = units.every((unit) => unit.key !== undefined);
  const memo = keyed ? search.memo : new Map<string, AgePlan | null>();
  const prefixKey: string[] = [`${classKeys.join(';')}`];
  const prefixCapacity: number[] = [0];
  units.forEach((unit, index) => {
    prefixKey.push(`${prefixKey[index]}/${keyed ? unit.key : index}`);
    prefixCapacity.push(prefixCapacity[index] + unit.capacity);
  });

  const solve = (
    count: number,
    adults: number,
    left: number[],
  ): AgePlan | null => {
    const children = left.reduce((sum, n) => sum + n, 0);
    if (count === 0)
      return adults === 0 && children === 0
        ? { unknown: 0, fee: 0, units: [] }
        : null;
    if (adults + children < count) return null;
    if (adults + children > prefixCapacity[count]) return null;
    const key = `${prefixKey[count]}|${adults}|${left.join(',')}`;
    if (memo.has(key)) return memo.get(key) as AgePlan | null;

    const unit = units[count - 1];
    let best: AgePlan | null = null;
    const take = new Array<number>(left.length).fill(0);
    const pickAdults = (size: number) => {
      if (--search.budget.remaining < 0) throw new AllocationTooComplex();
      const unitAges = representative.flatMap((age, c) =>
        Array<number>(take[c]).fill(age),
      );
      const maxAdults = Math.min(adults, unit.capacity - size);
      let charge: ChildCharge | null = null;
      for (let taken = 0; taken <= maxAdults; taken++) {
        if (taken + size < 1) continue;
        if (!fitsUnit(unit, taken, unitAges)) continue;
        const rest = solve(
          count - 1,
          adults - taken,
          left.map((n, c) => n - take[c]),
        );
        if (!rest) continue;
        charge ??= unitCharge(unit, unitAges);
        const unknown = rest.unknown + charge.unknown;
        const fee = rest.fee + charge.fee;
        if (
          !best ||
          unknown < best.unknown ||
          (unknown === best.unknown && fee < best.fee)
        )
          best = {
            unknown,
            fee,
            units: [...rest.units, { children: size, charge }],
          };
      }
    };
    const pickChildren = (c: number, size: number) => {
      if (c === left.length) return pickAdults(size);
      for (let n = 0; n <= left[c] && size + n <= unit.capacity; n++) {
        take[c] = n;
        pickChildren(c + 1, size + n);
      }
      take[c] = 0;
    };
    pickChildren(0, 0);
    memo.set(key, best);
    return best;
  };

  const plan = solve(units.length, party.adults, counts);
  if (!plan) return null;
  const fees = plan.units.map(({ charge }) =>
    charge.unknown ? null : charge.fee,
  );
  return {
    children: plan.units.map((unit) => unit.children),
    charged: plan.units.map(({ charge }) => charge.charged),
    fees,
    fee: totalFee(fees),
  };
}

export function canHost(units: HostUnit[], party: Party): boolean {
  return assignParty(units, party) !== null;
}
