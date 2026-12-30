import { z } from "zod";
import { einSchema, money, nonNegMoney, toCents, mulRate, fmt, routingSchema, accountSchema, daysInMonth } from "../money.js";
import { headerSchema } from "../header.js";
import { err, type Issue } from "../types.js";
import type { XNode } from "../xml.js";

export const SS_RATE = 0.124;
export const MEDICARE_RATE = 0.029;
export const ADDL_MEDICARE_RATE = 0.009;
export const FUTA_NET_RATE = 0.006;

/** Business address of the filer (illustrative US address block; same field names as the 4868 and 7004 inputs). */
export const filerAddressSchema = z
  .object({
    line1: z.string().trim().min(1).max(35),
    city: z.string().trim().min(1).max(22),
    state: z.string().regex(/^[A-Z]{2}$/, "2-letter state code"),
    zip: z.string().regex(/^\d{5}$/, "5-digit ZIP"),
  })
  .strict();

/** Not strict (existing clients may send extra keys); unknown keys are dropped and reported by ignoredFilerKeys as a warning. */
export const filerSchema = z.object({
  ein: einSchema,
  businessName: z.string().trim().min(1).max(60),
  tradeName: z.string().trim().max(60).optional(),
  address: filerAddressSchema.optional(),
});

const FILER_KEYS: ReadonlySet<string> = new Set(Object.keys(filerSchema.shape));

/** Keys in the raw `filer` input that the schema does not know (and therefore ignores). */
export function ignoredFilerKeys(data: unknown): string[] {
  const filer = (data as { filer?: unknown } | null | undefined)?.filer;
  if (typeof filer !== "object" || filer === null || Array.isArray(filer)) return [];
  return Object.keys(filer).filter((k) => !FILER_KEYS.has(k));
}
export type Filer = z.infer<typeof filerSchema>;

/** ReturnHeader Filer children for the 94x forms: EIN, business name (line 2 = trade name), and USAddress when supplied. */
export function filerNodes(f: Filer): XNode[] {
  return [
    ["EIN", f.ein],
    ["BusinessNameLine1Txt", f.businessName],
    ...(f.tradeName ? ([["BusinessNameLine2Txt", f.tradeName]] as XNode[]) : []),
    ...(f.address
      ? ([["USAddress", [["AddressLine1Txt", f.address.line1], ["CityNm", f.address.city], ["StateAbbreviationCd", f.address.state], ["ZIPCd", f.address.zip]]]] as XNode[])
      : []),
  ];
}

/** Check a caller-stated total against the recomputed one (cents). >$1 is an error, 1c..$1 a warning. */
export function checkStated(
  errors: Issue[],
  warnings: Issue[],
  code: string,
  path: string,
  label: string,
  stated: number | undefined,
  computedCents: number,
): void {
  if (stated === undefined) return;
  const diff = Math.abs(toCents(stated) - computedCents);
  if (diff === 0) return;
  const msg = `${label}: stated ${stated.toFixed(2)} but computed ${fmt(computedCents)}`;
  if (diff > 100) errors.push(err(code, path, msg));
  else warnings.push(err(`${code}-RND`, path, `${msg} (rounding difference <= $1.00)`));
}

/** Social security / Medicare block shared by 941 and 944. */
export const ssMedicareInputs = {
  ssWages: nonNegMoney.default(0),
  ssTips: nonNegMoney.default(0),
  medicareWages: nonNegMoney.default(0),
  addlMedicareWages: nonNegMoney.default(0),
  section3121qAmount: nonNegMoney.default(0),
};

export function ssMedicare(d: {
  ssWages: number;
  ssTips: number;
  medicareWages: number;
  addlMedicareWages: number;
  section3121qAmount: number;
}) {
  const ssTax = mulRate(toCents(d.ssWages), SS_RATE);
  const ssTipsTax = mulRate(toCents(d.ssTips), SS_RATE);
  const medicareTax = mulRate(toCents(d.medicareWages), MEDICARE_RATE);
  const addlTax = mulRate(toCents(d.addlMedicareWages), ADDL_MEDICARE_RATE);
  const total = ssTax + ssTipsTax + medicareTax + addlTax;
  return { ssTax, ssTipsTax, medicareTax, addlTax, total, q3121: toCents(d.section3121qAmount) };
}

export const adjMoney = money; // adjustments may be negative

export const statedSchema = z.record(z.string(), money).optional();

/** Optional return header block (Software ID, ETIN, test indicator, signature option). */
export const headerField = headerSchema.optional();

