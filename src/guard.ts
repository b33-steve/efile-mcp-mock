/**
 * Hosted-mode guard: the public copy of the mock accepts TEST identifiers only.
 * It refuses tool arguments containing real-looking SSNs, EINs, routing or bank account numbers,
 * so nobody pastes real taxpayer data into a public endpoint. The local stdio server does not use this.
 *
 * Allowed test shapes (the same ones the README and fixtures use):
 * - SSN written 3-2-4 (with - or space): area 000 (e.g. 000-00-0000)
 * - EIN written 2-7: prefix 00 (e.g. 00-0000000, ATS range 00-3000000..00-3999999)
 * - any other 9-digit run (unformatted SSN/EIN/ITIN, routing number): prefix 00
 * - values under a key containing "account": a single repeated digit or prefix 000
 * - in every case, a single repeated digit (111-11-1111, 99-9999999) is treated as obviously fake
 */
const SSN_FORMATTED = /(?<![\d.])(\d{3})[- ](\d{2})[- ](\d{4})(?![\d.])/g;
const EIN_FORMATTED = /(?<![\d.])(\d{2})-(\d{7})(?![\d.])/g;
const NINE_DIGITS = /(?<![\d.])(\d{9})(?![\d.])/g;
/** Numbers (as opposed to strings) are checked only under identifier-like keys, so amounts are never refused. */
const ID_KEY = /ssn|ein|tin|itin|routing|account|ident/i;
const ACCOUNT_DIGITS = /^\d{4,17}$/;

const repeated = (digits: string) => /^(\d)\1*$/.test(digits);

export interface GuardHit {
  path: string;
  kind: "ssn" | "ein" | "nine_digit_number" | "bank_account";
}

function checkString(value: string, path: string, key: string): GuardHit | undefined {
  for (const m of value.matchAll(SSN_FORMATTED)) {
    const d = `${m[1]}${m[2]}${m[3]}`;
    if (!d.startsWith("000") && !repeated(d)) return { path, kind: "ssn" };
  }
  for (const m of value.matchAll(EIN_FORMATTED)) {
    const d = `${m[1]}${m[2]}`;
    if (!d.startsWith("00") && !repeated(d)) return { path, kind: "ein" };
  }
  for (const m of value.matchAll(NINE_DIGITS)) {
    const d = m[1]!;
    if (!d.startsWith("00") && !repeated(d)) return { path, kind: "nine_digit_number" };
  }
  if (/account/i.test(key) && ACCOUNT_DIGITS.test(value) && !value.startsWith("000") && !repeated(value)) {
    return { path, kind: "bank_account" };
  }
  return undefined;
}

/** Returns the first real-looking identifier found in a tool's arguments, or undefined. Never returns the value itself. */
export function findRealIdentifier(input: unknown, path = "arguments", key = "", depth = 0): GuardHit | undefined {
  if (depth > 20) return undefined;
  if (typeof input === "string") return checkString(input, path, key);
  if (typeof input === "number" && Number.isInteger(input) && ID_KEY.test(key)) return checkString(String(input), path, key);
  if (Array.isArray(input)) {
    for (let i = 0; i < input.length; i++) {
      const hit = findRealIdentifier(input[i], `${path}[${i}]`, key, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  if (input && typeof input === "object") {
    for (const [k, v] of Object.entries(input)) {
      const hit = findRealIdentifier(v, `${path}.${k}`, k, depth + 1);
      if (hit) return hit;
    }
  }
  return undefined;
}

export const GUARD_MESSAGE =
  "The hosted sandbox accepts test identifiers only, and this request contains what looks like a real one. Use EINs starting 00 (e.g. 00-0000000), SSNs starting 000 (e.g. 000-00-0000), routing number 000000000 and bank account 0000. Never send real taxpayer data. This request was not processed or saved.";
