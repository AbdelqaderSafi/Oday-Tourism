import { Injectable } from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { DatabaseService } from '../database/database.service';
import { HOTEL_CATALOG_INCLUDE } from '../hotel/util/hotel-catalog';
import { Cents, formatAmountOrNull, parseAmount } from './engine/money';
import {
  assignSelection,
  chooseAllocation,
  compareIds,
  isSelectionInStock,
  RoomPick,
  SelectionAssignment,
} from './engine/room-allocation';
import { stayNights } from './engine/stay-dates';
import { nightOffers } from './engine/stay-calendar';
import {
  AllocationTooComplex,
  createWorkBudget,
  type Party,
} from './engine/occupancy';
import {
  Currency,
  priceStay,
  requiresChildAges,
  roomStayTerms,
  RoomStayTerms,
  UpgradeSelection,
  VISITOR_CURRENCY,
  VisitorCategory,
} from './engine/stay-pricing';
import type {
  PricingStatus,
  StayCalendarQuery,
  StayCalendarResponse,
  StayQuoteBody,
  StayQuoteResponse,
  StaySearchQuery,
  StaySearchResponse,
} from './types/availability.dto';
import {
  invalidInput,
  notFound,
  roomCapacityExceeded,
  stayUnavailable,
} from './util/availability.errors';
import {
  ELIGIBLE_ROOM_WHERE,
  loadRoomNights,
  RoomNights,
  STOCK_ROOM_SELECT,
  StockRoom,
  toRoomStock,
} from './util/availability.queries';
import { UUID_PATTERN } from './util/availability.validation';

type PartyRequest = { adults: number; children: number; child_ages?: number[] };
type StayRequest = PartyRequest & {
  check_in: string;
  check_out: string;
  visitor_category: VisitorCategory;
};
type Stay = { nights: string[]; party: Party; currency: Currency };

// Ages are null only while REQUIRE_CHILD_AGES is off and the request carried none.
const toParty = (request: PartyRequest): Party => ({
  adults: request.adults,
  children: request.children,
  childAges: request.child_ages ?? (request.children === 0 ? [] : null),
});
type AddonPrice = {
  id: string;
  price: Prisma.Decimal;
  price_egp: Prisma.Decimal | null;
};

const toStay = (request: StayRequest): Stay => ({
  nights: stayNights(request.check_in, request.check_out),
  party: toParty(request),
  currency: VISITOR_CURRENCY[request.visitor_category],
});

const pricingStatus = (total: Cents | null): PricingStatus =>
  total === null ? 'ON_REQUEST' : 'PRICED';

const toRoomQuantity = (pick: RoomPick) => ({
  room_id: pick.roomId,
  quantity: pick.quantity,
});

function availableTerms(
  rooms: StockRoom[],
  roomNights: RoomNights,
  stay: Stay,
): RoomStayTerms[] {
  return rooms
    .map((room) =>
      roomStayTerms(
        toRoomStock(room, roomNights),
        stay.nights,
        stay.party,
        stay.currency,
      ),
    )
    .filter((terms) => terms.maxQuantity >= 1)
    .sort((a, b) => compareIds(a.roomId, b.roomId));
}

type PlacedRooms = { rooms: RoomPick[]; placement: SelectionAssignment };

// The client's exact mix is kept even when another one is cheaper; only the children's placement is optimised.
function exactRooms(
  selection: NonNullable<StayQuoteBody['rooms']>,
  terms: RoomStayTerms[],
  party: Party,
): PlacedRooms {
  const rooms = selection
    .map(({ room_id, quantity }) => ({ roomId: room_id, quantity }))
    .sort((a, b) => compareIds(a.roomId, b.roomId));
  if (!isSelectionInStock(rooms, terms)) throw stayUnavailable('rooms');
  const placement = withinBudget(
    () => assignSelection(rooms, terms, party, createWorkBudget()),
    'rooms',
  );
  if (!placement) throw roomCapacityExceeded();
  return { rooms, placement };
}

