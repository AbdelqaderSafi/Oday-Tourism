import { Prisma } from 'generated/prisma/client';
import { MAX_PAYMENT_ATTEMPTS, type KashierOrder } from './kashier.client';

const MINUTE = 60_000;
// A payment started just before the session expired may still be confirmed.
export const EXPIRY_GRACE_MS = 15 * MINUTE;
// A transaction still PENDING this long after expiry no longer holds the request open.
const PENDING_LIMIT_MS = 24 * 60 * MINUTE;

export type PaymentExpectation = {
  merchantId: string;
  order: string;
  amount: Prisma.Decimal;
  currency: string;
  expiresAt: Date;
};

export type PaymentOutcome =
  | { status: 'paid'; transactionId: string | null }
  | { status: 'pending' | 'failed' | 'expired' }
  // Kashier's record does not match ours: never paid, and needs a person to look at it.
  | { status: 'mismatch' };

const isPayment = (operation?: string) =>
  operation === 'pay' || operation === 'capture';

// Decides from Kashier's order record only; nothing here comes from the browser or the webhook body.
// Every session gets its own order reference, so the order also identifies the session.
export function resolvePayment(
  expected: PaymentExpectation,
  order: KashierOrder | null,
  now: Date,
): PaymentOutcome {
  const payments = (order?.transactions ?? []).filter((t) =>
    isPayment(t.operation),
  );

  if (order) {
    if (
      order.merchantId !== expected.merchantId ||
      order.merchantOrderId !== expected.order ||
      order.order.currency !== expected.currency ||
      !expected.amount.equals(order.order.amount)
    )
      return { status: 'mismatch' };

    const success = payments.find((t) => t.status === 'SUCCESS');
    const captured = new Prisma.Decimal(order.totalCapturedAmount ?? 0);
    if (success && captured.greaterThanOrEqualTo(expected.amount))
      return { status: 'paid', transactionId: success.transactionId ?? null };
  }

  const overdue = now.getTime() - expected.expiresAt.getTime();
  if (
    payments.some((t) => t.status === 'PENDING') &&
    overdue < PENDING_LIMIT_MS
  )
    return { status: 'pending' };

  // A single decline is not final: the customer can retry inside the session.
  const declined = payments.filter((t) => t.status === 'FAILURE').length;
  if (declined >= MAX_PAYMENT_ATTEMPTS) return { status: 'failed' };

  if (overdue > EXPIRY_GRACE_MS) return { status: 'expired' };
  return { status: 'pending' };
}
