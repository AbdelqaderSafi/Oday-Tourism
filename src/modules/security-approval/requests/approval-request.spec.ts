// See security-approval.catalog.spec.ts: the generated client is ESM, and only the real Decimal is needed here.
jest.mock('generated/prisma/client', () => {
  const runtime = jest.requireActual<
    typeof import('@prisma/client-runtime-utils')
  >('@prisma/client-runtime-utils');
  return { Prisma: { Decimal: runtime.Decimal } };
});

import { Prisma } from 'generated/prisma/client';
import {
  checkPassports,
  createApprovalRequestSchema,
} from './approval-request.validation';
import { verifyKashierSignature } from './kashier-signature';
import type { KashierOrder } from './kashier.client';
import { resolvePayment } from './payment-outcome';

describe('verifyKashierSignature', () => {
  // The worked example from Kashier's webhook documentation, signed with the key "11111".
  const data = {
    amount: 1,
    channel: 'online | e-commerce',
    currency: 'EGP',
    kashierOrderId: '9ad06b17-755b-4e21-9774-aff3e2726ac9',
    merchantOrderId: '1653481557813',
    method: 'card',
    orderReference: 'TEST-ORD-38855',
    status: 'SUCCESS',
    transactionId: 'TX-249893963',
    transactionResponseCode: '00',
    signatureKeys: [
      'transactionResponseCode',
      'amount',
      'channel',
      'currency',
      'kashierOrderId',
      'merchantOrderId',
      'method',
      'orderReference',
      'status',
      'transactionId',
    ],
  };
  const signature =
    '9610477b2255b2a8ef84fd89adfaa5f1305ff9c20324205851890f1ea03109f4';

  it("accepts Kashier's documented example, in either letter case", () => {
    expect(verifyKashierSignature(data, signature, '11111')).toBe(true);
    expect(verifyKashierSignature(data, signature.toUpperCase(), '11111')).toBe(
      true,
    );
  });

  it('rejects a changed field, another key, or a missing signature', () => {
    expect(
      verifyKashierSignature({ ...data, amount: 2 }, signature, '11111'),
    ).toBe(false);
    expect(verifyKashierSignature(data, signature, '22222')).toBe(false);
    expect(verifyKashierSignature(data, undefined, '11111')).toBe(false);
    expect(verifyKashierSignature(data, 'zz', '11111')).toBe(false);
    expect(verifyKashierSignature(undefined, signature, '11111')).toBe(false);
  });
});

describe('resolvePayment', () => {
  const expiresAt = new Date('2027-01-01T12:00:00Z');
  const before = new Date('2027-01-01T11:30:00Z');
  const expected = {
    merchantId: 'MID-1',
    order: 'SA-1',
    amount: new Prisma.Decimal('110.75'),
    currency: 'USD',
    expiresAt,
  };
  const order = (
    transactions: KashierOrder['transactions'],
    totalCapturedAmount = '0',
    over: Partial<KashierOrder> = {},
  ): KashierOrder => ({
    order: { amount: '110.75', currency: 'USD' },
    merchantId: 'MID-1',
    merchantOrderId: 'SA-1',
    totalCapturedAmount,
    transactions,
    ...over,
  });
  const success = {
    operation: 'pay',
    status: 'SUCCESS',
    transactionId: 'TX-1',
  };
  const declined = { operation: 'pay', status: 'FAILURE' };
  const minutesAfterExpiry = (n: number) =>
    new Date(expiresAt.getTime() + n * 60_000);

  it('is paid only when the full amount was captured', () => {
    expect(
      resolvePayment(expected, order([success], '110.75'), before),
    ).toEqual({ status: 'paid', transactionId: 'TX-1' });
    expect(
      resolvePayment(expected, order([success], '110.74'), before).status,
    ).toBe('pending');
    expect(
      resolvePayment(
        expected,
        order([{ operation: 'authorize', status: 'SUCCESS' }]),
        before,
      ).status,
    ).toBe('pending');
  });

  it.each([
    ['amount', { order: { amount: '1', currency: 'USD' } }],
    ['currency', { order: { amount: '110.75', currency: 'EGP' } }],
    ['merchant', { merchantId: 'MID-2' }],
  ])('never accepts an order with another %s', (_name, over) => {
    expect(
      resolvePayment(expected, order([success], '110.75', over), before).status,
    ).toBe('mismatch');
  });

  // From a real Kashier test payment: the 3-D Secure steps are listed beside the payment itself.
  it('ignores 3-D Secure steps', () => {
    const steps = [
      { operation: '3dsecure_verify', status: 'SUCCESS' },
      { operation: 'authenticate_payer', status: 'PENDING' },
      { operation: '3dsecure_process_acs_result', status: 'SUCCESS' },
    ];
    expect(resolvePayment(expected, order(steps), before).status).toBe(
      'pending',
    );
    expect(
      resolvePayment(expected, order([...steps, success], '110.75'), before),
    ).toEqual({ status: 'paid', transactionId: 'TX-1' });
  });

  it('stays pending while the customer can still retry', () => {
    expect(resolvePayment(expected, null, before).status).toBe('pending');
    expect(
      resolvePayment(expected, order([declined, declined]), before).status,
    ).toBe('pending');
    expect(
      resolvePayment(expected, order([declined, declined, declined]), before)
        .status,
    ).toBe('failed');
  });

  it('expires after the grace period, unless a transaction is still pending', () => {
    const at = (n: number, o: KashierOrder | null = null) =>
      resolvePayment(expected, o, minutesAfterExpiry(n)).status;
    expect(at(10)).toBe('pending');
    expect(at(16)).toBe('expired');
    const waiting = order([{ operation: 'pay', status: 'PENDING' }]);
    expect(at(16, waiting)).toBe('pending');
    expect(at(25 * 60, waiting)).toBe('expired');
  });
});

describe('request validation', () => {
  const form = {
    full_name: 'Sample Applicant',
    whatsapp: '+96200000000',
    nationality: 'IRAQ_DOCUMENT',
    service_type: '24h',
    departure_country: 'Jordan',
    departure_airport: 'AMM',
    airline: 'EGYPTAIR',
    flight_ticket_number: '0771234567890',
    lang: 'ar',
    agreed_to_policies: 'true',
    expected_amount: '110.75',
    expected_currency: 'USD',
  };

  it('keeps leading zeros in the ticket and turns an empty one into null', () => {
    expect(createApprovalRequestSchema.parse(form).flight_ticket_number).toBe(
      '0771234567890',
    );
    expect(
      createApprovalRequestSchema.parse({ ...form, flight_ticket_number: '' })
        .flight_ticket_number,
    ).toBeNull();
  });

  it.each([
    { agreed_to_policies: 'false' },
    { expected_currency: 'EGP' },
    { service_type: '48h' },
    { travel_date: '2027-02-30' },
    { email: 'nope' },
    { airline: 'OTHER' },
    { full_name: ' ' },
  ])('rejects %p', (over) => {
    expect(
      createApprovalRequestSchema.safeParse({ ...form, ...over }).success,
    ).toBe(false);
  });

  it('checks passports by content, not by declared type', () => {
    const file = (content: string) =>
      [
        { buffer: Buffer.from(content, 'latin1'), mimetype: 'image/png' },
      ] as Express.Multer.File[];
    expect(checkPassports({ passport: file('%PDF-1.7') }).main.type).toBe(
      'application/pdf',
    );
    expect(() => checkPassports({ passport: file('<html>') })).toThrow();
    expect(() => checkPassports({ passport: file('RIFF0000WEBP') })).toThrow();
    expect(() => checkPassports({})).toThrow();
  });
});
