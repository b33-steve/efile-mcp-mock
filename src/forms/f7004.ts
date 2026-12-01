/**
 * Form 7004 (Application for Automatic Extension of Time To File Certain Business Income Tax,
 * Information, and Other Returns) -- MOCK model.
 *
 * Due-date logic is derived from the public IRS "Form 7004 Due Dates" chart stored in
 * server/schemas/ty2026-7004-due-dates/: weekend rollover only (federal holidays NOT modeled), and special
 * cases (1120-F boxes 2/4, the 1120 June-30 fiscal year, 1065 section 1.6081-5 cases) are NOT modeled.
 * Form 1120-S and Form 8868 are "not available in this sandbox": 7004 requests for 1120-S are refused.
 * Rule codes F7004-nnn are ILLUSTRATIVE. XML is ILLUSTRATIVE, NOT SCHEMA-VALID.
 */
import { z } from "zod";
import { einSchema, money, nonNegMoney, toCents, fromCents, fmt, isoDate } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { headerNodes } from "../header.js";
import { checkStated, headerField, bankSchema } from "./shared.js";
import { fifteenthAfter, iso, monthEndAfter, rollWeekend } from "../dates.js";

export const RETURN_TYPES_7004 = ["1041", "1042", "1065", "1066", "1120", "1120-F", "706-GS(T)", "8804", "3520-A"] as const;
/** Returns 7004 can extend but which this company cannot file. */
export const UNAVAILABLE_7004 = ["1120-S"] as const;

/** Months after period end for the original due date, and whether the form is calendar-year only. */
const RULES: Record<(typeof RETURN_TYPES_7004)[number], { dueMonths: number; calendarOnly?: boolean }> = {
  "1041": { dueMonths: 4 },
  "1042": { dueMonths: 3, calendarOnly: true },
  "1065": { dueMonths: 3 },
  "1066": { dueMonths: 3 },
  "1120": { dueMonths: 4 },
  "1120-F": { dueMonths: 4 },
  "706-GS(T)": { dueMonths: 4, calendarOnly: true },
  "8804": { dueMonths: 3 },
  "3520-A": { dueMonths: 3 },
};

const returnType = z.string().superRefine((v, ctx) => {
  if ((UNAVAILABLE_7004 as readonly string[]).includes(v)) {
    ctx.addIssue({ code: "custom", message: `${v} is not available in this sandbox; it will not build an extension for it` });
  } else if (!(RETURN_TYPES_7004 as readonly string[]).includes(v)) {
    ctx.addIssue({ code: "custom", message: `Unsupported return type '${v}'. Supported: ${RETURN_TYPES_7004.join(", ")}` });
  }
});

export const schema7004 = z
  .object({
    filer: z
      .object({
        ein: einSchema,
        businessName: z.string().trim().min(1).max(60),
        address: z
          .object({
            line1: z.string().trim().min(1).max(35),
            city: z.string().trim().min(1).max(22),
            state: z.string().regex(/^[A-Z]{2}$/, "2-letter state code"),
            zip: z.string().regex(/^\d{5}$/, "5-digit ZIP"),
          })
          .strict(),
      })
      .strict(),
    /** The return being extended. */
    returnType,
    /** 1041 only: estates other than bankruptcy estates and trusts get 5.5 months; bankruptcy estates get 6. */
    estateVariant: z.enum(["estateOrTrust", "bankruptcyEstate"]).optional(),
    taxYear: z.number().int().min(2023).max(2100),
    taxPeriodEnd: isoDate,
    /** Short tax year? If so, a reason is required. */
    shortYear: z.boolean().default(false),
    shortYearReason: z.enum(["initialReturn", "finalReturn", "changeInAccountingPeriod", "consolidatedReturn", "other"]).optional(),
    /** Tentative total tax. */ tentativeTotalTax: nonNegMoney,
    /** Total payments and refundable credits. */ totalPayments: nonNegMoney,
    /** Amount paid with the extension. */ amountPaid: nonNegMoney.default(0),
    payment: z.object({ method: z.enum(["achDebit", "eftps"]), bank: bankSchema.optional() }).strict().optional(),
    header: headerField,
    stated: z.object({ balanceDue: money }).partial().strict().optional(),
  })
  .strict();

export type Data7004 = z.infer<typeof schema7004>;

export function dueDates7004(d: Data7004): { original: string; extended: string; extensionMonths: number } {
  const rule = RULES[d.returnType as keyof typeof RULES];
  const end = new Date(`${d.taxPeriodEnd}T00:00:00Z`);
  const dueRaw = fifteenthAfter(end, rule.dueMonths);
  const half = d.returnType === "1041" && d.estateVariant !== "bankruptcyEstate";
  const extRaw = half ? monthEndAfter(dueRaw, 5) : fifteenthAfter(dueRaw, 6);
  return { original: iso(rollWeekend(dueRaw)), extended: iso(rollWeekend(extRaw)), extensionMonths: half ? 5.5 : 6 };
}

