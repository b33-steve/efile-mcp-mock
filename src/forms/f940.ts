/**
 * Form 940 (Employer's Annual Federal Unemployment (FUTA) Tax Return) -- MOCK model.
 * Modeled from the public form/instructions; line numbers approximate.
 * XML is ILLUSTRATIVE, NOT SCHEMA-VALID.
 */
import { z } from "zod";
import { nonNegMoney, toCents, fromCents, fmt, mulRate } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { filerSchema, checkStated, FUTA_NET_RATE } from "./shared.js";

export const schema940 = z
  .object({
    filer: filerSchema,
    taxYear: z.number().int().min(2023).max(2100),
    /** Line 1a: single state where contributions were paid */
    stateCode: z.string().regex(/^[A-Z]{2}$/, "two-letter state code"),
    /** Line 3 */ totalPayments: nonNegMoney,
    /** Line 4 */ exemptPayments: nonNegMoney.default(0),
    /** Line 5 */ paymentsOverWageBase: nonNegMoney.default(0),
    /** Lines 9-11 adjustments / credit reduction (dollars of tax) */
    adjStateUiExcluded: nonNegMoney.default(0),
    adjLateStateContrib: nonNegMoney.default(0),
    creditReduction: nonNegMoney.default(0),
    /** Line 13 */ futaDeposited: nonNegMoney,
    /** Part 5 quarterly liability */
    quarterlyLiability: z.tuple([nonNegMoney, nonNegMoney, nonNegMoney, nonNegMoney]).optional(),
    stated: z
      .object({ line7TaxableFutaWages: z.number(), line8FutaBeforeAdj: z.number(), line12TotalFuta: z.number(), line14BalanceDue: z.number(), line15Overpayment: z.number() })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

export type Data940 = z.infer<typeof schema940>;

export function compute940(d: Data940) {
  const line6 = toCents(d.exemptPayments) + toCents(d.paymentsOverWageBase);
  const line7 = toCents(d.totalPayments) - line6;
  const line8 = mulRate(Math.max(0, line7), FUTA_NET_RATE);
  const line12 = line8 + toCents(d.adjStateUiExcluded) + toCents(d.adjLateStateContrib) + toCents(d.creditReduction);
  const dep = toCents(d.futaDeposited);
  return { line6, line7, line8, line12, dep, balanceDue: Math.max(0, line12 - dep), overpayment: Math.max(0, dep - line12) };
}

function check940(d: Data940, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const c = compute940(d);
  const st = d.stated;
  if (c.line7 < 0) {
    errors.push(err("F940-001", "totalPayments", "Exempt payments plus payments over the wage base exceed total payments (line 7 would be negative)"));
  }
  checkStated(errors, warnings, "F940-010", "stated.line7TaxableFutaWages", "Line 7", st?.line7TaxableFutaWages, c.line7);
  checkStated(errors, warnings, "F940-011", "stated.line8FutaBeforeAdj", "Line 8", st?.line8FutaBeforeAdj, c.line8);
  checkStated(errors, warnings, "F940-012", "stated.line12TotalFuta", "Line 12", st?.line12TotalFuta, c.line12);
  checkStated(errors, warnings, "F940-013", "stated.line14BalanceDue", "Line 14", st?.line14BalanceDue, c.balanceDue);
  checkStated(errors, warnings, "F940-014", "stated.line15Overpayment", "Line 15", st?.line15Overpayment, c.overpayment);

  if (d.quarterlyLiability) {
    const total = d.quarterlyLiability.reduce((s, v) => s + toCents(v), 0);
    if (total !== c.line12) {
      errors.push(err("F940-020", "quarterlyLiability", `Quarterly liability total (${fmt(total)}) must equal line 12 (${fmt(c.line12)})`));
    }
  } else if (c.line12 > 50_000) {
    errors.push(err("F940-021", "quarterlyLiability", "Line 12 exceeds $500, so quarterly liability (Part 5) is required"));
  }
  if (c.balanceDue > 50_000) {
    warnings.push(err("F940-W10", "futaDeposited", `Balance due ${fmt(c.balanceDue)} exceeds $500; FUTA deposits were likely required during the year`));
  } else if (c.balanceDue > 0) {
    warnings.push(err("F940-W11", "futaDeposited", `Balance due of ${fmt(c.balanceDue)} must be paid with the return`));
  }
  if (c.overpayment > 0) warnings.push(err("F940-W12", "futaDeposited", `Overpayment of ${fmt(c.overpayment)}`));
  return {
    line6_subtotal: fromCents(c.line6),
    line7_taxableFutaWages: fromCents(c.line7),
    line8_futaBeforeAdj: fromCents(c.line8),
    line12_totalFuta: fromCents(c.line12),
    line13_deposited: fromCents(c.dep),
    line14_balanceDue: fromCents(c.balanceDue),
    line15_overpayment: fromCents(c.overpayment),
  };
}

function xml940(d: Data940, c: Record<string, number | string>, timestamp: string): string {
  const a = (k: string) => Number(c[k]).toFixed(2);
  const body: XNode[] = [
    [
      "IRS940",
      [
        ["StateCd", d.stateCode],
        ["TotalPaymentsToEmployeesAmt", d.totalPayments.toFixed(2)],
        ["ExemptPaymentsAmt", d.exemptPayments.toFixed(2)],
        ["PaymentsOverWageBaseAmt", d.paymentsOverWageBase.toFixed(2)],
        ["SubtotalAmt", a("line6_subtotal")],
        ["TotalTaxableFUTAWagesAmt", a("line7_taxableFutaWages")],
        ["FUTATaxBeforeAdjustmentsAmt", a("line8_futaBeforeAdj")],
        ["TotalFUTATaxAfterAdjustmentsAmt", a("line12_totalFuta")],
        ["FUTADepositedAmt", a("line13_deposited")],
        ["BalanceDueAmt", a("line14_balanceDue")],
        ["OverpaymentAmt", a("line15_overpayment")],
        ...(d.quarterlyLiability
          ? ([["QuarterlyLiability", d.quarterlyLiability.map((v, i): XNode => [`Qtr${i + 1}Amt`, v.toFixed(2)])]] as XNode[])
          : []),
      ],
    ],
  ];
  return wrapReturn(
    "940",
    [["TaxYr", d.taxYear], ["TaxPeriodEndDt", `${d.taxYear}-12-31`], ["Filer", [["EIN", d.filer.ein], ["BusinessNameLine1Txt", d.filer.businessName]]]],
    body,
    timestamp,
  );
}

export const form940: FormDef<Data940> = {
  id: "940",
  title: "Employer's Annual Federal Unemployment (FUTA) Tax Return",
  period: "annual",
  family: "94x-annual",
  description: "Annual FUTA return (0.6% net rate on wages up to the $7,000 base, plus adjustments).",
  schema: schema940,
  check: check940,
  toXml: xml940,
  identity: (d) => ({ ein: d.filer.ein, taxYear: d.taxYear, period: "annual" }),
};
