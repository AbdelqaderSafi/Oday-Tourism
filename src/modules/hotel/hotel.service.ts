import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  AddonInput,
  AddonUpdateInput,
  CreateHotelDto,
  RoomInput,
  RoomUpdateInput,
  UpdateHotelRequest,
} from './types/hotel.dto';
import { Prisma } from 'generated/prisma/client';
import { DatabaseService } from '../database/database.service';
import { FileService } from '../file/file.service';
import { HotelQuery } from './types/hotel.types';
import { removeFields } from '../utils/object.util';
import { getDiscountPriceIssues, throwPriceIssues } from '../utils/price.util';
import { HOTEL_CATALOG_INCLUDE } from './util/hotel-catalog';
import { assertOccupancy } from '../utils/capacity.util';
import type { ChildFeePolicyValue } from '../utils/child-rules.util';
import {
  addonIdsRequired,
  invalidInput,
  roomIdsRequired,
} from '../hotel-availability/util/availability.errors';
import {
  groupHotelUploads,
  PhotoSlot,
  resolveOptionPhotos,
} from './util/option-photos';

type CatalogWriteRequest = Pick<
  UpdateHotelRequest,
  | 'rooms'
  | 'rooms_write_mode'
  | 'delete_room_ids'
  | 'addons'
  | 'addons_write_mode'
  | 'delete_addon_ids'
>;

type GalleryOwner =
  | { kind: 'ROOM_IMAGE'; roomId: string }
  | { kind: 'ADDON_IMAGE'; addonId: string };

// A row's new gallery and its request path for errors; photos is undefined when the gallery is left as it is.
type RowGallery = { photos: PhotoSlot[] | undefined; field: string };

// ImageKit file ids unlinked by the write, deleted only after it commits.
type DetachedFiles = string[];

const isExistingRoom = (
  row: RoomInput | RoomUpdateInput,
): row is RoomUpdateInput => 'id' in row;

const isExistingAddon = (
  row: AddonInput | AddonUpdateInput,
): row is AddonUpdateInput => 'id' in row;

type RowKeys = 'id' | 'translations' | 'photo_order';

// The row's editable columns: the id selects the row, translations and the gallery are written separately.
function columnsOf<T extends Partial<Record<RowKeys, unknown>>>(row: T) {
  const columns: Partial<T> = { ...row };
  delete columns.id;
  delete columns.translations;
  delete columns.photo_order;
  return columns as Omit<T, RowKeys>;
}

// Prisma writes SQL NULL into a Json column only through DbNull; a cleared policy must read back as null.
function roomColumns<
  T extends { child_fee_policy?: ChildFeePolicyValue | null },
>(columns: T) {
  const { child_fee_policy: policy, ...rest } = columns;
  return {
    ...rest,
    ...(policy !== undefined && {
      child_fee_policy: policy ?? Prisma.DbNull,
    }),
  };
}

const definedOnly = <T extends object>(value: T) =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as Partial<T>;

@Injectable()
export class HotelService {
  constructor(
    private readonly prismaService: DatabaseService,
    private readonly filesService: FileService,
  ) {}

  async create(createHotelDto: CreateHotelDto, files?: Express.Multer.File[]) {
    const uploads = groupHotelUploads(files);
    if (uploads.mainImages.length === 0) {
      throw new BadRequestException(
        'يجب إرفاق صورة رئيسية واحدة على الأقل للفندق',
      );
    }

    const hotelId = randomUUID();
    const { translations, rooms, addons, slug, ...rest } = createHotelDto;
    const photos = resolveOptionPhotos({ rooms, addons }, uploads);

    return this.prismaService.$transaction(async (tx) => {
      await tx.hotels.create({
        data: {
          id: hotelId,
          slug,
          ...rest,
        },
      });

      for (const translation of translations) {
        const { Facilities, ...translationRest } = translation;
        await tx.hotelTranslation.create({
          data: {
            hotel_id: hotelId,
            ...translationRest,
            Facilities: Facilities as Prisma.InputJsonValue,
          },
        });
      }

      for (const [index, room] of (rooms ?? []).entries()) {
        await this.createRoom(tx, hotelId, room, {
          photos: photos.rooms[index],
          field: `rooms.${index}.photo_order`,
        });
      }

      for (const [index, addon] of (addons ?? []).entries()) {
        await this.createAddon(tx, hotelId, addon, {
          photos: photos.addons[index],
          field: `addons.${index}.photo_order`,
        });
      }

      await this.insertHotelImages(tx, hotelId, uploads);

      return tx.hotels.findUniqueOrThrow({
        where: { id: hotelId },
        include: HOTEL_CATALOG_INCLUDE,
      });
    });
  }

