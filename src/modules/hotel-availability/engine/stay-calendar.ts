import type { Cents } from './money';
import { createWorkBudget, Party } from './occupancy';
import { chooseAllocation } from './room-allocation';
import { Currency, roomStayTerms, RoomTypeStock } from './stay-pricing';

export type NightOffer = {
  date: string;
  available: boolean;
  total: Cents | null;
};

// Each night is an independent one-night stay for the whole party, priced like a stay quote without rooms.
// All nights share one search budget, so a long calendar cannot multiply the cost of an expensive party.
export function nightOffers(
  rooms: RoomTypeStock[],
  dates: string[],
  party: Party,
  currency: Currency,
  budget = createWorkBudget(),
): NightOffer[] {
  return dates.map((date) => {
    const terms = rooms
      .map((room) => roomStayTerms(room, [date], party, currency))
      .filter((roomTerms) => roomTerms.maxQuantity >= 1);
    const allocation = chooseAllocation(terms, party, budget);
    return {
      date,
      available: allocation !== null,
      total: allocation?.total ?? null,
    };
  });
}
