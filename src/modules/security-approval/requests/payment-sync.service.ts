import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApprovalPaymentStatus } from 'generated/prisma/client';
import { DatabaseService } from 'src/modules/database/database.service';
import { KashierClient } from './kashier.client';
import { PassportStorage } from './passport-storage';
import { EXPIRY_GRACE_MS, resolvePayment } from './payment-outcome';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SWEEP_INTERVAL_MS = 5 * MINUTE;
const SWEEP_BATCH = 50;

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

@Injectable()
export class PaymentSyncService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(PaymentSyncService.name);
  private timer?: NodeJS.Timeout;
  private sweeping = false;

  constructor(
    private readonly prisma: DatabaseService,
    private readonly kashier: KashierClient,
    private readonly storage: PassportStorage,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  // ─── One request ─────────────────────────────────────────────────────────

  // Asks Kashier for the current state and saves it. Never throws for a Kashier failure: the saved status stands
  // and a later poll, webhook or sweep tries again.
  async sync(id: string, minIntervalMs = 0): Promise<ApprovalPaymentStatus> {
    const now = new Date();
    if (minIntervalMs > 0) {
      const { count } = await this.prisma.securityApprovalRequest.updateMany({
        where: {
          id,
          OR: [
            { last_checked_at: null },
            {
              last_checked_at: { lte: new Date(now.getTime() - minIntervalMs) },
            },
          ],
        },
        data: { last_checked_at: now },
      });
      if (count === 0) return this.savedStatus(id);
    } else {
      await this.prisma.securityApprovalRequest.updateMany({
        where: { id },
        data: { last_checked_at: now },
      });
    }

    try {
      await this.check(id, now);
    } catch (error) {
      this.logger.warn(`Payment check for ${id}: ${reasonOf(error)}`);
    }
    return this.savedStatus(id);
  }

  private async savedStatus(id: string) {
    const { payment_status } =
      await this.prisma.securityApprovalRequest.findUniqueOrThrow({
        where: { id },
        select: { payment_status: true },
      });
    return payment_status;
  }

  private async check(id: string, now: Date) {
    const record = await this.prisma.securityApprovalRequest.findUniqueOrThrow({
      where: { id },
    });
    if (record.payment_status === 'paid') return;

    if (!record.session_id || !record.kashier_order) {
      // No payment page was ever opened, so there is nothing to ask Kashier about.
      if (now.getTime() - record.session_expires_at.getTime() > EXPIRY_GRACE_MS)
        await this.prisma.securityApprovalRequest.updateMany({
          where: { id, payment_status: 'pending', session_id: null },
          data: { payment_status: 'expired' },
        });
      return;
    }

    const order = await this.kashier.findOrder(record.kashier_order);
    const outcome = resolvePayment(
      {
        merchantId: this.kashier.merchantId,
        order: record.kashier_order,
        amount: record.amount,
        currency: record.currency,
        expiresAt: record.session_expires_at,
      },
      order,
      now,
    );

    switch (outcome.status) {
      case 'paid':
        // Wins over failed and expired too: a confirmed payment can be reported late.
        await this.prisma.securityApprovalRequest.updateMany({
          where: { id, payment_status: { not: 'paid' } },
          data: {
            payment_status: 'paid',
            paid_at: now,
            transaction_id: outcome.transactionId,
          },
        });
        return;
      case 'failed':
      case 'expired':
        // Only from pending, so a slower check cannot undo a payment.
        await this.prisma.securityApprovalRequest.updateMany({
          where: { id, payment_status: 'pending' },
          data: { payment_status: outcome.status },
        });
        return;
      case 'mismatch':
        this.logger.error(
          `Kashier's record for request ${id} does not match ours; review it in the Kashier dashboard`,
        );
        return;
    }
  }

  // ─── Webhook ─────────────────────────────────────────────────────────────

  // The body only says which order to look at. Repeated or out-of-order events are harmless.
  async handleWebhook(body: unknown, signature: string | undefined) {
    const data = (body as { data?: unknown } | null | undefined)?.data;
    if (!this.kashier.isAuthenticWebhook(data, signature))
      throw new UnauthorizedException();

    const { merchantOrderId } = data as { merchantOrderId?: unknown };
    if (typeof merchantOrderId !== 'string') return;
    const record = await this.prisma.securityApprovalRequest.findUnique({
      where: { kashier_order: merchantOrderId },
      select: { id: true },
    });
    if (!record) return;
    // Not awaited: Kashier expects an immediate answer, and the sweep covers a restart in between.
    this.sync(record.id).catch((error: unknown) =>
      this.logger.error(`Webhook for ${record.id}: ${reasonOf(error)}`),
    );
  }

  // ─── Periodic work ───────────────────────────────────────────────────────

  // Covers customers who never return to the site and webhooks that never arrive.
  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const pending = await this.prisma.securityApprovalRequest.findMany({
        where: {
          payment_status: 'pending',
          OR: [
            { last_checked_at: null },
            { last_checked_at: { lt: new Date(Date.now() - MINUTE) } },
          ],
        },
        orderBy: { last_checked_at: 'asc' },
        take: SWEEP_BATCH,
        select: { id: true },
      });
      for (const { id } of pending) await this.sync(id, MINUTE);
      await this.deleteOldPassports();
    } catch (error) {
      this.logger.error(`Sweep failed: ${reasonOf(error)}`);
    } finally {
      this.sweeping = false;
    }
  }

  // Off until the retention periods are set: deleted passports cannot be recovered.
  private retentionCutoff(key: string): Date | null {
    const days = Number(this.config.get<string>(key));
    return Number.isInteger(days) && days > 0
      ? new Date(Date.now() - days * DAY)
      : null;
  }

  private async deleteOldPassports() {
    const paid = this.retentionCutoff('APPROVAL_RETENTION_PAID_DAYS');
    const unpaid = this.retentionCutoff('APPROVAL_RETENTION_UNPAID_DAYS');
    const rules = [
      ...(paid
        ? [{ payment_status: 'paid' as const, created_at: { lt: paid } }]
        : []),
      ...(unpaid
        ? [
            {
              payment_status: { in: ['failed' as const, 'expired' as const] },
              created_at: { lt: unpaid },
            },
          ]
        : []),
    ];
    if (rules.length === 0) return;

    const rows = await this.prisma.securityApprovalRequest.findMany({
      where: { passport_key: { not: null }, OR: rules },
      take: SWEEP_BATCH,
      select: { id: true, passport_key: true, passport_extra_key: true },
    });
    for (const row of rows) {
      for (const key of [row.passport_extra_key, row.passport_key])
        if (key) await this.storage.delete(key);
      await this.prisma.securityApprovalRequest.update({
        where: { id: row.id },
        data: {
          passport_key: null,
          passport_type: null,
          passport_extra_key: null,
          passport_extra_type: null,
        },
      });
    }
  }
}