  findAll(query: HotelQuery) {
    return this.prismaService.$transaction(async (prisma) => {
      const whereClause: Prisma.hotelsWhereInput = {
        ...(query.destination && { destination: query.destination }),
        ...(query.rating && { rating: query.rating }),
        is_deleted: false,
      };

      const pagination = this.prismaService.handleQueryPagination(query);
      const hotels = await prisma.hotels.findMany({
        ...removeFields(pagination, ['page']),
        where: whereClause,
        include: HOTEL_CATALOG_INCLUDE,
      });

      const count = await prisma.hotels.count({
        where: whereClause,
      });

      return {
        data: hotels,
        ...this.prismaService.formatPaginationResponse({
          page: pagination.page,
          count,
          limit: pagination.take,
        }),
      };
    });
  }

  findOne(id: string) {
    return this.prismaService.hotels.findUnique({
      where: { id },
      include: HOTEL_CATALOG_INCLUDE,
    });
  }

  async update(
    id: string,
    updateHotelDto: UpdateHotelRequest,
    files?: Express.Multer.File[],
  ) {
    const hotel = await this.prismaService.hotels.findUnique({
      where: { id },
      include: { assets: true, translations: true },
    });
    if (!hotel) throw new NotFoundException('الفندق غير موجود');

    const {
      deleteAssetIds,
      translations,
      rooms,
      rooms_write_mode,
      delete_room_ids,
      addons,
      addons_write_mode,
      delete_addon_ids,
      ...rest
    } = updateHotelDto;

    const discountFields = [
      'is_discounted',
      'initial_price',
      'initial_price_egp',
      'original_price',
      'original_price_egp',
    ] as const;
    if (discountFields.some((field) => rest[field] !== undefined)) {
      const merged = { ...hotel };
      for (const field of discountFields) {
        if (rest[field] !== undefined)
          Object.assign(merged, { [field]: rest[field] });
      }
      throwPriceIssues(getDiscountPriceIssues(merged));
    }

    const uploads = groupHotelUploads(files);
    const photos = resolveOptionPhotos({ rooms, addons }, uploads);
    const roomGallery = (index: number): RowGallery => ({
      photos: photos.rooms[index],
      field: `rooms.${index}.photo_order`,
    });
    const addonGallery = (index: number): RowGallery => ({
      photos: photos.addons[index],
      field: `addons.${index}.photo_order`,
    });

    const fileIdsToDelete = hotel.assets
      .filter((a) => deleteAssetIds?.includes(a.id))
      .map((a) => a.fileId);

    const detached = await this.prismaService.$transaction(async (tx) => {
      const detachedFiles: DetachedFiles = [];
      const catalogWrite = {
        rooms,
        rooms_write_mode,
        delete_room_ids,
        addons,
        addons_write_mode,
        delete_addon_ids,
      };
      if (
        [rooms, delete_room_ids, addons, delete_addon_ids].some(
          (field) => field !== undefined,
        )
      ) {
        await this.lockCatalogChanges(tx, id, catalogWrite);
      }

      if (deleteAssetIds?.length) {
        await tx.$executeRaw`
          DELETE FROM assets WHERE hotel_id = ${id}
          AND id IN (${Prisma.join(deleteAssetIds)})
        `;
      }

      await tx.hotels.update({
        where: { id },
        data: rest,
      });

      if (translations?.length) {
        for (const translation of translations) {
          const { Facilities, ...translationRest } = translation;
          const existing = await tx.hotelTranslation.findUnique({
            where: {
              hotel_id_language: {
                hotel_id: id,
                language: translation.language,
              },
            },
          });
          if (existing) {
            await tx.hotelTranslation.update({
              where: {
                hotel_id_language: {
                  hotel_id: id,
                  language: translation.language,
                },
              },
              data: {
                ...translationRest,
                Facilities: Facilities as Prisma.InputJsonValue,
              },
            });
          } else {
            await tx.hotelTranslation.create({
              data: {
                hotel_id: id,
                ...translationRest,
                Facilities: Facilities as Prisma.InputJsonValue,
              },
            });
          }
        }
      }

      if (rooms_write_mode === 'by_id') {
        for (const [index, row] of (rooms ?? []).entries()) {
          if (isExistingRoom(row))
            detachedFiles.push(
              ...(await this.updateRoom(
                tx,
                row,
                `rooms.${index}.`,
                roomGallery(index),
              )),
            );
          else await this.createRoom(tx, id, row, roomGallery(index));
        }
        if (delete_room_ids?.length) {
          await tx.room.updateMany({
            where: { id: { in: delete_room_ids }, hotel_id: id },
            data: { is_deleted: true },
          });
        }
      } else if (rooms !== undefined) {
        await tx.room.updateMany({
          where: { hotel_id: id, is_deleted: false },
          data: { is_deleted: true },
        });
        for (const [index, row] of rooms.entries()) {
          if (!isExistingRoom(row))
            await this.createRoom(tx, id, row, roomGallery(index));
        }
      }

      if (addons_write_mode === 'by_id') {
        for (const [index, row] of (addons ?? []).entries()) {
          if (isExistingAddon(row))
            detachedFiles.push(
              ...(await this.updateAddon(tx, row, addonGallery(index))),
            );
          else await this.createAddon(tx, id, row, addonGallery(index));
        }
        if (delete_addon_ids?.length) {
          await tx.hotelAddon.updateMany({
            where: { id: { in: delete_addon_ids }, hotel_id: id },
            data: { is_deleted: true },
          });
        }
      } else if (addons !== undefined) {
        await tx.hotelAddon.updateMany({
          where: { hotel_id: id, is_deleted: false },
          data: { is_deleted: true },
        });
        for (const [index, row] of addons.entries()) {
          if (!isExistingAddon(row))
            await this.createAddon(tx, id, row, addonGallery(index));
        }
      }

      await this.insertHotelImages(tx, id, uploads);
      return detachedFiles;
    });

    await Promise.allSettled(
      fileIdsToDelete.map((fileId) =>
        this.filesService.deleteFileFromImageKit(fileId),
      ),
    );
    await this.deleteUnreferencedFiles(detached);

    return this.prismaService.hotels.findUniqueOrThrow({
      where: { id },
      include: HOTEL_CATALOG_INCLUDE,
    });
  }

