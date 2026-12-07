import type { Cents } from './money';
import {
  assignParty,
  ChildFee,
  HostUnit,
  OccupancyLimits,
  Party,
  partyGuests,
} from './occupancy';

export type AllocationCandidate = {
  roomId: string;
  capacity: number;
  maxQuantity: number;
  unitStayTotal: Cents | null;
  limits: OccupancyLimits;
  childFee?: ChildFee | null;
};

export type RoomPick = { roomId: string; quantity: number };

// total covers the room nights and the extra-child fees; null when either is on request.
export type Allocation = { rooms: RoomPick[]; total: Cents | null };

// One physical room of a selection and the children placed in it.
export type AssignedUnit = {
  roomId: string;
  children: number;
  charged: number;
};

export type SelectionAssignment = {
  units: AssignedUnit[];
  childFee: Cents | null;
};

type Plan = { rooms: RoomPick[]; count: number; cost: Cents };
type PickedUnit = HostUnit & { roomId: string };

export function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// Final tie-break: (room_id, quantity) pairs in room_id order, compared pair by pair.
export function compareRoomPicks(a: RoomPick[], b: RoomPick[]): number {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const byId = compareIds(a[index].roomId, b[index].roomId);
    if (byId !== 0) return byId;
    if (a[index].quantity !== b[index].quantity)
      return a[index].quantity - b[index].quantity;
  }
  return a.length - b.length;
}

const unitsOf = (type: AllocationCandidate, quantity: number): PickedUnit[] =>
  Array.from({ length: quantity }, () => ({
    roomId: type.roomId,
    capacity: type.capacity,
    limits: type.limits,
    childFee: type.childFee ?? null,
  }));

// Depth-first over types in room_id order, with q units of each. Ranking: cost (0 for the on-request pass),
// then fewer rooms, then the stable room order. Every room needs a guest, so a plan has at most one room per guest.
// The priced pass adds the cheapest extra-child fees for the units and skips plans whose fees are on request.
function bestPlan(
  candidates: AllocationCandidate[],
  party: Party,
  unitCost: (type: AllocationCandidate) => Cents,
  withChildFees: boolean,
): Plan | null {
  const types = candidates
    .filter((candidate) => candidate.capacity > 0 && candidate.maxQuantity > 0)
    .sort((a, b) => compareIds(a.roomId, b.roomId));
  const maxRooms = partyGuests(party);
  let best: Plan | null = null;
  const picks: RoomPick[] = [];
  const units: PickedUnit[] = [];
  const isBetter = (plan: Plan) =>
    !best || plan.cost !== best.cost
      ? !best || plan.cost < best.cost
      : plan.count !== best.count
        ? plan.count < best.count
        : compareRoomPicks(plan.rooms, best.rooms) < 0;

  const visit = (index: number, cost: Cents, count: number, room: number) => {
    if (
      best &&
      (cost > best.cost || (cost === best.cost && count > best.count))
    )
      return;
    if (index === types.length) {
      if (count < 1 || room < partyGuests(party)) return;
      const plan = { rooms: [...picks], count, cost };
      if (!isBetter(plan)) return;
      const assignment = assignParty(units, party);
      if (!assignment) return;
      if (withChildFees) {
        if (assignment.fee === null) return;
        plan.cost += assignment.fee;
        if (!isBetter(plan)) return;
      }
      best = plan;
      return;
    }
    const type = types[index];
    visit(index + 1, cost, count, room);
    for (
      let quantity = 1;
      quantity <= type.maxQuantity && count + quantity <= maxRooms;
      quantity++
    ) {
      picks.push({ roomId: type.roomId, quantity });
      units.push(...unitsOf(type, quantity));
      visit(
        index + 1,
        cost + unitCost(type) * quantity,
        count + quantity,
        room + type.capacity * quantity,
      );
      units.length -= quantity;
      picks.pop();
    }
  };
  visit(0, 0, 0, 0);
  return best;
}

export function chooseAllocation(
  candidates: AllocationCandidate[],
  party: Party,
): Allocation | null {
  const priced = bestPlan(
    candidates.filter((candidate) => candidate.unitStayTotal !== null),
    party,
    (candidate) => candidate.unitStayTotal ?? 0,
    true,
  );
  if (priced) return { rooms: priced.rooms, total: priced.cost };
  const onRequest = bestPlan(candidates, party, () => 0, false);
  return onRequest ? { rooms: onRequest.rooms, total: null } : null;
}

// Stock check for an exact selection: every type is offered and has enough units for the stay.
export function isSelectionInStock(
  rooms: RoomPick[],
  candidates: AllocationCandidate[],
): boolean {
  const candidatesById = new Map(
    candidates.map((candidate) => [candidate.roomId, candidate]),
  );
  return rooms.every(({ roomId, quantity }) => {
    const candidate = candidatesById.get(roomId);
    return (
      candidate !== undefined &&
      candidate.capacity >= 1 &&
      quantity >= 1 &&
      quantity <= candidate.maxQuantity
    );
  });
}

// The cheapest placement of the party in exactly these units, or null when they are out of stock or cannot hold it.
export function assignSelection(
  rooms: RoomPick[],
  candidates: AllocationCandidate[],
  party: Party,
): SelectionAssignment | null {
  if (!isSelectionInStock(rooms, candidates)) return null;
  const candidatesById = new Map(
    candidates.map((candidate) => [candidate.roomId, candidate]),
  );
  const units = rooms.flatMap(({ roomId, quantity }) =>
    unitsOf(candidatesById.get(roomId) as AllocationCandidate, quantity),
  );
  const assignment = assignParty(units, party);
  if (!assignment) return null;
  return {
    units: units.map((unit, index) => ({
      roomId: unit.roomId,
      children: assignment.children[index],
      charged: assignment.charged[index],
    })),
    childFee: assignment.fee,
  };
}

export function isSelectionFeasible(
  rooms: RoomPick[],
  candidates: AllocationCandidate[],
  party: Party,
): boolean {
  return assignSelection(rooms, candidates, party) !== null;
}
