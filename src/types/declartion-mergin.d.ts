import { UserResponseDTO } from 'src/modules/auth/dto/auth.dto';

export type EnvVariables = {
  PORT: string;
  NODE_ENV: 'development' | 'production';
  DATABASE_URL: string;
  REDIS_URL: string;
  OTP_SECRET: string;
  IMAGEKIT_SECRET_KEY: string;
  JWT_SECRET: string;
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD: string;
  KASHIER_MODE?: 'test' | 'live';
  KASHIER_MERCHANT_ID?: string;
  KASHIER_API_KEY?: string;
  KASHIER_SECRET_KEY?: string;
  PUBLIC_API_URL?: string;
  FRONTEND_URL?: string;
  APPROVAL_BUCKET_NAME?: string;
  APPROVAL_BUCKET_ENDPOINT?: string;
  APPROVAL_BUCKET_REGION?: string;
  APPROVAL_BUCKET_ACCESS_KEY_ID?: string;
  APPROVAL_BUCKET_SECRET_ACCESS_KEY?: string;
  APPROVAL_RETENTION_PAID_DAYS?: string;
  APPROVAL_RETENTION_UNPAID_DAYS?: string;
};

declare global {
  namespace Express {
    namespace Multer {
      // eslint-disable-next-line @typescript-eslint/no-empty-object-type
      interface File extends ImageKit.Files.FileUploadResponse {
        fileId?: string;
        url?: string;
      }
    }
    interface Request {
      user?: UserResponseDTO['user'];
    }
  }
  namespace NodeJS {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface ProcessEnv extends EnvVariables {}
  }
}