export const bankSchema = z
  .object({ routing: routingSchema, account: accountSchema, accountType: z.enum(["checking", "savings"]) })
  .strict();

/** Refund choice (direct deposit of 94x refunds is a TY2026 item per maintainer notes; modeled loosely). */
export const refundSchema = z
  .object({ choice: z.enum(["applyToNextReturn", "sendRefund", "directDeposit"]), bank: bankSchema.optional() })
  .strict();

export function checkRefund(errors: Issue[], warnings: Issue[], prefix: string, overpaymentCents: number, refund: z.infer<typeof refundSchema> | undefined): void {
  if (!refund) {
    if (overpaymentCents > 0) warnings.push(err(`${prefix}-W40`, "refund", "Overpayment with no refund choice; the form default is to apply it to the next return"));
    return;
  }
  if (overpaymentCents === 0) errors.push(err(`${prefix}-060`, "refund", "A refund choice was given but there is no overpayment"));
  if (refund.choice === "directDeposit" && !refund.bank) errors.push(err(`${prefix}-061`, "refund.bank", "directDeposit needs bank routing/account"));
  if (refund.choice !== "directDeposit" && refund.bank) errors.push(err(`${prefix}-062`, "refund.bank", "bank details are only valid with choice directDeposit"));
}

/** Daily liability entries for one period: index 0 = day 1. */
export const dailyLiability = z.array(nonNegMoney).max(31);

export const sumCents = (xs: number[]): number => xs.reduce((s, v) => s + toCents(v), 0);

/** Checks that each month's list has no more entries than the month has days. Returns grand total in cents. */
export function checkDaily(errors: Issue[], code: string, path: string, months: { year: number; month: number; amounts: number[] }[]): number {
  let total = 0;
  for (const m of months) {
    const days = daysInMonth(m.year, m.month);
    if (m.amounts.length > days) {
      errors.push(err(code, path, `${m.year}-${String(m.month).padStart(2, "0")} has ${days} days but ${m.amounts.length} daily amounts were given`));
    }
    total += sumCents(m.amounts);
  }
  return total;
}

/** Form 8974 (Qualified Small Business Payroll Tax Credit for Increasing Research Activities), modeled loosely. */
export const form8974Schema = z
  .object({
    creditAmount: nonNegMoney,
    /** Certification that the filer elected the payroll tax credit on Form 6765. */
    electedOnForm6765: z.literal(true),
  })
  .strict();

/**
 * Credit must match the return line, and cannot exceed the employer share of social security (6.2%)
 * and Medicare (1.45%) tax for the period (the limit is modeled simply; verify against the form). Annual cap 500,000.
 */
export function check8974(
  errors: Issue[],
  warnings: Issue[],
  prefix: string,
  creditLine: number,
  f: z.infer<typeof form8974Schema> | undefined,
  wages: { ssWages: number; ssTips: number; medicareWages: number },
): void {
  const credit = toCents(creditLine);
  if (credit > 0 && !f) errors.push(err(`${prefix}-040`, "form8974", "A research payroll tax credit is claimed, so Form 8974 must be attached"));
  if (credit === 0 && f && toCents(f.creditAmount) > 0) errors.push(err(`${prefix}-041`, "form8974", "Form 8974 is attached but the return line shows no research credit"));
  if (!f) return;
  const amt = toCents(f.creditAmount);
  if (amt !== credit) errors.push(err(`${prefix}-042`, "form8974.creditAmount", `Form 8974 credit (${fmt(amt)}) must equal the credit on the return (${fmt(credit)})`));
  const limit = mulRate(toCents(wages.ssWages + wages.ssTips), 0.062) + mulRate(toCents(wages.medicareWages), 0.0145);
  if (amt > limit) errors.push(err(`${prefix}-043`, "form8974.creditAmount", `Credit exceeds the employer share of social security and Medicare tax for the period (${fmt(limit)}) (simplified limit)`));
  if (amt > 50_000_000) errors.push(err(`${prefix}-044`, "form8974.creditAmount", "Credit exceeds the $500,000 annual cap"));
  else if (amt > 25_000_000) warnings.push(err(`${prefix}-W45`, "form8974.creditAmount", "Credit above $250,000 only applies against the employer Medicare tax (Instructions for Form 8974)"));
}

export const thirdPartyDesigneeSchema = z
  .object({ name: z.string().trim().min(1).max(60), phone: z.string().regex(/^\d{10}$/, "10-digit phone, fake value"), pin: z.string().regex(/^\d{5}$/, "5-digit PIN") })
  .strict();
