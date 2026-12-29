import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

// Passports live in a private S3-compatible bucket, never in ImageKit, whose files have public URLs.
@Injectable()
export class PassportStorage {
  private connection?: { client: S3Client; bucket: string };

  constructor(private readonly config: ConfigService) {}

  private connect() {
    if (this.connection) return this.connection;
    const read = (key: string) => this.config.get<string>(key)?.trim();
    const bucket = read('APPROVAL_BUCKET_NAME');
    const endpoint = read('APPROVAL_BUCKET_ENDPOINT');
    const accessKeyId = read('APPROVAL_BUCKET_ACCESS_KEY_ID');
    const secretAccessKey = read('APPROVAL_BUCKET_SECRET_ACCESS_KEY');
    if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException({
        code: 'STORAGE_NOT_CONFIGURED',
        message: 'رفع المرفقات غير متاح حالياً',
      });
    }
    this.connection = {
      bucket,
      client: new S3Client({
        endpoint,
        region: read('APPROVAL_BUCKET_REGION') || 'auto',
        credentials: { accessKeyId, secretAccessKey },
        // S3-compatible providers do not all support the SDK's newer default checksums.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      }),
    };
    return this.connection;
  }

  assertConfigured() {
    this.connect();
  }

  async save(key: string, bytes: Buffer, contentType: string) {
    const { client, bucket } = this.connect();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
  }

  // null when the object no longer exists.
  async read(key: string): Promise<Uint8Array | null> {
    const { client, bucket } = this.connect();
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      return (await object.Body?.transformToByteArray()) ?? null;
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  async delete(key: string) {
    const { client, bucket } = this.connect();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
}
