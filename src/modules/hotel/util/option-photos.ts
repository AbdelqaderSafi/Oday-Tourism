import { OPTION_PHOTO_FIELD } from '../../file/image-type';
import { invalidInput } from '../../hotel-availability/util/availability.errors';

export const MAX_OPTION_PHOTOS = 10;
export const MAX_HOTEL_UPLOADS = 120;
const MAX_HOTEL_IMAGE_BYTES = 2 * 1024 * 1024;
const HOTEL_IMAGE_LIMITS = { mainImages: 5, subImages: 10 } as const;

export type PhotoRef = { asset_id: string } | { upload_field: string };

// A gallery position: an existing asset of the same room or upgrade, or a file uploaded in this request.
export type PhotoSlot = { assetId: string } | { file: Express.Multer.File };

export type HotelUploads = {
  mainImages: Express.Multer.File[];
  subImages: Express.Multer.File[];
  optionPhotos: Map<string, Express.Multer.File>;
};

type PhotoRows = { photo_order?: PhotoRef[] }[] | undefined;

// Per submitted row: the new gallery, or undefined when photo_order was omitted and the gallery stays as it is.
export type OptionPhotos = {
  rooms: (PhotoSlot[] | undefined)[];
  addons: (PhotoSlot[] | undefined)[];
};

export function groupHotelUploads(
  files: Express.Multer.File[] = [],
): HotelUploads {
  const uploads: HotelUploads = {
    mainImages: [],
    subImages: [],
    optionPhotos: new Map(),
  };
  for (const file of files) {
    if (file.fieldname === 'mainImages' || file.fieldname === 'subImages') {
      if (file.size > MAX_HOTEL_IMAGE_BYTES)
        throw invalidInput(file.fieldname, 'حجم الصورة لا يتجاوز 2 ميغابايت');
      uploads[file.fieldname].push(file);
    } else if (OPTION_PHOTO_FIELD.test(file.fieldname)) {
      if (uploads.optionPhotos.has(file.fieldname))
        throw invalidInput(file.fieldname, 'كل حقل صورة يحمل ملفًا واحدًا فقط');
      uploads.optionPhotos.set(file.fieldname, file);
    } else {
      throw invalidInput(
        file.fieldname,
        'حقل ملف غير معروف؛ الحقول المسموحة mainImages وsubImages وroomPhotos[row][position] وaddonPhotos[row][position]',
      );
    }
  }
  for (const field of ['mainImages', 'subImages'] as const) {
    if (uploads[field].length > HOTEL_IMAGE_LIMITS[field])
      throw invalidInput(
        field,
        `الحد الأقصى ${HOTEL_IMAGE_LIMITS[field]} صور في ${field}`,
      );
  }
  return uploads;
}

// roomPhotos[row][position]: row is the index in the submitted rooms array, position the index in its photo_order.
function resolveRows(
  rows: PhotoRows,
  kind: 'rooms' | 'addons',
  uploads: HotelUploads,
  used: Set<string>,
): (PhotoSlot[] | undefined)[] {
  const prefix = kind === 'rooms' ? 'roomPhotos' : 'addonPhotos';
  return (rows ?? []).map((row, rowIndex) =>
    row.photo_order?.map((ref, position): PhotoSlot => {
      if ('asset_id' in ref) return { assetId: ref.asset_id };
      const field = `${kind}.${rowIndex}.photo_order.${position}`;
      const expected = `${prefix}[${rowIndex}][${position}]`;
      if (ref.upload_field !== expected)
        throw invalidInput(
          field,
          `upload_field في هذا الموضع يجب أن يكون ${expected}`,
        );
      const file = uploads.optionPhotos.get(expected);
      if (!file)
        throw invalidInput(field, `لا يوجد ملف مرفوع في الحقل ${expected}`);
      used.add(expected);
      return { file };
    }),
  );
}

export function resolveOptionPhotos(
  request: { rooms?: PhotoRows; addons?: PhotoRows },
  uploads: HotelUploads,
): OptionPhotos {
  const used = new Set<string>();
  const photos = {
    rooms: resolveRows(request.rooms, 'rooms', uploads, used),
    addons: resolveRows(request.addons, 'addons', uploads, used),
  };
  for (const field of uploads.optionPhotos.keys()) {
    if (!used.has(field))
      throw invalidInput(
        field,
        'كل صورة مرفوعة يجب أن تُذكر مرة واحدة في photo_order للغرفة أو الترقية التي تخصها',
      );
  }
  return photos;
}