  remove(id: string) {
    return this.prismaService.hotels.update({
      where: { id },
      data: { is_deleted: true },
    });
  }

  private async insertHotelImages(
    tx: Prisma.TransactionClient,
    hotelId: string,
    uploads: {
      mainImages: Express.Multer.File[];
      subImages: Express.Multer.File[];
    },
  ) {
    const now = new Date();
    const allAssets = [
      ...uploads.mainImages.map((file) => ({
        ...file,
        kind: 'HOTEL_MAIN_IMAGE',
      })),
      ...uploads.subImages.map((file) => ({
        ...file,
        kind: 'HOTEL_GALLERY_IMAGE',
      })),
    ];
    for (const file of allAssets) {
      await tx.$executeRaw`
        INSERT INTO assets
          (id, storage_provider_name, file_id, url, file_type, file_size_in_kb, kind, hotel_id, created_at, updated_at)
        VALUES
          (${randomUUID()}, 'IMAGE_KIT', ${file['fileId']!}, ${file['url']!}, ${file.mimetype}, ${Math.floor(file.size / 1024)}, ${file.kind}, ${hotelId}, ${now}, ${now})
      `;
    }
  }

  // Replaces a room or upgrade gallery with the requested order. Retained assets must already belong to the owner.
  private async writeGallery(
    tx: Prisma.TransactionClient,
    owner: GalleryOwner,
    { photos, field }: RowGallery,
  ): Promise<DetachedFiles> {
    if (photos === undefined) return [];
    const ownerWhere =
      owner.kind === 'ROOM_IMAGE'
        ? { roomId: owner.roomId }
        : { addonId: owner.addonId };
    const current = await tx.asset.findMany({
      where: ownerWhere,
      select: { id: true, fileId: true },
    });
    const currentIds = new Set(current.map((asset) => asset.id));
    photos.forEach((slot, position) => {
      if ('assetId' in slot && !currentIds.has(slot.assetId))
        throw invalidInput(
          `${field}.${position}`,
          'asset_id لا يخص هذه الغرفة أو الترقية',
        );
    });
    const kept = new Set(
      photos.flatMap((slot) => ('assetId' in slot ? [slot.assetId] : [])),
    );
    const removed = current.filter((asset) => !kept.has(asset.id));
    if (removed.length) {
      await tx.asset.deleteMany({
        where: { id: { in: removed.map((asset) => asset.id) } },
      });
    }
    for (const [position, slot] of photos.entries()) {
      if ('assetId' in slot) {
        await tx.asset.update({
          where: { id: slot.assetId },
          data: { position },
        });
      } else {
        await tx.asset.create({
          data: {
            id: randomUUID(),
            fileId: slot.file.fileId!,
            url: slot.file.url!,
            fileType: slot.file.mimetype,
            fileSizeInKB: Math.floor(slot.file.size / 1024),
            kind: owner.kind,
            position,
            ...ownerWhere,
          },
        });
      }
    }
    return removed.map((asset) => asset.fileId);
  }

