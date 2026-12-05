/**
 * Form 4868 (Application for Automatic Extension of Time To File U.S. Individual Income Tax Return) -- MOCK model.
 * Modeled from the public form: identity and address, estimated tax liability, payments, amount paid
 * with the extension, out-of-country / 1040-NR boxes, and the payment instruction. Per the maintainer's
 * notes a signature is only needed when a payment is made; that is enforced here (illustrative).
 * The identifier is a FAKE SSN (4th and 5th digits 00). Never enter a real SSN.
 * Rule codes F4868-nnn are ILLUSTRATIVE. XML is ILLUSTRATIVE, NOT SCHEMA-VALID.
 */
import { z } from "zod";
import { money, nonNegMoney, toCents, fromCents, fmt, ssnSchema, isoDate } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { headerNodes } from "../header.js";
import { checkStated, headerField, bankSchema } from "./shared.js";
import { iso, rollWeekend } from "../dates.js";

const nameField = z.string().trim().min(1).max(35);
const address = z
  .object({
    line1: z.string().trim().min(1).max(35),
    city: z.string().trim().min(1).max(22),
    state: z.string().regex(/^[A-Z]{2}$/, "2-letter state code"),
    zip: z.string().regex(/^\d{5}$/, "5-digit ZIP"),
  })
  .strict();

export const schema4868 = z
  .object({
    taxYear: z.number().int().min(2023).max(2100),
    /** FAKE SSN only. */
    taxpayer: z.object({ ssn: ssnSchema, firstName: nameField, lastName: nameField, address }).strict(),
    spouse: z.object({ ssn: ssnSchema, firstName: nameField, lastName: nameField }).strict().optional(),
    /** Fiscal-year filers give the year-end date; calendar-year filers omit it. */
    fiscalYearEnd: isoDate.optional(),
    /** Out of the country on the regular due date (U.S. citizen/resident). */
    outOfCountry: z.boolean().default(false),
    /** 1040-NR filer with no wages subject to U.S. withholding. */
    nonresidentNoWithholding: z.boolean().default(false),
    /** Line 4. */ estimatedTaxLiability: nonNegMoney,
    /** Line 5. */ totalPayments: nonNegMoney,
    /** Line 7. */ amountPaidWithExtension: nonNegMoney.default(0),
    payment: z
      .object({
        method: z.enum(["achDebit", "cardOrEftps"]),
        bank: bankSchema.optional(),
        requestedPaymentDate: isoDate.optional(),
      })
      .strict()
      .optional(),
    header: headerField,
    stated: z.object({ balanceDue: money }).partial().strict().optional(),
  })
  .strict();

export type Data4868 = z.infer<typeof schema4868>;

export function dueDates4868(d: Data4868): { original: string; extended: string } {
  if (d.fiscalYearEnd) {
    const end = new Date(`${d.fiscalYearEnd}T00:00:00Z`);
    const orig = rollWeekend(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 4, 15)));
    const ext = rollWeekend(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 10, 15)));
    return { original: iso(orig), extended: iso(ext) };
  }
  return {
    original: iso(rollWeekend(new Date(Date.UTC(d.taxYear + 1, 3, 15)))),
    extended: iso(rollWeekend(new Date(Date.UTC(d.taxYear + 1, 9, 15)))),
  };
}

