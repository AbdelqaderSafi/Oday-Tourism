import { z } from 'zod';
import { formatAmount, parseAmount } from '../hotel-availability/engine/money';

export const EXEMPTION_CUTOFFS = [3, 4, 6, 7, 12, 13] as const;
export const SLOT_CUTOFFS = [3, 6, 12, 13] as const;
const MAX_CHILD_AGE = 12;

// Stored and returned exactly as the dashboard sends them, with amounts normalised to two decimals.
export type ChildFeePolicyValue = {
  free_under_by_slot: (number | null)[];
  nightly_rate: string | null;
  nightly_rate_egp: string | null;
};

export type ChildAgeRateValue = {
  age: number;
  nightly_rate: string | null;
  nightly_rate_egp: string | null;
};

const AMOUNT_MESSAGE =
  'السعر رقم غير سالب بحد أقصى منزلتين عشريتين ولا يتجاوز 99999999.99، أو null';

const amountOrNull = z
  .union([z.null(), z.number(), z.string()])
  .transform((value, ctx): string | null => {
    if (value === null) return null;
    const cents = parseAmount(String(value));
    if (cents !== null) return formatAmount(cents);
    ctx.addIssue({ code: 'custom', message: AMOUNT_MESSAGE });
    return z.NEVER;
  });

const cutoffIn = (allowed: readonly number[], message: string) =>
  z.number(message).refine((cutoff) => allowed.includes(cutoff), message);

// Omitted keeps the stored policy, null clears it. Each slot exempts one child younger than its cutoff.
export const childFeePolicyField = z
  .strictObject(
    {
      free_under_by_slot: z.array(
        cutoffIn(
          EXEMPTION_CUTOFFS,
          `خانة الإعفاء null أو أحد الحدود ${EXEMPTION_CUTOFFS.join(' أو ')}`,
        ).nullable(),
        'free_under_by_slot يجب أن تكون مصفوفة',
      ),
      nightly_rate: amountOrNull.optional(),
      nightly_rate_egp: amountOrNull.optional(),
    },
    'child_fee_policy كائن أو null',
  )
  .transform(
    (policy): ChildFeePolicyValue => ({
      free_under_by_slot: policy.free_under_by_slot,
      nightly_rate: policy.nightly_rate ?? null,
      nightly_rate_egp: policy.nightly_rate_egp ?? null,
    }),
  )
  .nullable()
  .optional();

// Omitted keeps the stored list, [] clears it; null is rejected so a clear is always explicit.
export const childAgeSlotsField = z
  .array(
    cutoffIn(
      SLOT_CUTOFFS,
      `خانة عمر الطفل أحد الحدود ${SLOT_CUTOFFS.join(' أو ')}`,
    ),
    'child_age_slots يجب أن تكون مصفوفة؛ أرسل [] للمسح',
  )
  .optional();

export const childAgeRatesField = z
  .array(
    z.strictObject({
      age: z
        .number()
        .int()
        .min(0, `العمر عدد صحيح من 0 إلى ${MAX_CHILD_AGE}`)
        .max(MAX_CHILD_AGE, `العمر عدد صحيح من 0 إلى ${MAX_CHILD_AGE}`),
      nightly_rate: amountOrNull.optional(),
      nightly_rate_egp: amountOrNull.optional(),
    }),
    'child_age_rates يجب أن تكون مصفوفة؛ أرسل [] للمسح',
  )
  .superRefine((rules, ctx) => {
    const ages = rules.map((rule) => rule.age);
    if (new Set(ages).size !== ages.length)
      ctx.addIssue({
        code: 'custom',
        message: 'لا يجوز تكرار القاعدة لنفس العمر',
      });
    rules.forEach((rule, index) => {
      if (
        (rule.nightly_rate ?? null) === null &&
        (rule.nightly_rate_egp ?? null) === null
      )
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: 'كل قاعدة تحتاج سعرًا واحدًا على الأقل (USD أو EGP)',
        });
    });
  })
  .transform((rules): ChildAgeRateValue[] =>
    rules
      .map((rule) => ({
        age: rule.age,
        nightly_rate: rule.nightly_rate ?? null,
        nightly_rate_egp: rule.nightly_rate_egp ?? null,
      }))
      .sort((a, b) => a.age - b.age),
  )
  .optional();

export const childRuleFields = {
  child_fee_policy: childFeePolicyField,
  child_age_slots: childAgeSlotsField,
  child_age_rates: childAgeRatesField,
};

export type ChildRuleValues = {
  child_capacity?: number | null;
  child_fee_policy?: unknown;
  child_age_slots?: unknown;
};

const listLength = (value: unknown) =>
  Array.isArray(value) ? value.length : 0;

// Checked on the room after the request is merged with what is stored: every exemption slot and every
// occupancy slot is one child place, so each list must have exactly child_capacity entries.
export function childRuleIssues(
  values: ChildRuleValues,
): { field: 'child_fee_policy' | 'child_age_slots'; message: string }[] {
  const childCapacity = values.child_capacity ?? null;
  const issues: {
    field: 'child_fee_policy' | 'child_age_slots';
    message: string;
  }[] = [];
  const policy = values.child_fee_policy;
  if (policy !== null && policy !== undefined) {
    const slots =
      typeof policy === 'object' && 'free_under_by_slot' in policy
        ? listLength(policy.free_under_by_slot)
        : 0;
    if (!childCapacity)
      issues.push({
        field: 'child_fee_policy',
        message: 'سياسة الإعفاء تتطلب child_capacity أكبر من صفر',
      });
    else if (slots !== childCapacity)
      issues.push({
        field: 'child_fee_policy',
        message: `عدد خانات free_under_by_slot (${slots}) يجب أن يساوي child_capacity (${childCapacity})`,
      });
  }
  const slots = listLength(values.child_age_slots);
  if (slots && slots !== childCapacity)
    issues.push({
      field: 'child_age_slots',
      message: `عدد child_age_slots (${slots}) يجب أن يساوي child_capacity (${childCapacity ?? 'غير محدد'})`,
    });
  return issues;
}