  private async deleteUnreferencedFiles(fileIds: DetachedFiles) {
    if (!fileIds.length) return;
    const stillUsed = await this.prismaService.asset.findMany({
      where: { fileId: { in: fileIds } },
      select: { fileId: true },
    });
    const used = new Set(stillUsed.map((asset) => asset.fileId));
    await Promise.allSettled(
      fileIds
        .filter((fileId) => !used.has(fileId))
        .map((fileId) => this.filesService.deleteFileFromImageKit(fileId)),
    );
  }

  // Room and add-on writes lock the hotel row first; calendar writes do the same, so the two never deadlock.
  private async lockCatalogChanges(
    tx: Prisma.TransactionClient,
    hotelId: string,
    request: CatalogWriteRequest,
  ) {
    const [hotel] = await tx.$queryRaw<{ calendar_managed_at: Date | null }[]>`
      SELECT calendar_managed_at FROM hotels WHERE id = ${hotelId} FOR UPDATE
    `;
    const managed = Boolean(hotel?.calendar_managed_at);
    if (request.rooms_write_mode === 'by_id') {
      const editedIds = (request.rooms ?? [])
        .filter(isExistingRoom)
        .map((row) => row.id);
      await this.assertActiveRooms(tx, hotelId, editedIds, 'rooms');
      await this.assertActiveRooms(
        tx,
        hotelId,
        request.delete_room_ids ?? [],
        'delete_room_ids',
      );
    } else if (request.rooms !== undefined && managed) {
      throw roomIdsRequired();
    }
    if (request.addons_write_mode === 'by_id') {
      const editedIds = (request.addons ?? [])
        .filter(isExistingAddon)
        .map((row) => row.id);
      await this.assertActiveAddons(tx, hotelId, editedIds, 'addons');
      await this.assertActiveAddons(
        tx,
        hotelId,
        request.delete_addon_ids ?? [],
        'delete_addon_ids',
      );
    } else if (request.addons !== undefined && managed) {
      throw addonIdsRequired();
    }
  }

  private async assertActiveAddons(
    tx: Prisma.TransactionClient,
    hotelId: string,
    addonIds: string[],
    field: string,
  ) {
    if (!addonIds.length) return;
    const found = await tx.hotelAddon.count({
      where: { id: { in: addonIds }, hotel_id: hotelId, is_deleted: false },
    });
    if (found !== addonIds.length)
      throw invalidInput(field, 'معرّف ترقية غير صالح لهذا الفندق');
  }

