import { Prisma } from 'generated/prisma/client';

export const OPTION_PHOTOS_SELECT = {
  orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  select: { id: true, url: true },
} satisfies Prisma.Room$photosArgs;

export const HOTEL_CATALOG_INCLUDE = {
  assets: true,
  translations: true,
  rooms: {
    where: { is_deleted: false },
    include: { translations: true, photos: OPTION_PHOTOS_SELECT },
  },
  addons: {
    where: { is_deleted: false },
    include: { translations: true, photos: OPTION_PHOTOS_SELECT },
  },
} satisfies Prisma.hotelsInclude;

export type HotelCatalogEntry = Prisma.hotelsGetPayload<{
  include: typeof HOTEL_CATALOG_INCLUDE;
}>;
