import { HttpException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { FileService } from '../file/file.service';
import { HotelService } from './hotel.service';
import type { UpdateHotelRequest } from './types/hotel.dto';

// The generated client is ESM; the service only needs Decimal-like amounts and Prisma.join.
class FakeDecimal {
  constructor(private readonly value: string) {}
  toString() {
    return this.value;
  }
}
jest.mock('generated/prisma/client', () => ({
  Prisma: {
    join: (values: unknown[]) => values,
    Decimal: class {},
    DbNull: 'DbNull',
  },
}));
jest.mock('../database/database.service', () => ({
  DatabaseService: class {},
}));
jest.mock('../file/file.service', () => ({ FileService: class {} }));

const HOTEL_ID = '11111111-1111-4111-8111-111111111111';
const ROOM_ID = '22222222-2222-4222-8222-222222222222';
const ADDON_ID = '44444444-4444-4444-8444-444444444444';
const OWN_ASSET = '55555555-5555-4555-8555-555555555555';
const KEPT_ASSET = '66666666-6666-4666-8666-666666666666';
const FOREIGN_ASSET = '77777777-7777-4777-8777-777777777777';

const storedRoom = {
  capacity: 4,
  adult_capacity: 2,
  child_capacity: 2,
  children_under_3_capacity: 1,
  children_under_6_capacity: 2,
  children_6_to_12_capacity: 2,
  free_child_count: 1,
  extra_child_nightly_rate: new FakeDecimal('15.00'),
  extra_child_nightly_rate_egp: new FakeDecimal('600.00'),
  child_fee_policy: {
    free_under_by_slot: [4, 7],
    nightly_rate: '40.00',
    nightly_rate_egp: null,
  },
  child_age_slots: [3, 12],
};

function setup(galleryAssets: { id: string; fileId: string }[] = []) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ calendar_managed_at: null }]),
    $executeRaw: jest.fn(),
    hotels: { update: jest.fn() },
    room: {
      count: jest.fn().mockResolvedValue(1),
      findUniqueOrThrow: jest.fn().mockResolvedValue(storedRoom),
      update: jest.fn(),
    },
    hotelAddon: {
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn(),
    },
    asset: {
      findMany: jest.fn().mockResolvedValue(galleryAssets),
      deleteMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
  };
  const db = {
    hotels: {
      findUnique: jest.fn().mockResolvedValue({
        id: HOTEL_ID,
        assets: [],
        translations: [],
      }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: HOTEL_ID }),
    },
    asset: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((write: (client: typeof tx) => unknown) => write(tx)),
  };
  const files = { deleteFileFromImageKit: jest.fn().mockResolvedValue({}) };
  const service = new HotelService(
    db as unknown as DatabaseService,
    files as unknown as FileService,
  );
  return { service, tx, files };
}

const roomsById = (rooms: object[]) =>
  ({ rooms_write_mode: 'by_id', rooms }) as unknown as UpdateHotelRequest;

const upload = (fieldname: string) =>
  ({
    fieldname,
    size: 2048,
    mimetype: 'image/webp',
    fileId: `ik-${fieldname}`,
    url: `https://ik.example/${fieldname}`,
  }) as Express.Multer.File;

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as HttpException).getResponse();
  }
  throw new Error('expected the write to fail');
}

describe('HotelService room extra-child policy writes', () => {
  it('clears both tariffs when free_child_count is set to null', async () => {
    const { service, tx } = setup();
    await service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, free_child_count: null }]),
    );
    expect(tx.room.update).toHaveBeenCalledWith({
      where: { id: ROOM_ID },
      data: {
        free_child_count: null,
        extra_child_nightly_rate: null,
        extra_child_nightly_rate_egp: null,
      },
    });
  });

  it('changes only the supplied tariff and preserves the rest', async () => {
    const { service, tx } = setup();
    const rate = new FakeDecimal('20.00');
    await service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, extra_child_nightly_rate: rate }]),
    );
    expect(tx.room.update).toHaveBeenCalledWith({
      where: { id: ROOM_ID },
      data: { extra_child_nightly_rate: rate },
    });
  });

  it('rejects a rate sent together with clearing the allowance', async () => {
    const { service, tx } = setup();
    expect(
      await rejection(
        service.update(
          HOTEL_ID,
          roomsById([
            {
              id: ROOM_ID,
              free_child_count: null,
              extra_child_nightly_rate: new FakeDecimal('20.00'),
            },
          ]),
        ),
      ),
    ).toMatchObject({
      code: 'INVALID_INPUT',
      field: 'rooms.0.extra_child_nightly_rate',
    });
    expect(tx.room.update).not.toHaveBeenCalled();
  });

  it('rejects a reduced child limit that invalidates the stored allowance', async () => {
    const { service, tx } = setup();
    expect(
      await rejection(
        service.update(
          HOTEL_ID,
          roomsById([{ id: ROOM_ID, child_capacity: 0 }]),
        ),
      ),
    ).toMatchObject({
      code: 'INVALID_INPUT',
      errors: expect.arrayContaining([
        expect.objectContaining({ field: 'rooms.0.free_child_count' }),
      ]) as unknown,
    });
    expect(tx.room.update).not.toHaveBeenCalled();
  });
});