function check7004(d: Data7004, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const tax = toCents(d.tentativeTotalTax);
  const pay = toCents(d.totalPayments);
  const balanceDue = Math.max(0, tax - pay);
  const paid = toCents(d.amountPaid);
  const rule = RULES[d.returnType as keyof typeof RULES];
  checkStated(errors, warnings, "F7004-010", "stated.balanceDue", "Balance due", d.stated?.balanceDue, balanceDue);

  const endYear = Number(d.taxPeriodEnd.slice(0, 4));
  if (endYear !== d.taxYear && endYear !== d.taxYear + 1) {
    errors.push(err("F7004-001", "taxPeriodEnd", "Tax period end must fall in the tax year or the following calendar year"));
  }
  if (rule.calendarOnly && !d.taxPeriodEnd.endsWith("-12-31")) {
    errors.push(err("F7004-002", "taxPeriodEnd", `${d.returnType} extensions are always for a calendar year (period ends December 31)`));
  }
  if (d.returnType === "1041" && !d.estateVariant) {
    errors.push(err("F7004-003", "estateVariant", "Form 1041 needs estateVariant (estateOrTrust gets 5.5 months, bankruptcyEstate gets 6)"));
  }
  if (d.returnType !== "1041" && d.estateVariant) {
    warnings.push(err("F7004-W03", "estateVariant", "estateVariant only applies to Form 1041"));
  }
  if (d.shortYear && !d.shortYearReason) errors.push(err("F7004-004", "shortYearReason", "A short tax year needs a reason"));
  if (!d.shortYear && d.shortYearReason) errors.push(err("F7004-005", "shortYearReason", "shortYearReason given but shortYear is false"));
  if (d.returnType === "1120-F") {
    warnings.push(err("F7004-W04", "returnType", "1120-F special due dates (boxes 2 and 4) are not modeled"));
  }
  if (paid > 0 && !d.payment) errors.push(err("F7004-006", "payment", "An amount is paid with the extension, so a payment method is required"));
  if (paid === 0 && d.payment) errors.push(err("F7004-007", "payment", "A payment method was given but the amount paid is zero"));
  if (d.payment?.method === "achDebit" && !d.payment.bank) errors.push(err("F7004-008", "payment.bank", "ACH debit needs bank routing/account"));
  if (d.payment?.method === "eftps" && d.payment.bank) warnings.push(err("F7004-W08", "payment.bank", "bank details only apply to ACH debit"));
  // Payment authorization (maintainer notes: ERO uses Practitioner PIN; non-ERO uses ACH Debit Agreement indicator). Illustrative.
  if (paid > 0 && d.payment?.method === "achDebit") {
    const h = d.header;
    const eroPin = h?.signatureOption === "PINNumber" && h.pinEnteredBy === "ERO";
    if (!eroPin && !h?.achDebitAgreement) {
      errors.push(err("F7004-009", "header", "ACH debit payment needs either an ERO Practitioner PIN signature option or the ACH debit agreement indicator"));
    }
  }
  if (paid === 0 && d.header?.signatureOption) warnings.push(err("F7004-W09", "header.signatureOption", "No signature is needed on an extension with no payment"));
  if (paid > balanceDue) warnings.push(err("F7004-W10", "amountPaid", `Amount paid (${fmt(paid)}) exceeds balance due (${fmt(balanceDue)})`));
  if (balanceDue > paid) warnings.push(err("F7004-W11", "amountPaid", `Sandbox check: balance due of ${fmt(balanceDue - paid)} is unpaid. Form 7004 extends the time to file, not the time to pay.`));
  const dues = dueDates7004(d);
  return {
    tentativeTotalTax: fromCents(tax),
    totalPayments: fromCents(pay),
    balanceDue: fromCents(balanceDue),
    amountPaid: fromCents(paid),
    originalDueDate: dues.original,
    extendedDueDate: dues.extended,
    extensionMonths: dues.extensionMonths,
  };
}

function xml7004(d: Data7004, c: Record<string, number | string>, timestamp: string): string {
  const a = (n: number) => n.toFixed(2);
  const body: XNode[] = [
    [
      "IRS7004",
      [
        ["ExtendedReturnTypeCd", d.returnType],
        ...(d.estateVariant ? ([["EstateVariantCd", d.estateVariant]] as XNode[]) : []),
        ["ShortTaxYearInd", d.shortYear ? "X" : "false"],
        ...(d.shortYearReason ? ([["ShortTaxYearReasonCd", d.shortYearReason]] as XNode[]) : []),
        ["TentativeTotalTaxAmt", a(Number(c.tentativeTotalTax))],
        ["TotalPaymentsAmt", a(Number(c.totalPayments))],
        ["BalanceDueAmt", a(Number(c.balanceDue))],
        ["AmountPaidAmt", a(Number(c.amountPaid))],
        ["ExtendedDueDt", String(c.extendedDueDate)],
        ...(d.payment ? ([["Payment", [["PaymentMethodCd", d.payment.method], ...(d.payment.bank ? ([["RoutingTransitNum", d.payment.bank.routing], ["BankAccountNum", d.payment.bank.account], ["BankAccountTypeCd", d.payment.bank.accountType]] as XNode[]) : [])]]] as XNode[]) : []),
      ],
    ],
  ];
  return wrapReturn(
    "7004",
    [
      ...headerNodes(d.header),
      ["TaxYr", d.taxYear],
      ["TaxPeriodEndDt", d.taxPeriodEnd],
      ["Filer", [["EIN", d.filer.ein], ["BusinessNameLine1Txt", d.filer.businessName], ["AddressLine1Txt", d.filer.address.line1], ["CityNm", d.filer.address.city], ["StateAbbreviationCd", d.filer.address.state], ["ZIPCd", d.filer.address.zip]]],
    ],
    body,
    timestamp,
  );
}

export const form7004: FormDef<Data7004> = {
  id: "7004",
  title: "Application for Automatic Extension of Time To File Certain Business Returns",
  period: "extension",
  family: "7004",
  description: "Sandbox model of a business extension request for 1041, 1042, 1065, 1066, 1120, 1120-F, 706-GS(T), 8804, 3520-A (1120-S is not available in the sandbox). Nothing is filed and no extension is obtained.",
  schema: schema7004,
  check: check7004,
  toXml: xml7004,
  identity: (d) => ({ ein: d.filer.ein, taxYear: d.taxYear, period: `${d.returnType}-${d.taxPeriodEnd}` }),
};