function recommendedRooms(terms: RoomStayTerms[], party: Party): PlacedRooms {
  const budget = createWorkBudget();
  const allocation = chooseAllocation(terms, party, budget);
  const placement =
    allocation &&
    withinBudget(() => assignSelection(allocation.rooms, terms, party, budget));
  if (!allocation || !placement) throw stayUnavailable();
  return { rooms: allocation.rooms, placement };
}

// A search that runs out of budget cannot say whether the rooms fit, so the stay is unavailable, not over capacity.
function withinBudget<T>(run: () => T, field?: 'rooms'): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof AllocationTooComplex) throw stayUnavailable(field);
    throw error;
  }
}

function selectedUpgrades(
  selection: NonNullable<StayQuoteBody['addons']>,
  addons: AddonPrice[],
  currency: Currency,
): UpgradeSelection[] {
  const addonsById = new Map(addons.map((addon) => [addon.id, addon]));
  return selection
    .map(({ addon_id, quantity }) => {
      const addon = addonsById.get(addon_id);
      if (!addon) throw stayUnavailable('addons');
      const price = currency === 'USD' ? addon.price : addon.price_egp;
      return {
        addonId: addon_id,
        quantity,
        unitRate: price === null ? null : parseAmount(price.toFixed(2)),
      };
    })
    .sort((a, b) => compareIds(a.addonId, b.addonId));
}

@Injectable()
export class HotelAvailabilityService {
  constructor(private readonly prismaService: DatabaseService) {}

  async search(query: StaySearchQuery): Promise<StaySearchResponse> {
    const stay = toStay(query);
    const hotels = await this.prismaService.hotels.findMany({
      where: { destination: query.destination, is_deleted: false },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        rooms: { where: ELIGIBLE_ROOM_WHERE, select: STOCK_ROOM_SELECT },
      },
    });
    const roomIds = hotels.flatMap((hotel) =>
      hotel.rooms.map((room) => room.id),
    );
    const roomNights = await loadRoomNights(
      this.prismaService,
      roomIds,
      query.check_in,
      query.check_out,
    );
    const budget = createWorkBudget();
    const offers = hotels.flatMap((hotel) => {
      const allocation = chooseAllocation(
        availableTerms(hotel.rooms, roomNights, stay),
        stay.party,
        budget,
      );
      return allocation ? [{ hotelId: hotel.id, allocation }] : [];
    });

    const { skip, take, page } =
      this.prismaService.handleQueryPagination(query);
    const pageOffers = offers.slice(skip, skip + take);
    const catalog = pageOffers.length
      ? await this.prismaService.hotels.findMany({
          where: { id: { in: pageOffers.map((offer) => offer.hotelId) } },
          include: HOTEL_CATALOG_INCLUDE,
        })
      : [];
    const catalogById = new Map(catalog.map((hotel) => [hotel.id, hotel]));

