import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { setTimeout as sleep } from 'timers/promises';
import { Prisma, SecurityApprovalRequest } from 'generated/prisma/client';
import { DatabaseService } from 'src/modules/database/database.service';
import {
  APPROVAL_CURRENCY,
  type ApprovalListQuery,
  type CreateApprovalRequestDto,
  type PassportFiles,
} from './approval-request.validation';
import { KashierClient, KashierError } from './kashier.client';
import { PassportStorage } from './passport-storage';
import { PaymentSyncService } from './payment-sync.service';

const SESSION_LIFETIME_MS = 60 * 60_000;
// Longer than the Kashier timeout, so a crashed attempt frees the request by itself.
const SESSION_LOCK_MS = 30_000;
const SESSION_WAIT_MS = 10_000;
const SESSION_WAIT_STEP_MS = 500;
// At most one Kashier lookup per request in this window, however often the page polls.
const STATUS_CHECK_INTERVAL_MS = 5_000;

const TRACKING_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

export type SessionResult = {
  sessionUrl: string;
  trackingToken: string;
  replayed: boolean;
};

function hashPayload(dto: CreateApprovalRequestDto, files: PassportFiles) {
  return sha256(
    JSON.stringify([
      dto.full_name,
      dto.whatsapp,
      dto.email ?? null,
      dto.nationality,
      dto.service_type,
      dto.departure_country,
      dto.departure_airport,
      dto.travel_date ?? null,
      dto.airline,
      dto.custom_airline_name ?? null,
      dto.flight_ticket_number,
      dto.notes ?? null,
      dto.lang,
      dto.expected_amount.toFixed(2),
      sha256(files.main.bytes),
      files.extra ? sha256(files.extra.bytes) : null,
    ]),
  );
}

const optionUnavailable = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'OPTION_UNAVAILABLE',
    message,
    field,
  });

@Injectable()
export class ApprovalRequestService {
  private readonly logger = new Logger(ApprovalRequestService.name);

  constructor(
    private readonly prisma: DatabaseService,
    private readonly kashier: KashierClient,
    private readonly storage: PassportStorage,
    private readonly payments: PaymentSyncService,
  ) {}

  // ─── Create ──────────────────────────────────────────────────────────────

