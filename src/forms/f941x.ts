/**
 * Form 941-X (Adjusted Employer's Quarterly Federal Tax Return or Claim for Refund) -- MOCK model.
 * Modeled from the public form: for each wage/tax line the filer gives the corrected amount and the
 * amount originally reported (or last corrected); the difference drives the tax correction.
 * Two processes: "adjustment" (the correction is applied to the current return period; underreported
 * tax is paid, overreported tax can be credited) and "claim" (overreported tax only, refund request).
 * Rule codes F941X-nnn are ILLUSTRATIVE. XML is ILLUSTRATIVE, NOT SCHEMA-VALID.
 */
import { z } from "zod";
import { money, nonNegMoney, toCents, fromCents, fmt, mulRate, isoDate } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { headerNodes } from "../header.js";
import { filerSchema, checkStated, headerField, SS_RATE, MEDICARE_RATE, ADDL_MEDICARE_RATE, refundSchema, checkRefund } from "./shared.js";

/** One 941-X row: amount as corrected vs amount originally reported (or as last corrected). */
const row = z.object({ corrected: nonNegMoney, previous: nonNegMoney }).strict();

export const schema941X = z
  .object({
    filer: filerSchema,
    taxYear: z.number().int().min(2009).max(2100),
    quarter: z.number().int().min(1).max(4),
    /** 1 for the first correction of this quarter, 2 for the next, and so on (part of the mock duplicate key). */
    correctionSequence: z.number().int().min(1).max(99).default(1),
    processType: z.enum(["adjustment", "claim"]),
    /** Wages and withholding rows. */
    wages: row.optional(),
    fitWithheld: row.optional(),
    ssWages: row.optional(),
    ssTips: row.optional(),
    medicareWages: row.optional(),
    addlMedicareWages: row.optional(),
    /** Research payroll tax credit (Form 8974) as corrected vs previously claimed. */
    researchCredit: row.optional(),
    /** Required when the correction increases tax: the date the errors were discovered. */
    dateDiscovered: isoDate.optional(),
    /** Claim process: certification choice (modeled loosely). */
    claimCertification: z.enum(["employeesConsented", "employeesRepaid", "noTaxWithheld", "employeesNotAffected"]).optional(),
    /** Part 4 explanation. Required for every correction. */
    explanation: z.string().trim().min(1).max(2000),
    refund: refundSchema.optional(),
    header: headerField,
    stated: z.object({ totalCorrection: money, balanceDue: money, refundDue: money }).partial().strict().optional(),
  })
  .strict();

export type Data941X = z.infer<typeof schema941X>;

type Row = { corrected: number; previous: number } | undefined;
const diff = (r: Row) => (r ? toCents(r.corrected) - toCents(r.previous) : 0);

export function compute941X(d: Data941X) {
  const fit = diff(d.fitWithheld);
  const ss = mulRate(diff(d.ssWages), SS_RATE);
  const ssTips = mulRate(diff(d.ssTips), SS_RATE);
  const med = mulRate(diff(d.medicareWages), MEDICARE_RATE);
  const addl = mulRate(diff(d.addlMedicareWages), ADDL_MEDICARE_RATE);
  const creditChange = diff(d.researchCredit); // a bigger credit lowers tax
  const total = fit + ss + ssTips + med + addl - creditChange;
  return { fit, ss, ssTips, med, addl, creditChange, total, balanceDue: Math.max(0, total), refundDue: Math.max(0, -total) };
}