describe('HotelService age-based child rules', () => {
  it('clears the policy as SQL NULL and leaves the age lists alone', async () => {
    const { service, tx } = setup();
    await service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, child_fee_policy: null }]),
    );
    expect(tx.room.update).toHaveBeenCalledWith({
      where: { id: ROOM_ID },
      data: { child_fee_policy: 'DbNull' },
    });
  });

  it('saves a new child capacity together with matching policy and slots', async () => {
    const { service, tx } = setup();
    const policy = {
      free_under_by_slot: [4, 4, null],
      nightly_rate: '40.00',
      nightly_rate_egp: null,
    };
    await service.update(
      HOTEL_ID,
      roomsById([
        {
          id: ROOM_ID,
          child_capacity: 3,
          child_fee_policy: policy,
          child_age_slots: [3, 12, 12],
        },
      ]),
    );
    expect(tx.room.update).toHaveBeenCalledWith({
      where: { id: ROOM_ID },
      data: {
        child_capacity: 3,
        child_fee_policy: policy,
        child_age_slots: [3, 12, 12],
      },
    });
  });

  it('rejects a child capacity change that leaves the stored policy and slots mismatched', async () => {
    const { service, tx } = setup();
    expect(
      await rejection(
        service.update(
          HOTEL_ID,
          roomsById([{ id: ROOM_ID, child_capacity: 1 }]),
        ),
      ),
    ).toMatchObject({
      code: 'INVALID_INPUT',
      errors: expect.arrayContaining([
        expect.objectContaining({ field: 'rooms.0.child_fee_policy' }),
        expect.objectContaining({ field: 'rooms.0.child_age_slots' }),
      ]) as unknown,
    });
    expect(tx.room.update).not.toHaveBeenCalled();
  });

  it('clears the slots with [] so the legacy bands apply again', async () => {
    const { service, tx } = setup();
    await service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, child_age_slots: [], child_age_rates: [] }]),
    );
    expect(tx.room.update).toHaveBeenCalledWith({
      where: { id: ROOM_ID },
      data: { child_age_slots: [], child_age_rates: [] },
    });
  });
});

describe('HotelService option galleries', () => {
  it('rejects an asset of another option and writes nothing to the gallery', async () => {
    const { service, tx, files } = setup([{ id: OWN_ASSET, fileId: 'ik-own' }]);
    expect(
      await rejection(
        service.update(HOTEL_ID, {
          addons_write_mode: 'by_id',
          addons: [
            { id: ADDON_ID, photo_order: [{ asset_id: FOREIGN_ASSET }] },
          ],
        } as unknown as UpdateHotelRequest),
      ),
    ).toMatchObject({
      code: 'INVALID_INPUT',
      field: 'addons.0.photo_order.0',
    });
    expect(tx.asset.findMany).toHaveBeenCalledWith({
      where: { addonId: ADDON_ID },
      select: { id: true, fileId: true },
    });
    expect(tx.asset.deleteMany).not.toHaveBeenCalled();
    expect(tx.asset.update).not.toHaveBeenCalled();
    expect(tx.asset.create).not.toHaveBeenCalled();
    expect(files.deleteFileFromImageKit).not.toHaveBeenCalled();
  });

  it('retains, reorders and adds photos, then deletes the detached file after commit', async () => {
    const { service, tx, files } = setup([
      { id: OWN_ASSET, fileId: 'ik-own' },
      { id: KEPT_ASSET, fileId: 'ik-kept' },
    ]);
    await service.update(
      HOTEL_ID,
      roomsById([
        {
          id: ROOM_ID,
          photo_order: [
            { upload_field: 'roomPhotos[0][0]' },
            { asset_id: KEPT_ASSET },
          ],
        },
      ]),
      [upload('roomPhotos[0][0]')],
    );
    expect(tx.asset.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [OWN_ASSET] } },
    });
    expect(tx.asset.update).toHaveBeenCalledWith({
      where: { id: KEPT_ASSET },
      data: { position: 1 },
    });
    expect(tx.asset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fileId: 'ik-roomPhotos[0][0]',
        kind: 'ROOM_IMAGE',
        roomId: ROOM_ID,
        position: 0,
      }) as unknown,
    });
    expect(files.deleteFileFromImageKit).toHaveBeenCalledWith('ik-own');
    expect(files.deleteFileFromImageKit).toHaveBeenCalledTimes(1);
  });

  it('clears a gallery with an empty list and leaves it alone when photo_order is omitted', async () => {
    const cleared = setup([{ id: OWN_ASSET, fileId: 'ik-own' }]);
    await cleared.service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, photo_order: [] }]),
    );
    expect(cleared.tx.asset.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [OWN_ASSET] } },
    });

    const untouched = setup([{ id: OWN_ASSET, fileId: 'ik-own' }]);
    await untouched.service.update(
      HOTEL_ID,
      roomsById([{ id: ROOM_ID, capacity: 4 }]),
    );
    expect(untouched.tx.asset.findMany).not.toHaveBeenCalled();
    expect(untouched.files.deleteFileFromImageKit).not.toHaveBeenCalled();
  });
});
