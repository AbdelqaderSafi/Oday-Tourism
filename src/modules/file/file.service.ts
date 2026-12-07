import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { imageKitToken } from './imagekit.provider';
import ImageKit, { toFile } from '@imagekit/nodejs';
import { StorageEngine } from 'multer';
import { Readable } from 'stream';
import { AssetKind, Prisma } from 'generated/prisma/client';
import {
  detectImageType,
  MAX_OPTION_PHOTO_BYTES,
  OPTION_PHOTO_FIELD,
} from './image-type';

const invalidPhoto = (field: string, message: string) =>
  new BadRequestException({ code: 'INVALID_INPUT', message, field });

// Drains the whole part so the multipart parser can move on, but keeps at most maxBytes.
async function readUpTo(stream: Readable, maxBytes: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    if (size <= maxBytes) chunks.push(chunk as Buffer);
  }
  const truncated = (stream as Readable & { truncated?: boolean }).truncated;
  return size > maxBytes || truncated ? null : Buffer.concat(chunks);
}

@Injectable()
export class FileService {
  constructor(@Inject(imageKitToken) private imagekit: ImageKit) {}

  // Room and upgrade photos are checked by content before upload: JPEG, PNG or WebP, at most 5 MiB.
  private async uploadOptionPhoto(file: Express.Multer.File) {
    const bytes = await readUpTo(file.stream, MAX_OPTION_PHOTO_BYTES);
    if (!bytes)
      throw invalidPhoto(file.fieldname, 'حجم الصورة لا يتجاوز 5 ميغابايت');
    const mimetype = detectImageType(bytes);
    if (!mimetype)
      throw invalidPhoto(
        file.fieldname,
        'الصورة يجب أن تكون بصيغة JPEG أو PNG أو WebP',
      );
    const uploaded = await this.imagekit.files.upload({
      file: await toFile(bytes, file.originalname),
      fileName: file.originalname,
      folder: 'products',
      useUniqueFileName: true,
    });
    return { ...uploaded, mimetype, size: bytes.length };
  }

  imageKitMulterStorage() {
    const imageKitStorage: StorageEngine = {
      _handleFile: (req, file, cb) => {
        if (OPTION_PHOTO_FIELD.test(file.fieldname)) {
          this.uploadOptionPhoto(file)
            .then((res) => cb(null, res))
            .catch(cb);
          return;
        }
        toFile(file.stream)
          .then((fileData) =>
            this.imagekit.files
              .upload({
                file: fileData,
                fileName: file.originalname,
                folder: 'products',
                useUniqueFileName: true,
              })
              .then((res) => {
                cb(null, res);
              }),
          )
          .catch(cb);
      },
      _removeFile: (req, file, cb) => {
        if (!file.fileId) return cb(null);
        this.deleteFileFromImageKit(file.fileId)
          .then(() => cb(null))
          .catch(cb);
      },
    };
    return imageKitStorage;
  }
  createFileAssetData(
    file: Express.Multer.File,
    kind: AssetKind, // نوع الصورة (مثلاً فندق، رحلة، الخ)
    hotelId?: string,
    tripId?: string,
    galleryId?: string,
    offerId?: string,
  ): any /* نستخدم any أو نترك TypeScript يستنتج النوع لتجنب تعارض أنواع Prisma في الـ Nested Create */ {
    const data = {
      fileId: file.fileId!, // هدول موجودين دائماً من ImageKit
      url: file.url!,
      fileSizeInKB: Math.floor(file.size / 1024),
      fileType: file.mimetype,
      kind,
      hotelId: hotelId ?? null,
      tripId: tripId ?? null,
      offerId: offerId ?? null,
      galleryId: galleryId ?? null,
    };
    return data;
  }

  // createFileAssetData(
  //   file: Express.Multer.File,
  //   kind: AssetKind,
  //   hotelId?: string,
  //   tripId?: string,
  //   galleryId?: string,
  //   offerId?: string,
  // ): Prisma.AssetUncheckedCreateInput {
  //   return {
  //     fileId: file.fileId!,
  //     fileSizeInKB: Math.floor(file.size / 1024),
  //     url: file.url!,
  //     fileType: file.mimetype,
  //     kind,
  //     hotelId: hotelId!,
  //     tripId: tripId!,
  //     offerId: offerId!,
  //     galleryId: galleryId!,
  //   };
  // }

  deleteFileFromImageKit(fileId: string) {
    return this.imagekit.files.delete(fileId);
  }
}
