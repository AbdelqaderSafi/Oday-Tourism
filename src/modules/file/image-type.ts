export type ImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Buffer, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

// Reads the file signature, so a renamed or mislabelled file is caught whatever its declared type.
export function detectImageType(bytes: Buffer): ImageMimeType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, PNG_SIGNATURE)) return 'image/png';
  if (
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

// Room type and upgrade gallery uploads: roomPhotos[row][position] and addonPhotos[row][position].
export const OPTION_PHOTO_FIELD =
  /^(roomPhotos|addonPhotos)\[(\d+)\]\[(\d+)\]$/;

export const MAX_OPTION_PHOTO_BYTES = 5 * 1024 * 1024;
