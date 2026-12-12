// বাংলা মন্তব্য: RFC 4648 base32 alphabet ও encode core — src/server/totp.ts ও
// functions/_lib/edge/auth.ts উভয়ের একমাত্র উৎস (#2238, #2230 Phase 0 dedup)।
// decode ইচ্ছাকৃতভাবে আলাদা: server strict (invalid char-এ throw) বনাম edge lenient
// (skip) — সেই parity সিদ্ধান্ত #2226-A8/Phase 2-এর আওতায়, এখানে নয়।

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
