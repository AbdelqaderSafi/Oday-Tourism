import type { Cents } from './money';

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

export type HostUnit = {
  capacity: number;
  limits: OccupancyLimits;
  childFee?: ChildFee | null;
};

// Per unit, in input order: children placed there and how many of them are above the allowance.
export type PartyAssignment = {
  children: number[];
  charged: number[];
  fee: Cents | null;
};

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
): PartyAssignment | null {
  const rooms = units.length;
  if (rooms < 1 || party.adults < 1 || partyGuests(party) < rooms) return null;
  if (units.some((unit) => unit.capacity < 1 || cap(unit.limits.adults) < 1))
    return null;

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
  let fee: Cents | null = 0;
  for (const [index, unit] of units.entries()) {
    if (!charged[index]) continue;
    const stayRate = unit.childFee?.stayRate ?? null;
    if (stayRate === null) {
      fee = null;
      break;
    }
    fee += charged[index] * stayRate;
  }
  return { children, charged, fee };
}

export function canHost(units: HostUnit[], party: Party): boolean {
  return assignParty(units, party) !== null;
}
