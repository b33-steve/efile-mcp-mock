/**
 * Form 944 (Employer's ANNUAL Federal Tax Return) -- MOCK model.
 * Modeled from the public form/instructions. Line numbers (approximate; verify against the
 * current revision): 1 wages, 2 FIT withheld, 3 no-wages box, 4a-4d SS/Medicare wage bases,
 * 4e total SS+Medicare, 5 total before adjustments, 6 current-year adjustments, 7 total after
 * adjustments, 8 research payroll credit (Form 8974), 9 total after credits, 10 deposits,
 * 11 balance due, 12 overpayment; Part 2 deposit schedule (monthly liabilities, or a Form
 * 945-A-style daily schedule for semiweekly depositors); final-return, third-party designee
 * and signature blocks. XML is ILLUSTRATIVE, NOT SCHEMA-VALID.
 */
import { z } from "zod";
import { nonNegMoney, toCents, fromCents, fmt, isoDate } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { headerNodes } from "../header.js";
import { filerSchema, ssMedicareInputs, ssMedicare, checkStated, adjMoney, headerField, dailyLiability, checkDaily, form8974Schema, check8974, refundSchema, checkRefund, thirdPartyDesigneeSchema } from "./shared.js";

export const schema944 = z
  .object({
    filer: filerSchema,
    taxYear: z.number().int().min(2023).max(2100),
    numberOfEmployees: z.number().int().min(0).max(1_000_000).optional(),
    wages: nonNegMoney,
    fitWithheld: nonNegMoney,
    noWagesSubjectToSsMedicare: z.boolean().default(false),
    ...ssMedicareInputs,
    fractionsOfCentsAdj: adjMoney.default(0),
    sickPayAdj: adjMoney.default(0),
    tipsGtlAdj: adjMoney.default(0),
    researchCredit: nonNegMoney.default(0),
    totalDeposits: nonNegMoney,
    depositSchedule: z.enum(["lessThan2500", "monthly", "semiweekly"]),
    /** 12 monthly liabilities (monthly schedule) */
    monthlyLiability: z.array(nonNegMoney).length(12).optional(),
    /** Form 945-A-style daily liability for semiweekly depositors: 12 months of daily amounts (index 0 = day 1). */
    liabilitySchedule945A: z.array(dailyLiability).length(12).optional(),
    /** Part 3: business closed / stopped paying wages. */
    finalReturn: z.object({ closedDate: isoDate, finalWagesDate: isoDate.optional() }).strict().optional(),
    thirdPartyDesignee: thirdPartyDesigneeSchema.optional(),
    form8974: form8974Schema.optional(),
    refund: refundSchema.optional(),
    /** Form 944 is only for employers the IRS notified in writing. false makes the return invalid. */
    irsNotifiedToFile944: z.boolean().optional(),
    header: headerField,
    stated: z
      .object({ totalBeforeAdj: z.number(), totalAfterAdj: z.number(), totalAfterCredits: z.number(), balanceDue: z.number(), overpayment: z.number() })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

export type Data944 = z.infer<typeof schema944>;

export function compute944(d: Data944) {
  const s = ssMedicare(d);
  const before = toCents(d.fitWithheld) + s.total + s.q3121;
  const after = before + toCents(d.fractionsOfCentsAdj) + toCents(d.sickPayAdj) + toCents(d.tipsGtlAdj);
  const afterCredits = after - toCents(d.researchCredit);
  const dep = toCents(d.totalDeposits);
  return { ...s, before, after, afterCredits, dep, balanceDue: Math.max(0, afterCredits - dep), overpayment: Math.max(0, dep - afterCredits) };
}

function check944(d: Data944, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const c = compute944(d);
  const st = d.stated;
  if (d.noWagesSubjectToSsMedicare && (d.ssWages > 0 || d.ssTips > 0 || d.medicareWages > 0)) {
    errors.push(err("F944-004", "noWagesSubjectToSsMedicare", "No-wages box is checked but social security/Medicare wages are reported"));
  }
  if (d.fitWithheld > d.wages) errors.push(err("F944-003", "fitWithheld", "Federal income tax withheld exceeds total wages"));
  checkStated(errors, warnings, "F944-010", "stated.totalBeforeAdj", "Total tax before adjustments", st?.totalBeforeAdj, c.before);
  checkStated(errors, warnings, "F944-011", "stated.totalAfterAdj", "Total tax after adjustments", st?.totalAfterAdj, c.after);
  checkStated(errors, warnings, "F944-012", "stated.totalAfterCredits", "Total tax after credits", st?.totalAfterCredits, c.afterCredits);
  checkStated(errors, warnings, "F944-013", "stated.balanceDue", "Balance due", st?.balanceDue, c.balanceDue);
  checkStated(errors, warnings, "F944-014", "stated.overpayment", "Overpayment", st?.overpayment, c.overpayment);
  if (toCents(d.researchCredit) > c.after) errors.push(err("F944-020", "researchCredit", "Credit cannot exceed total tax after adjustments"));
  if (d.depositSchedule === "lessThan2500" && c.afterCredits >= 250_000) {
    errors.push(err("F944-030", "depositSchedule", "Total tax is $2,500 or more, so the 'less than $2,500' schedule is not allowed"));
  }
  if (d.depositSchedule === "monthly") {
    if (!d.monthlyLiability) errors.push(err("F944-031", "monthlyLiability", "Monthly depositors must report 12 monthly liabilities"));
    else {
      const total = d.monthlyLiability.reduce((s, v) => s + toCents(v), 0);
      if (total !== c.afterCredits) errors.push(err("F944-032", "monthlyLiability", `Monthly liability total (${fmt(total)}) must equal total tax (${fmt(c.afterCredits)})`));
    }
  }
  if (c.afterCredits > 100_000) {
    warnings.push(err("F944-W01", "totalAfterCredits", "Total tax after credits is more than $1,000. Form 944 is generally for employers whose annual liability is $1,000 or less and who were notified by the IRS to file it (Instructions for Form 944, \"Requesting To File Form 944 Instead of Forms 941\"). This advisory does not block submission"));
  }
  if (d.irsNotifiedToFile944 === false) {
    errors.push(err("F944-051", "irsNotifiedToFile944", "irsNotifiedToFile944 is false. Form 944 may only be filed by employers the IRS notified to file it (Instructions for Form 944; Instructions for Form 941, \"Requesting To File Forms 941 Instead of Form 944\")"));
  }
  if (d.depositSchedule === "semiweekly") {
    if (!d.liabilitySchedule945A) errors.push(err("F944-033", "liabilitySchedule945A", "Semiweekly depositors must provide the daily liability schedule (Form 945-A style)"));
    else {
      const total = checkDaily(errors, "F944-034", "liabilitySchedule945A", d.liabilitySchedule945A.map((amounts, i) => ({ year: d.taxYear, month: i + 1, amounts })));
      if (total !== c.afterCredits) errors.push(err("F944-035", "liabilitySchedule945A", `Daily liability total (${fmt(total)}) must equal total tax (${fmt(c.afterCredits)})`));
    }
  }
  if (d.finalReturn && d.finalReturn.closedDate.slice(0, 4) !== String(d.taxYear)) {
    errors.push(err("F944-050", "finalReturn.closedDate", "Final return closing date must fall in the tax year"));
  }
  check8974(errors, warnings, "F944", d.researchCredit, d.form8974, d);
  checkRefund(errors, warnings, "F944", c.overpayment, d.refund);
  if (c.balanceDue > 0) warnings.push(err("F944-W10", "totalDeposits", `Balance due of ${fmt(c.balanceDue)}`));
  if (c.overpayment > 0) warnings.push(err("F944-W12", "totalDeposits", `Overpayment of ${fmt(c.overpayment)}`));
  return {
    ssTax: fromCents(c.ssTax),
    ssTipsTax: fromCents(c.ssTipsTax),
    medicareTax: fromCents(c.medicareTax),
    addlMedicareTax: fromCents(c.addlTax),
    totalSsMedicare: fromCents(c.total),
    totalBeforeAdj: fromCents(c.before),
    totalAfterAdj: fromCents(c.after),
    totalAfterCredits: fromCents(c.afterCredits),
    deposits: fromCents(c.dep),
    balanceDue: fromCents(c.balanceDue),
    overpayment: fromCents(c.overpayment),
    line5_totalBeforeAdj: fromCents(c.before),
    line7_totalAfterAdj: fromCents(c.after),
    line9_totalAfterCredits: fromCents(c.afterCredits),
    line10_deposits: fromCents(c.dep),
    line11_balanceDue: fromCents(c.balanceDue),
    line12_overpayment: fromCents(c.overpayment),
  };
}

function xml944(d: Data944, c: Record<string, number | string>, timestamp: string): string {
  const a = (k: string) => Number(c[k]).toFixed(2);
  const body: XNode[] = [
    [
      "IRS944",
      [
        ...(d.numberOfEmployees !== undefined ? ([["EmployeeCnt", d.numberOfEmployees]] as XNode[]) : []),
        ["WagesTipsOtherCompAmt", d.wages.toFixed(2)],
        ["FederalIncomeTaxWithheldAmt", d.fitWithheld.toFixed(2)],
        ["NoWagesSubjectToSSMedicareInd", d.noWagesSubjectToSsMedicare ? "X" : "false"],
        ["TaxableSocialSecurityWagesAmt", d.ssWages.toFixed(2)],
        ["TaxableSocialSecurityTaxAmt", a("ssTax")],
        ["TaxableSocialSecurityTipsAmt", d.ssTips.toFixed(2)],
        ["TaxableSocialSecurityTipsTaxAmt", a("ssTipsTax")],
        ["TaxableMedicareWagesTipsAmt", d.medicareWages.toFixed(2)],
        ["TaxableMedicareTaxAmt", a("medicareTax")],
        ["AddlMedicareWagesTipsAmt", d.addlMedicareWages.toFixed(2)],
        ["AddlMedicareTaxAmt", a("addlMedicareTax")],
        ["TotalSSMedicareTaxAmt", a("totalSsMedicare")],
        ["TotalTaxBeforeAdjustmentsAmt", a("totalBeforeAdj")],
        ["TotalTaxAfterAdjustmentsAmt", a("totalAfterAdj")],
        ["ResearchPayrollTaxCreditAmt", d.researchCredit.toFixed(2)],
        ["TotalTaxAfterAdjAndCreditsAmt", a("totalAfterCredits")],
        ["TotalDepositsAmt", a("deposits")],
        ["BalanceDueAmt", a("balanceDue")],
        ["OverpaymentAmt", a("overpayment")],
        ["DepositScheduleCd", d.depositSchedule],
        ...(d.monthlyLiability
          ? ([["MonthlyTaxLiability", d.monthlyLiability.map((v, i): XNode => [`Month${i + 1}Amt`, v.toFixed(2)])]] as XNode[])
          : []),
        ...(d.liabilitySchedule945A
          ? ([["LiabilitySchedule945A", d.liabilitySchedule945A.map((m, i): XNode => [`Month${i + 1}Daily`, m.map((v, j): XNode => [`Day${j + 1}Amt`, v.toFixed(2)])])]] as XNode[])
          : []),
        ...(d.form8974 ? ([["Form8974", [["ResearchCreditAmt", d.form8974.creditAmount.toFixed(2)], ["ElectedOnForm6765Ind", "X"]]]] as XNode[]) : []),
        ...(d.finalReturn ? ([["FinalReturn", [["BusinessClosedDt", d.finalReturn.closedDate], ...(d.finalReturn.finalWagesDate ? ([["FinalWagesPaidDt", d.finalReturn.finalWagesDate]] as XNode[]) : [])]]] as XNode[]) : []),
        ...(d.thirdPartyDesignee ? ([["ThirdPartyDesignee", [["NameTxt", d.thirdPartyDesignee.name], ["PhoneNum", d.thirdPartyDesignee.phone], ["PIN", d.thirdPartyDesignee.pin]]]] as XNode[]) : []),
        ...(d.refund ? ([["RefundChoiceCd", d.refund.choice]] as XNode[]) : []),
      ],
    ],
  ];
  return wrapReturn(
    "944",
    [...headerNodes(d.header), ["TaxYr", d.taxYear], ["TaxPeriodEndDt", `${d.taxYear}-12-31`], ["Filer", [["EIN", d.filer.ein], ["BusinessNameLine1Txt", d.filer.businessName]]]],
    body,
    timestamp,
  );
}

export const form944: FormDef<Data944> = {
  id: "944",
  title: "Employer's ANNUAL Federal Tax Return",
  period: "annual",
  family: "94x-annual",
  description: "Annual payroll tax return for the smallest employers (IRS-notified).",
  schema: schema944,
  check: check944,
  toXml: xml944,
  identity: (d) => ({ ein: d.filer.ein, taxYear: d.taxYear, period: "annual" }),
};