function check4868(d: Data4868, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const est = toCents(d.estimatedTaxLiability);
  const pay = toCents(d.totalPayments);
  const balanceDue = Math.max(0, est - pay);
  const paid = toCents(d.amountPaidWithExtension);
  checkStated(errors, warnings, "F4868-010", "stated.balanceDue", "Line 6 balance due", d.stated?.balanceDue, balanceDue);

  if (d.fiscalYearEnd && !d.fiscalYearEnd.startsWith(String(d.taxYear))) {
    errors.push(err("F4868-001", "fiscalYearEnd", "Fiscal year end must fall in the stated tax year"));
  }
  if (d.spouse && d.spouse.ssn === d.taxpayer.ssn) errors.push(err("F4868-002", "spouse.ssn", "Spouse SSN equals the taxpayer SSN"));
  if (paid > 0 && !d.payment) {
    errors.push(err("F4868-003", "payment", "An amount is paid with the extension, so a payment method is required"));
  }
  if (paid === 0 && d.payment) {
    errors.push(err("F4868-004", "payment", "A payment method was given but the amount paid with the extension is zero"));
  }
  if (d.payment?.method === "achDebit" && !d.payment.bank) {
    errors.push(err("F4868-005", "payment.bank", "ACH debit needs bank routing/account"));
  }
  if (d.payment?.method === "cardOrEftps" && (d.payment.bank || d.payment.requestedPaymentDate)) {
    warnings.push(err("F4868-W05", "payment", "bank details and requestedPaymentDate only apply to ACH debit"));
  }
  const dues = dueDates4868(d);
  if (d.payment?.requestedPaymentDate && d.payment.requestedPaymentDate > dues.original) {
    warnings.push(err("F4868-W06", "payment.requestedPaymentDate", `Payment date is after the regular due date ${dues.original}; the Instructions for Form 4868 describe interest and penalties for tax paid after the regular due date`));
  }
  // Signature only with payment (maintainer notes; illustrative).
  if (paid > 0 && d.payment?.method === "achDebit" && !d.header?.signatureOption && !d.header?.achDebitAgreement) {
    errors.push(err("F4868-006", "header.signatureOption", "ACH debit payment needs a signature option (PIN) or the ACH debit agreement indicator"));
  }
  if (paid === 0 && d.header?.signatureOption) {
    warnings.push(err("F4868-W07", "header.signatureOption", "No signature is needed on an extension with no payment"));
  }
  if (paid > balanceDue) warnings.push(err("F4868-W08", "amountPaidWithExtension", `Amount paid (${fmt(paid)}) exceeds the balance due on line 6 (${fmt(balanceDue)})`));
  if (balanceDue > paid) warnings.push(err("F4868-W09", "amountPaidWithExtension", `Sandbox check: balance due of ${fmt(balanceDue - paid)} is unpaid. Form 4868 extends the time to file, not the time to pay.`));
  if (d.nonresidentNoWithholding && d.outOfCountry) warnings.push(err("F4868-W10", "outOfCountry", "Both the out-of-country and the 1040-NR no-withholding boxes are set"));
  return {
    line4_estimatedTaxLiability: fromCents(est),
    line5_totalPayments: fromCents(pay),
    line6_balanceDue: fromCents(balanceDue),
    line7_amountPaid: fromCents(paid),
    originalDueDate: dues.original,
    extendedDueDate: dues.extended,
  };
}

function xml4868(d: Data4868, c: Record<string, number | string>, timestamp: string): string {
  const a = (n: number) => n.toFixed(2);
  const body: XNode[] = [
    [
      "IRS4868",
      [
        ["EstimatedTaxLiabilityAmt", a(Number(c.line4_estimatedTaxLiability))],
        ["TotalPaymentsAmt", a(Number(c.line5_totalPayments))],
        ["BalanceDueAmt", a(Number(c.line6_balanceDue))],
        ["AmountPaidAmt", a(Number(c.line7_amountPaid))],
        ["OutOfCountryInd", d.outOfCountry ? "X" : "false"],
        ["NonresidentNoWithholdingInd", d.nonresidentNoWithholding ? "X" : "false"],
        ["ExtendedDueDt", String(c.extendedDueDate)],
        ...(d.payment
          ? ([["Payment", [["PaymentMethodCd", d.payment.method], ...(d.payment.bank ? ([["RoutingTransitNum", d.payment.bank.routing], ["BankAccountNum", d.payment.bank.account], ["BankAccountTypeCd", d.payment.bank.accountType]] as XNode[]) : []), ...(d.payment.requestedPaymentDate ? ([["RequestedPaymentDt", d.payment.requestedPaymentDate]] as XNode[]) : [])]]] as XNode[])
          : []),
      ],
    ],
  ];
  return wrapReturn(
    "4868",
    [
      ...headerNodes(d.header),
      ["TaxYr", d.taxYear],
      ...(d.fiscalYearEnd ? ([["TaxPeriodEndDt", d.fiscalYearEnd]] as XNode[]) : []),
      ["Filer", [["SSN", d.taxpayer.ssn], ["FirstNm", d.taxpayer.firstName], ["LastNm", d.taxpayer.lastName], ["AddressLine1Txt", d.taxpayer.address.line1], ["CityNm", d.taxpayer.address.city], ["StateAbbreviationCd", d.taxpayer.address.state], ["ZIPCd", d.taxpayer.address.zip]]],
      ...(d.spouse ? ([["Spouse", [["SSN", d.spouse.ssn], ["FirstNm", d.spouse.firstName], ["LastNm", d.spouse.lastName]]]] as XNode[]) : []),
    ],
    body,
    timestamp,
  );
}

export const form4868: FormDef<Data4868> = {
  id: "4868",
  title: "Application for Automatic Extension of Time To File U.S. Individual Income Tax Return",
  period: "extension",
  family: "1040-ext",
  idKind: "SSN",
  description: "Sandbox model of an individual extension request with optional payment fields (identifier is a FAKE SSN; signature only when paying). Nothing is filed and no extension is obtained.",
  schema: schema4868,
  check: check4868,
  toXml: xml4868,
  // For SSN-keyed forms the `ein` slot carries the (fake) SSN used for duplicate detection.
  identity: (d) => ({ ein: d.taxpayer.ssn, taxYear: d.taxYear, period: "extension" }),
};
