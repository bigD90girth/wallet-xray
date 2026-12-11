const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Decode base58 to bytes; returns null on any invalid character. */
export function base58Decode(input: string): Uint8Array | null {
  if (input.length === 0) return null;
  // Leading '1's encode leading zero bytes and contribute nothing else.
  let leadingZeros = 0;
  while (leadingZeros < input.length && input[leadingZeros] === '1') leadingZeros++;
  const rest = input.slice(leadingZeros);
  if (rest.length === 0) return new Uint8Array(leadingZeros);

  const bytes: number[] = [0]; // little-endian accumulator
  for (const ch of rest) {
    const value = ALPHABET.indexOf(ch);
    if (value === -1) return null;
    let carry = value;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[leadingZeros + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

/** A Solana address is base58 encoding exactly 32 bytes. */
export function isValidSolanaAddress(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.length < 32 || trimmed.length > 44) return false;
  const decoded = base58Decode(trimmed);
  return decoded !== null && decoded.length === 32;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}
