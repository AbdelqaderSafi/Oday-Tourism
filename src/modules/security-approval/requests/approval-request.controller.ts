import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { IsPublic } from 'src/decorators/public.decorator';
import { ZodValidationPipe } from 'src/pipes/zod.validation.pipe';
import { ApprovalRequestFilter } from './approval-request.filter';
import { ApprovalRequestService } from './approval-request.service';
import {
  CreateApprovalRequestSwagger,
  DownloadPassportSwagger,
  FindApprovalRequestsSwagger,
  KashierWebhookSwagger,
  PaymentStatusSwagger,
} from './approval-request.swagger';
import {
  approvalListQuerySchema,
  checkPassports,
  createApprovalRequestSchema,
  MAX_PASSPORT_BYTES,
  parseIdempotencyKey,
  passportQuerySchema,
} from './approval-request.validation';
import type {
  ApprovalListQuery,
  CreateApprovalRequestDto,
  PassportQuery,
  UploadedPassports,
} from './approval-request.validation';
import { PaymentSyncService } from './payment-sync.service';

// Kept in memory until checked, then written to the private bucket.
const passportUploads = () =>
  FileFieldsInterceptor(
    [
      { name: 'passport', maxCount: 1 },
      { name: 'passport_extra', maxCount: 1 },
    ],
    {
      limits: {
        // The parser rejects a file that reaches the limit, so one more byte lets exactly 10 MiB through.
        fileSize: MAX_PASSPORT_BYTES + 1,
        files: 2,
        fields: 30,
        fieldSize: 16 * 1024,
      },
    },
  );

@ApiTags('طلبات الموافقات الأمنية والدفع')
@Controller('security-approval')
@UseFilters(ApprovalRequestFilter)
export class ApprovalRequestController {
  constructor(
    private readonly requests: ApprovalRequestService,
    private readonly payments: PaymentSyncService,
  ) {}

  @IsPublic(true)
  @Post('requests')
  @Throttle({ medium: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(passportUploads())
  @CreateApprovalRequestSwagger()
  async create(
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(
      new ZodValidationPipe(createApprovalRequestSchema, {
        detailedMessage: true,
      }),
    )
    dto: CreateApprovalRequestDto,
    @UploadedFiles() files: UploadedPassports,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { sessionUrl, replayed } = await this.requests.create(
      parseIdempotencyKey(idempotencyKey),
      dto,
      checkPassports(files),
    );
    res.setHeader('Cache-Control', 'no-store');
    if (replayed) res.status(HttpStatus.OK);
    return { sessionUrl };
  }

  @IsPublic(true)
  @SkipThrottle({ short: true, medium: true })
  @Post('payments/webhook')
  @HttpCode(HttpStatus.OK)
  @KashierWebhookSwagger()
  async webhook(
    @Body() body: unknown,
    @Headers('x-kashier-signature') signature: string | undefined,
  ): Promise<void> {
    await this.payments.handleWebhook(body, signature);
  }

  @IsPublic(true)
  @Get('payments/:trackingToken')
  @PaymentStatusSwagger()
  async paymentStatus(
    @Param('trackingToken') trackingToken: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.requests.getPaymentStatus(trackingToken);
  }

  @Get('admin/requests')
  @ApiBearerAuth()
  @FindApprovalRequestsSwagger()
  async findAll(
    @Query(new ZodValidationPipe(approvalListQuerySchema))
    query: ApprovalListQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.requests.findAll(query);
  }

  @Get('admin/requests/:id/passport')
  @ApiBearerAuth()
  @DownloadPassportSwagger()
  async passport(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(passportQuerySchema))
    { document }: PassportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.requests.readPassport(id, document);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.bytes, {
      type: file.type,
      disposition: `attachment; filename="${file.filename}"`,
      length: file.bytes.length,
    });
  }
}
