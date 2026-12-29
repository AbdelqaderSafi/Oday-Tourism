import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { verifyKashierSignature } from './kashier-signature';

const HOSTS = {
  test: 'https://test-api.kashier.io',
  live: 'https://api.kashier.io',
} as const;

const REQUEST_TIMEOUT_MS = 15_000;

// Kashier closes the session after this many declined payments.
export const MAX_PAYMENT_ATTEMPTS = 3;

const amountSchema = z.union([z.string(), z.number()]).transform(String);

const createdSessionSchema = z.object({
  sessionId: z.string().min(1),
  sessionUrl: z.url({ protocol: /^https$/ }),
});

const orderSchema = z.object({
  order: z.object({ amount: amountSchema, currency: z.string() }),
  merchantId: z.string(),
  merchantOrderId: z.string(),
  totalCapturedAmount: amountSchema.optional(),
  transactions: z
    .array(
      z.object({
        operation: z.string().optional(),
        transactionId: z.string().optional(),
        status: z.string().optional(),
      }),
    )
    .default([]),
});

const ordersSchema = z.object({ data: z.array(z.unknown()).nullish() });

export type KashierOrder = z.infer<typeof orderSchema>;

export type CreateSessionInput = {
  order: string;
  amount: string;
  currency: string;
  language: 'ar' | 'en';
  expiresAt: Date;
  trackingToken: string;
  customerReference: string;
};

export class KashierError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

// The error shapes differ by failure type; see Kashier's "Error responses" page.
function errorReason(body: unknown): string {
  if (typeof body !== 'object' || body === null) return 'no details';
  const { messages, message, error, more_info } = body as Record<
    string,
    unknown
  >;
  const reason =
    (messages as { en?: unknown } | undefined)?.en ??
    message ??
    more_info ??
    error;
  return (JSON.stringify(reason) ?? 'no details').slice(0, 300);
}

@Injectable()
export class KashierClient {
  constructor(private readonly config: ConfigService) {}

  // Read on use, so the rest of the API runs before the keys are added.
  private settings() {
    const read = (key: string) => this.config.get<string>(key)?.trim();
    const mode = read('KASHIER_MODE') ?? 'test';
    const merchantId = read('KASHIER_MERCHANT_ID');
    const apiKey = read('KASHIER_API_KEY');
    const secretKey = read('KASHIER_SECRET_KEY');
    const apiUrl = read('PUBLIC_API_URL')?.replace(/\/+$/, '');
    const siteUrl = read('FRONTEND_URL')?.replace(/\/+$/, '');
    if (
      (mode !== 'test' && mode !== 'live') ||
      !merchantId ||
      !apiKey ||
      !secretKey ||
      !apiUrl ||
      !siteUrl
    ) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_NOT_CONFIGURED',
        message: 'الدفع الإلكتروني غير متاح حالياً',
      });
    }
    return {
      baseUrl: HOSTS[mode],
      merchantId,
      apiKey,
      secretKey,
      apiUrl,
      siteUrl,
    };
  }

  assertConfigured() {
    this.settings();
  }

  get merchantId() {
    return this.settings().merchantId;
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    const { baseUrl, secretKey } = this.settings();
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        // The raw key, without a Bearer prefix.
        headers: { ...init.headers, Authorization: secretKey },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await response.text();
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    } catch (error) {
      throw new KashierError(
        `Kashier is unreachable: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
    if (!response.ok) {
      throw new KashierError(
        `Kashier answered ${response.status}: ${errorReason(body)}`,
        response.status,
      );
    }
    return body;
  }

  private parse<T>(schema: z.ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) {
      const fields = result.error.issues.map((i) => i.path.join('.')).join();
      throw new KashierError(`Unexpected Kashier response (${fields})`);
    }
    return result.data;
  }

  // Carries only our own references: no name, contact details or passport.
  async createSession(input: CreateSessionInput) {
    const { merchantId, apiKey, apiUrl, siteUrl } = this.settings();
    const body = await this.call('/v3/payment/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({
        merchantId,
        order: input.order,
        amount: input.amount,
        currency: input.currency,
        expireAt: input.expiresAt.toISOString(),
        maxFailureAttempts: MAX_PAYMENT_ATTEMPTS,
        paymentType: 'credit',
        type: 'one-time',
        display: input.language,
        manualCapture: false,
        failureRedirect: false,
        redirectMethod: 'get',
        merchantRedirect: `${siteUrl}/${input.language}/airport-coordination/payment/${input.trackingToken}`,
        serverWebhook: `${apiUrl}/security-approval/payments/webhook`,
        description: 'Security approval request',
        customer: { reference: input.customerReference },
      }),
    });
    return this.parse(createdSessionSchema, body);
  }

  // null until the customer first tries to pay.
  async findOrder(order: string): Promise<KashierOrder | null> {
    let body: unknown;
    try {
      body = await this.call(
        `/v3/payment/orders?search=${encodeURIComponent(order)}`,
      );
    } catch (error) {
      if (error instanceof KashierError && error.status === 404) return null;
      throw error;
    }
    // `search` is a partial match, so keep the exact reference only.
    const match = (this.parse(ordersSchema, body).data ?? []).find(
      (row) => (row as KashierOrder | null)?.merchantOrderId === order,
    );
    return match ? this.parse(orderSchema, match) : null;
  }

  isAuthenticWebhook(data: unknown, signature: string | undefined) {
    return verifyKashierSignature(data, signature, this.settings().apiKey);
  }
}
