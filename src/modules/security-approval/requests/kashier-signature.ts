import { createHmac, timingSafeEqual } from 'crypto';

// RFC 3986, as Kashier's own samples encode: encodeURIComponent leaves !'()* as they are.
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function toPair(key: string, value: unknown): string[] {
  if (value === undefined) return [];
  if (value === null) return [key];
  const text =
    typeof value === 'object'
      ? JSON.stringify(value)
      : String(value as string | number | boolean);
  return [`${key}=${encode(text)}`];
}

// Kashier signs the `data` fields listed in signatureKeys, sorted by name, with the Payment API Key.
export function verifyKashierSignature(
  data: unknown,
  signature: string | undefined,
  apiKey: string,
): boolean {
  if (typeof data !== 'object' || data === null || !signature) return false;
  const fields = data as Record<string, unknown>;
  const keys = fields.signatureKeys;
  if (
    !Array.isArray(keys) ||
    keys.length === 0 ||
    !keys.every((key) => typeof key === 'string')
  )
    return false;

  const payload = [...keys]
    .sort()
    .flatMap((key) => toPair(key, fields[key]))
    .join('&');
  const expected = createHmac('sha256', apiKey).update(payload).digest();
  const received = Buffer.from(signature.trim(), 'hex');
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}