  async create(
    idempotencyKey: string,
    dto: CreateApprovalRequestDto,
    files: PassportFiles,
  ): Promise<SessionResult> {
    this.kashier.assertConfigured();
    this.storage.assertConfigured();

    const idempotency_hash = sha256(idempotencyKey);
    const payload_hash = hashPayload(dto, files);

    // Before pricing: a retry keeps the amount its request was created with.
    const existing = await this.findByKey(idempotency_hash);
    if (existing) return this.replay(existing, payload_hash);

    const quote = await this.quote(dto);
    if (!quote.amount.equals(dto.expected_amount)) {
      throw new ConflictException({
        code: 'PRICE_CHANGED',
        message: 'تغيّر السعر، راجع السعر الجديد ثم أعد الإرسال',
      });
    }

    const id = randomUUID();
    const passports = await this.savePassports(id, files);
    const now = new Date();
    let record: SecurityApprovalRequest;
    try {
      record = await this.prisma.securityApprovalRequest.create({
        data: {
          id,
          idempotency_hash,
          payload_hash,
          tracking_token: randomBytes(32).toString('hex'),
          full_name: dto.full_name,
          whatsapp: dto.whatsapp,
          email: dto.email ?? null,
          nationality: dto.nationality,
          nationality_label: quote.nationalityLabel,
          service_type: dto.service_type,
          departure_country: dto.departure_country,
          departure_airport: dto.departure_airport,
          travel_date: dto.travel_date ? new Date(dto.travel_date) : null,
          airline: dto.airline,
          airline_label: quote.airlineLabel,
          flight_ticket_number: dto.flight_ticket_number,
          notes: dto.notes ?? null,
          language: dto.lang,
          policies_agreed_at: now,
          amount: quote.amount,
          currency: APPROVAL_CURRENCY,
          session_expires_at: new Date(now.getTime() + SESSION_LIFETIME_MS),
          ...passports,
        },
      });
    } catch (error) {
      await this.discard([
        passports.passport_key,
        passports.passport_extra_key,
      ]);
      // The same key was submitted twice at once and the other request won.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const winner = await this.findByKey(idempotency_hash);
        if (winner) return this.replay(winner, payload_hash);
      }
      throw error;
    }
    return {
      sessionUrl: await this.openSession(record),
      trackingToken: record.tracking_token,
      replayed: false,
    };
  }

  private findByKey(idempotency_hash: string) {
    return this.prisma.securityApprovalRequest.findUnique({
      where: { idempotency_hash },
    });
  }

  private async replay(
    record: SecurityApprovalRequest,
    payload_hash: string,
  ): Promise<SessionResult> {
    if (record.payload_hash !== payload_hash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'مفتاح المحاولة مستخدم لطلب ببيانات مختلفة',
      });
    }
    return {
      sessionUrl: record.session_url ?? (await this.openSession(record)),
      trackingToken: record.tracking_token,
      replayed: true,
    };
  }

  private async quote(dto: CreateApprovalRequestDto) {
    const [nationality, airline] = await Promise.all([
      this.prisma.nationalityPricing.findFirst({
        where: { nationality: dto.nationality, is_deleted: false },
      }),
      this.prisma.airlinePricing.findFirst({
        where: { airline: dto.airline, is_deleted: false },
      }),
    ]);
    if (!nationality)
      throw optionUnavailable('nationality', 'الجنسية غير متاحة حالياً');
    if (!airline)
      throw optionUnavailable('airline', 'شركة الطيران غير متاحة حالياً');

    const price =
      dto.service_type === '24h'
        ? nationality.price_24h
        : nationality.price_72h;
    // 0 means this processing time is not offered, not that it is free.
    if (!price.greaterThan(0))
      throw optionUnavailable('service_type', 'مدة الخدمة غير متاحة للجنسية');

    return {
      amount: price.plus(airline.price),
      nationalityLabel: nationality.name_ar,
      airlineLabel:
        dto.airline === 'OTHER' && dto.custom_airline_name
          ? dto.custom_airline_name
          : airline.name_ar,
    };
  }

  // ─── Passport files ──────────────────────────────────────────────────────

  private async savePassports(id: string, { main, extra }: PassportFiles) {
    const keys = {
      passport_key: `security-approvals/${id}/1`,
      passport_extra_key: extra ? `security-approvals/${id}/2` : null,
    };
    try {
      await this.storage.save(keys.passport_key, main.bytes, main.type);
      if (extra && keys.passport_extra_key)
        await this.storage.save(
          keys.passport_extra_key,
          extra.bytes,
          extra.type,
        );
    } catch (error) {
      await this.discard([keys.passport_key, keys.passport_extra_key]);
      throw error;
    }
    return {
      ...keys,
      passport_type: main.type,
      passport_extra_type: extra?.type ?? null,
    };
  }

  private async discard(keys: (string | null)[]) {
    for (const key of keys) {
      if (!key) continue;
      try {
        await this.storage.delete(key);
      } catch {
        this.logger.error(`Could not delete the unused file ${key}`);
      }
    }
  }

  async readPassport(id: string, document: '1' | '2') {
    const record = await this.prisma.securityApprovalRequest.findUnique({
      where: { id },
      select: {
        passport_key: true,
        passport_type: true,
        passport_extra_key: true,
        passport_extra_type: true,
      },
    });
    const [key, type] =
      document === '2'
        ? [record?.passport_extra_key, record?.passport_extra_type]
        : [record?.passport_key, record?.passport_type];
    const bytes = key ? await this.storage.read(key) : null;
    if (!bytes || !type) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'الملف غير موجود',
      });
    }
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png' }[type];
    return {
      bytes,
      type,
      filename: `passport-${id}-${document}.${extension ?? 'pdf'}`,
    };
  }

  // ─── Kashier session ─────────────────────────────────────────────────────

  // One attempt runs at a time. After a failed or interrupted attempt the next one uses a new order reference:
  // a session whose response was lost cannot be paid, because its link was never given to anyone.
  private async openSession(record: SecurityApprovalRequest): Promise<string> {
    const { id } = record;
    const deadline = Date.now() + SESSION_WAIT_MS;
    for (;;) {
      const current =
        await this.prisma.securityApprovalRequest.findUniqueOrThrow({
          where: { id },
        });
      if (current.session_url) return current.session_url;

      const now = new Date();
      const attempt = current.session_attempts + 1;
      const order = `SA-${id.replaceAll('-', '')}-${attempt}`;
      const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
      const { count } = await this.prisma.securityApprovalRequest.updateMany({
        where: {
          id,
          session_id: null,
          session_attempts: current.session_attempts,
          OR: [
            { session_locked_until: null },
            { session_locked_until: { lt: now } },
          ],
        },
        data: {
          session_attempts: attempt,
          session_locked_until: new Date(now.getTime() + SESSION_LOCK_MS),
          kashier_order: order,
          session_expires_at: expiresAt,
          payment_status: 'pending',
        },
      });
      if (count === 1) return this.createSession(current, order, expiresAt);

      if (Date.now() >= deadline) {
        throw new ConflictException({
          code: 'REQUEST_IN_PROGRESS',
          message: 'الطلب قيد المعالجة، أعد المحاولة بعد قليل',
        });
      }
      await sleep(SESSION_WAIT_STEP_MS);
    }
  }

  private async createSession(
    record: SecurityApprovalRequest,
    order: string,
    expiresAt: Date,
  ) {
    try {
      const session = await this.kashier.createSession({
        order,
        amount: record.amount.toFixed(2),
        currency: record.currency,
        language: record.language,
        expiresAt,
        trackingToken: record.tracking_token,
        customerReference: record.id,
      });
      await this.prisma.securityApprovalRequest.update({
        where: { id: record.id },
        data: {
          session_id: session.sessionId,
          session_url: session.sessionUrl,
          session_locked_until: null,
        },
      });
      return session.sessionUrl;
    } catch (error) {
      await this.prisma.securityApprovalRequest.updateMany({
        where: { id: record.id, kashier_order: order },
        data: { session_locked_until: null },
      });
      if (!(error instanceof KashierError)) throw error;
      this.logger.error(`Session for request ${record.id}: ${error.message}`);
      throw new BadGatewayException({
        code: 'PAYMENT_UNAVAILABLE',
        message: 'تعذّر فتح صفحة الدفع، أعد المحاولة بعد قليل',
      });
    }
  }

  // ─── Payment status ──────────────────────────────────────────────────────

  async getPaymentStatus(trackingToken: string) {
    const record = TRACKING_TOKEN_RE.test(trackingToken)
      ? await this.prisma.securityApprovalRequest.findUnique({
          where: { tracking_token: trackingToken },
          select: { id: true, payment_status: true },
        })
      : null;
    if (!record) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'رمز المتابعة غير صالح',
      });
    }
    if (record.payment_status !== 'pending')
      return { status: record.payment_status };
    return {
      status: await this.payments.sync(record.id, STATUS_CHECK_INTERVAL_MS),
    };
  }

  // ─── Admin list ──────────────────────────────────────────────────────────

  async findAll({ page, limit }: ApprovalListQuery) {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.securityApprovalRequest.findMany({
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.securityApprovalRequest.count(),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id,
        created_at: r.created_at.toISOString(),
        full_name: r.full_name,
        whatsapp: r.whatsapp,
        email: r.email,
        nationality_label: r.nationality_label,
        service_type: r.service_type,
        departure_country: r.departure_country,
        departure_airport: r.departure_airport,
        travel_date: r.travel_date?.toISOString().slice(0, 10) ?? null,
        airline_label: r.airline_label,
        flight_ticket_number: r.flight_ticket_number,
        notes: r.notes,
        amount: r.amount.toFixed(2),
        currency: r.currency,
        payment_status: r.payment_status,
        has_passport: r.passport_key !== null,
        has_extra_passport: r.passport_extra_key !== null,
      })),
      total,
    };
  }
}
