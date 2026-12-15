// বাংলা মন্তব্য: RFC 4648 base32 alphabet, encode ও strict decode — src/server/totp.ts ও
// functions/_lib/edge/auth.ts উভয়ের একমাত্র উৎস (#2238, #2230 Phase 0 dedup)।
// বাংলা মন্তব্য (#2230 1C/A8 / #2226-A8 parity): decode এখন shared ও strict — অবৈধ
// ক্যারেক্টারে edge-ও throw করে (আগে edge lenient skip করত); server-এর decodeBase32-র
// সাথে একই আচরণ। callers নিজেরাই catch করে fail-closed করে (auth.ts → invalid_secret)।

export const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32Bytes(bytes: ArrayLike<number>): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32ToBytes(input: string): Uint8Array {
  const normalized = String(input || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');
  if (!normalized) {
    throw new Error('Base32 input cannot be empty.');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: ${normalized[i]}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export function decodeBase32ToBytes(input: string): Uint8Array {
  const normalized = String(input || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');
  if (!normalized) {
    throw new Error('Base32 input cannot be empty.');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character in secret: ${normalized[i]}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}
