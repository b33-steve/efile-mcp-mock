/** Money helpers. All arithmetic is done in integer cents to avoid float drift. */
import { z } from "zod";

export const toCents = (dollars: number): number => Math.round(dollars * 100);
export const fromCents = (cents: number): number => cents / 100;
export const fmt = (cents: number): string => (cents / 100).toFixed(2);

/** Multiply cents by a rate and round to whole cents. */
export const mulRate = (cents: number, rate: number): number => Math.round(cents * rate);

/** Dollar amount with at most two decimal places. */
export const money = z
  .number()
  .finite()
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, {
    message: "must have at most 2 decimal places",
  });

export const nonNegMoney = money.refine((n) => n >= 0, { message: "must be >= 0" });

/** Fake-EIN-friendly format check: NN-NNNNNNN. */
export const einSchema = z.string().regex(/^\d{2}-\d{7}$/, "EIN must look like NN-NNNNNNN (use 00-0000000 for tests)");

export const TEST_EIN = "00-0000000";

/** Fake SSN placeholder. Test SSNs need "00" as 4th and 5th digits (per Pub 1436, which is not in schemas/; illustrative). */
export const TEST_SSN = "000-00-0000";
export const ssnSchema = z.string().regex(/^\d{3}-00-\d{4}$/, "Test SSN must look like NNN-00-NNNN (4th and 5th digits 00); use fake values only");

/** ABA routing number: 9 digits plus the standard 3-7-1 checksum. */
export const routingSchema = z
  .string()
  .regex(/^\d{9}$/, "routing number is 9 digits")
  .refine((r) => {
    const d = r.split("").map(Number);
    return (3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]! + d[8]!)) % 10 === 0;
  }, "routing number fails the ABA checksum");

export const accountSchema = z.string().regex(/^[A-Za-z0-9]{1,17}$/, "account number is 1-17 letters/digits");

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "not a real calendar date");

export const daysInMonth = (year: number, month1to12: number): number => new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