  private async createAddon(
    tx: Prisma.TransactionClient,
    hotelId: string,
    addon: AddonInput,
    gallery: RowGallery,
  ) {
    const addonId = randomUUID();
    const { translations, price, price_egp } = addon;
    await tx.hotelAddon.create({
      data: { id: addonId, hotel_id: hotelId, price, price_egp },
    });
    for (const translation of translations) {
      await tx.hotelAddonTranslation.create({
        data: { addon_id: addonId, ...translation },
      });
    }
    await this.writeGallery(tx, { kind: 'ADDON_IMAGE', addonId }, gallery);
  }

  private async updateAddon(
    tx: Prisma.TransactionClient,
    row: AddonUpdateInput,
    gallery: RowGallery,
  ): Promise<DetachedFiles> {
    const { id, translations } = row;
    await tx.hotelAddon.update({ where: { id }, data: columnsOf(row) });
    for (const translation of translations ?? []) {
      await tx.hotelAddonTranslation.upsert({
        where: {
          addon_id_language: { addon_id: id, language: translation.language },
        },
        update: {
          name: translation.name,
          description: translation.description,
        },
        create: { addon_id: id, ...translation },
      });
    }
    return this.writeGallery(tx, { kind: 'ADDON_IMAGE', addonId: id }, gallery);
  }

  private async assertActiveRooms(
    tx: Prisma.TransactionClient,
    hotelId: string,
    roomIds: string[],
    field: string,
  ) {
    if (!roomIds.length) return;
    const found = await tx.room.count({
      where: { id: { in: roomIds }, hotel_id: hotelId, is_deleted: false },
    });
    if (found !== roomIds.length)
      throw invalidInput(field, 'معرّف غرفة غير صالح لهذا الفندق');
  }

  private async createRoom(
    tx: Prisma.TransactionClient,
    hotelId: string,
    room: RoomInput,
    gallery: RowGallery,
  ) {
    const roomId = randomUUID();
    await tx.room.create({
      data: { id: roomId, hotel_id: hotelId, ...roomColumns(columnsOf(room)) },
    });
    for (const translation of room.translations) {
      await tx.roomTranslation.create({
        data: { room_id: roomId, ...translation },
      });
    }
    await this.writeGallery(tx, { kind: 'ROOM_IMAGE', roomId }, gallery);
  }

  // Only supplied keys change. A null free_child_count removes the extra-child policy, both tariffs included.
  private async updateRoom(
    tx: Prisma.TransactionClient,
    row: RoomUpdateInput,
    fieldPrefix: string,
    gallery: RowGallery,
  ): Promise<DetachedFiles> {
    const { id, translations } = row;
    const stored = await tx.room.findUniqueOrThrow({
      where: { id },
      select: {
        capacity: true,
        adult_capacity: true,
        child_capacity: true,
        children_under_3_capacity: true,
        children_under_6_capacity: true,
        children_6_to_12_capacity: true,
        free_child_count: true,
        extra_child_nightly_rate: true,
        extra_child_nightly_rate_egp: true,
        child_fee_policy: true,
        child_age_slots: true,
      },
    });
    const changed = definedOnly(columnsOf(row));
    const data = {
      ...(changed.free_child_count === null && {
        extra_child_nightly_rate: null,
        extra_child_nightly_rate_egp: null,
      }),
      ...changed,
    };
    assertOccupancy({ ...stored, ...data }, fieldPrefix);
    await tx.room.update({ where: { id }, data: roomColumns(data) });
    for (const translation of translations ?? []) {
      await tx.roomTranslation.upsert({
        where: {
          room_id_language: { room_id: id, language: translation.language },
        },
        update: {
          name: translation.name,
          description: translation.description,
        },
        create: { room_id: id, ...translation },
      });
    }
    return this.writeGallery(tx, { kind: 'ROOM_IMAGE', roomId: id }, gallery);
  }
}