    return {
      data: pageOffers.flatMap(({ hotelId, allocation }) => {
        const hotel = catalogById.get(hotelId);
        if (!hotel) return [];
        return [
          {
            hotel,
            stay_offer: {
              nights: stay.nights.length,
              currency: stay.currency,
              pricing_status: pricingStatus(allocation.total),
              total: formatAmountOrNull(allocation.total),
              rooms: allocation.rooms.map(toRoomQuantity),
            },
          },
        ];
      }),
      ...this.prismaService.formatPaginationResponse({
        page,
        count: offers.length,
        limit: take,
      }),
    };
  }

  async quote(
    hotelId: string,
    body: StayQuoteBody,
  ): Promise<StayQuoteResponse> {
    const hotel = UUID_PATTERN.test(hotelId)
      ? await this.prismaService.hotels.findFirst({
          where: { id: hotelId, is_deleted: false },
          select: {
            id: true,
            rooms: { where: ELIGIBLE_ROOM_WHERE, select: STOCK_ROOM_SELECT },
            addons: {
              where: { is_deleted: false },
              select: { id: true, price: true, price_egp: true },
            },
          },
        })
      : null;
    if (!hotel) throw notFound('الفندق غير موجود');

    const stay = toStay(body);
    if (body.rooms && stay.party.childAges === null && stay.party.children) {
      const strict = new Set(
        hotel.rooms
          .filter((room) => requiresChildAges(toRoomStock(room, new Map())))
          .map((room) => room.id),
      );
      if (body.rooms.some((room) => strict.has(room.room_id)))
        throw invalidInput(
          'child_ages',
          'أعمار الأطفال مطلوبة للغرف التي تحدد الأطفال أو تسعّرهم حسب العمر',
        );
    }
    const roomNights = await loadRoomNights(
      this.prismaService,
      hotel.rooms.map((room) => room.id),
      body.check_in,
      body.check_out,
    );
    const terms = availableTerms(hotel.rooms, roomNights, stay);
    const { rooms, placement } = body.rooms
      ? exactRooms(body.rooms, terms, stay.party)
      : recommendedRooms(terms, stay.party);
    const priced = priceStay(
      rooms,
      terms,
      selectedUpgrades(body.addons ?? [], hotel.addons, stay.currency),
      stay.nights.length,
      placement.units,
    );

    return {
      hotel_id: hotel.id,
      check_in: body.check_in,
      check_out: body.check_out,
      adults: body.adults,
      children: body.children,
      child_ages: body.child_ages ?? null,
      nights: stay.nights.length,
      visitor_category: body.visitor_category,
      currency: stay.currency,
      pricing_status: pricingStatus(priced.total),
      available_room_types: terms.map((type) => ({
        room_id: type.roomId,
        capacity: type.capacity,
        adult_capacity: type.limits.adults,
        child_capacity: type.limits.children,
        children_under_3_capacity: type.limits.under3,
        children_under_6_capacity: type.limits.under6,
        children_6_to_12_capacity: type.limits.age6to12,
        child_age_slots: type.childSlots ?? [],
        max_quantity: type.maxQuantity,
        unit_stay_total: formatAmountOrNull(type.unitStayTotal),
      })),
      rooms: priced.rooms.map((line) => ({
        room_id: line.roomId,
        quantity: line.quantity,
        subtotal: formatAmountOrNull(line.subtotal),
        nightly_rates: line.nightlyRates.map((rate) => ({
          date: rate.date,
          unit_rate: formatAmountOrNull(rate.unitRate),
        })),
        ...(line.extraChildren && {
          extra_children: {
            count: line.extraChildren.count,
            unit_nightly_rate: formatAmountOrNull(
              line.extraChildren.unitNightlyRate,
            ),
            subtotal: formatAmountOrNull(line.extraChildren.subtotal),
          },
        }),
      })),
      addons: priced.addons.map((line) => ({
        addon_id: line.addonId,
        quantity: line.quantity,
        unit_rate: formatAmountOrNull(line.unitRate),
        subtotal: formatAmountOrNull(line.subtotal),
      })),
      room_total: formatAmountOrNull(priced.roomTotal),
      addons_total: formatAmountOrNull(priced.addonsTotal),
      extra_children_total: formatAmountOrNull(priced.extraChildrenTotal),
      total: formatAmountOrNull(priced.total),
      quoted_at: new Date().toISOString(),
    };
  }

  async stayCalendar(
    hotelId: string,
    query: StayCalendarQuery,
  ): Promise<StayCalendarResponse> {
    const hotel = UUID_PATTERN.test(hotelId)
      ? await this.prismaService.hotels.findFirst({
          where: { id: hotelId, is_deleted: false },
          select: {
            rooms: { where: ELIGIBLE_ROOM_WHERE, select: STOCK_ROOM_SELECT },
          },
        })
      : null;
    if (!hotel) throw notFound('الفندق غير موجود');

    const currency = VISITOR_CURRENCY[query.visitor_category];
    const roomNights = await loadRoomNights(
      this.prismaService,
      hotel.rooms.map((room) => room.id),
      query.from,
      query.to,
    );
    const offers = nightOffers(
      hotel.rooms.map((room) => toRoomStock(room, roomNights)),
      stayNights(query.from, query.to),
      toParty(query),
      currency,
    );
    return {
      currency,
      days: offers.map((night) => ({
        date: night.date,
        available: night.available,
        total: formatAmountOrNull(night.total),
      })),
    };
  }
}