function check941X(d: Data941X, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const c = compute941X(d);
  const rows: [string, Row][] = [
    ["wages", d.wages], ["fitWithheld", d.fitWithheld], ["ssWages", d.ssWages], ["ssTips", d.ssTips],
    ["medicareWages", d.medicareWages], ["addlMedicareWages", d.addlMedicareWages], ["researchCredit", d.researchCredit],
  ];
  if (rows.every(([, r]) => diff(r) === 0)) {
    errors.push(err("F941X-001", "(return)", "No row shows a difference between corrected and previously reported amounts; nothing to correct"));
  }
  if (d.processType === "claim" && c.total > 0) {
    errors.push(err("F941X-002", "processType", "The claim process is for overreported tax; this correction increases tax (the correction total is more than zero). The Instructions for Form 941-X (\"Overview of the Process\") describe the claim process as an option for overreported tax"));
  }
  if (d.processType === "claim" && c.total < 0 && !d.claimCertification) {
    errors.push(err("F941X-003", "claimCertification", "A claim for refund needs a certification choice"));
  }
  if (d.processType === "adjustment" && d.claimCertification) {
    warnings.push(err("F941X-W03", "claimCertification", "claimCertification applies to the claim process and is ignored for an adjustment"));
  }
  if (c.total > 0 && !d.dateDiscovered) {
    errors.push(err("F941X-004", "dateDiscovered", "Underreported tax requires the date the errors were discovered"));
  }
  if (c.total <= 0 && d.dateDiscovered) {
    warnings.push(err("F941X-W04", "dateDiscovered", "dateDiscovered is only needed when tax is underreported"));
  }
  if (diff(d.wages) < 0 && diff(d.fitWithheld) > 0) {
    warnings.push(err("F941X-W05", "fitWithheld", "Withholding increases while total wages decrease in the same correction"));
  }
  if (d.fitWithheld && d.wages && d.fitWithheld.corrected > d.wages.corrected) {
    errors.push(err("F941X-005", "fitWithheld", "Corrected income tax withheld exceeds corrected total wages"));
  }
  if (d.processType === "adjustment" && c.total < 0) {
    warnings.push(err("F941X-W06", "processType", "Under the adjustment process, overreported tax is applied as a credit to Form 941 for the quarter in which Form 941-X is filed; under the claim process, a refund or abatement is requested (Instructions for Form 941-X, \"Overview of the Process\")"));
  }
  checkRefund(errors, warnings, "F941X", d.processType === "claim" ? c.refundDue : 0, d.refund);

  const st = d.stated;
  checkStated(errors, warnings, "F941X-010", "stated.totalCorrection", "Total tax correction", st?.totalCorrection, c.total);
  checkStated(errors, warnings, "F941X-011", "stated.balanceDue", "Balance due", st?.balanceDue, c.balanceDue);
  checkStated(errors, warnings, "F941X-012", "stated.refundDue", "Refund due", st?.refundDue, c.refundDue);
  if (c.balanceDue > 0) warnings.push(err("F941X-W10", "(return)", `Additional tax of ${fmt(c.balanceDue)} is due with this adjustment`));
  return {
    fitCorrection: fromCents(c.fit),
    ssTaxCorrection: fromCents(c.ss),
    ssTipsTaxCorrection: fromCents(c.ssTips),
    medicareTaxCorrection: fromCents(c.med),
    addlMedicareTaxCorrection: fromCents(c.addl),
    researchCreditChange: fromCents(c.creditChange),
    totalCorrection: fromCents(c.total),
    balanceDue: fromCents(c.balanceDue),
    refundDue: fromCents(c.refundDue),
  };
}

function xml941X(d: Data941X, c: Record<string, number | string>, timestamp: string): string {
  const a = (n: number) => n.toFixed(2);
  const rowNode = (tag: string, r: Row): XNode[] =>
    r ? [[tag, [["CorrectedAmt", a(r.corrected)], ["PreviousAmt", a(r.previous)], ["DifferenceAmt", a(fromCents(diff(r)))]]]] : [];
  const lastDay = ["03-31", "06-30", "09-30", "12-31"][d.quarter - 1];
  const body: XNode[] = [
    [
      "IRS941X",
      [
        ["ProcessTypeCd", d.processType],
        ["CorrectionSequenceNum", d.correctionSequence],
        ...rowNode("Wages", d.wages),
        ...rowNode("FederalIncomeTaxWithheld", d.fitWithheld),
        ...rowNode("SocialSecurityWages", d.ssWages),
        ...rowNode("SocialSecurityTips", d.ssTips),
        ...rowNode("MedicareWagesTips", d.medicareWages),
        ...rowNode("AddlMedicareWagesTips", d.addlMedicareWages),
        ...rowNode("ResearchPayrollTaxCredit", d.researchCredit),
        ["TotalTaxCorrectionAmt", a(Number(c.totalCorrection))],
        ["BalanceDueAmt", a(Number(c.balanceDue))],
        ["RefundDueAmt", a(Number(c.refundDue))],
        ...(d.dateDiscovered ? ([["DateDiscoveredDt", d.dateDiscovered]] as XNode[]) : []),
        ...(d.claimCertification ? ([["ClaimCertificationCd", d.claimCertification]] as XNode[]) : []),
        ["ExplanationTxt", d.explanation],
      ],
    ],
  ];
  return wrapReturn(
    "941-X",
    [
      ...headerNodes(d.header),
      ["TaxYr", d.taxYear],
      ["QuarterNum", d.quarter],
      ["TaxPeriodEndDt", `${d.taxYear}-${lastDay}`],
      ["Filer", [["EIN", d.filer.ein], ["BusinessNameLine1Txt", d.filer.businessName]]],
    ],
    body,
    timestamp,
  );
}

export const form941X: FormDef<Data941X> = {
  id: "941-X",
  title: "Adjusted Employer's Quarterly Federal Tax Return or Claim for Refund",
  period: "quarterly",
  family: "94x-quarterly",
  description: "Corrects a previously filed Form 941: per-line corrected vs previously reported amounts, adjustment or claim process.",
  schema: schema941X,
  check: check941X,
  toXml: xml941X,
  identity: (d) => ({ ein: d.filer.ein, taxYear: d.taxYear, period: `Q${d.quarter}-X${d.correctionSequence}` }),
};
