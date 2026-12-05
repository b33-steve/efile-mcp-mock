/**
 * Form 941 (Employer's Quarterly Federal Tax Return) -- MOCK model.
 *
 * Fields are modeled from the public Form 941 and its instructions (line numbers
 * in comments are approximate; verify against the current form revision).
 * The XML produced is ILLUSTRATIVE, NOT SCHEMA-VALID against IRS MeF schemas.
 */
import { z } from "zod";
import { einSchema, money, nonNegMoney, toCents, fromCents, fmt } from "../money.js";
import { err, type FormDef, type Issue } from "../types.js";
import { wrapReturn, type XNode } from "../xml.js";
import { headerNodes } from "../header.js";
import { filerSchema, ssMedicareInputs, ssMedicare, checkStated, adjMoney, headerField, dailyLiability, checkDaily, sumCents, form8974Schema, check8974, refundSchema, checkRefund } from "./shared.js";

/** Schedule B (Form 941): daily tax liability for each month of the quarter. Index 0 = day 1. */
export const scheduleBSchema = z.object({ month1: dailyLiability, month2: dailyLiability, month3: dailyLiability }).strict();

/**
 * Schedule R (Form 941): allocation schedule for aggregate filers (CPEO / section 3504 agent).
 * Column set is modeled from the public form; verify against the current revision.
 */
export const scheduleRClient = z
  .object({
    ein: einSchema,
    wages: nonNegMoney.default(0),
    ssWages: nonNegMoney.default(0),
    ssTips: nonNegMoney.default(0),
    medicareWages: nonNegMoney.default(0),
    addlMedicareWages: nonNegMoney.default(0),
  })
  .strict();
export const scheduleRSchema = z
  .object({ filerType: z.enum(["CPEO", "section3504Agent", "other"]), clients: z.array(scheduleRClient).min(1).max(250) })
  .strict();

const statedSchema = z
  .object({
    line5aSsTax: money,
    line5bSsTipsTax: money,
    line5cMedicareTax: money,
    line5dAddlMedicareTax: money,
    line5eTotalSsMedicare: money,
    line6TotalBeforeAdj: money,
    line10TotalAfterAdj: money,
    line12TotalAfterCredits: money,
    line14BalanceDue: money,
    line15Overpayment: money,
  })
  .partial()
  .strict();

export const schema941 = z
  .object({
    filer: filerSchema,
    taxYear: z.number().int().min(2023).max(2100),
    quarter: z.number().int().min(1).max(4),
    /** Line 1 */
    numberOfEmployees: z.number().int().min(0).max(1_000_000),
    /** Line 2 */
    wages: nonNegMoney,
    /** Line 3 */
    fitWithheld: nonNegMoney,
    /** Line 4 checkbox: no wages subject to SS or Medicare tax */
    noWagesSubjectToSsMedicare: z.boolean().default(false),
    /** Lines 5a-5d wage bases, 5f 3121(q) notice amount */
    ...ssMedicareInputs,
    /** Line 7 */ fractionsOfCentsAdj: adjMoney.default(0),
    /** Line 8 */ sickPayAdj: adjMoney.default(0),
    /** Line 9 */ tipsGtlAdj: adjMoney.default(0),
    /** Line 11 */ researchCredit: nonNegMoney.default(0),
    /** Line 13 total deposits incl. overpayment applied */
    totalDeposits: nonNegMoney,
    /** Part 2 / line 16 */
    depositSchedule: z.enum(["lessThan2500", "monthly", "semiweekly"]),
    monthlyLiability: z.object({ month1: nonNegMoney, month2: nonNegMoney, month3: nonNegMoney }).optional(),
    /** Schedule B grand total (semiweekly depositors) */
    scheduleBTotal: nonNegMoney.optional(),
    /** Schedule B detail (daily liability). Optional alternative to scheduleBTotal. */
    scheduleB: scheduleBSchema.optional(),
    scheduleR: scheduleRSchema.optional(),
    /** Form 8974; required whenever researchCredit (line 11) is claimed. */
    form8974: form8974Schema.optional(),
    refund: refundSchema.optional(),
    header: headerField,
    stated: statedSchema.optional(),
  })
  .strict();

export type Data941 = z.infer<typeof schema941>;

export function compute941(d: Data941) {
  const s = ssMedicare(d);
  const line6 = toCents(d.fitWithheld) + s.total + s.q3121;
  const line10 = line6 + toCents(d.fractionsOfCentsAdj) + toCents(d.sickPayAdj) + toCents(d.tipsGtlAdj);
  const line12 = line10 - toCents(d.researchCredit);
  const dep = toCents(d.totalDeposits);
  return {
    ...s,
    line6,
    line10,
    line12,
    deposits: dep,
    balanceDue: Math.max(0, line12 - dep),
    overpayment: Math.max(0, dep - line12),
  };
}

function check941(d: Data941, errors: Issue[], warnings: Issue[]): Record<string, number | string> {
  const c = compute941(d);
  const st = d.stated;
  if (d.noWagesSubjectToSsMedicare && (d.ssWages > 0 || d.ssTips > 0 || d.medicareWages > 0)) {
    errors.push(err("F941-004", "noWagesSubjectToSsMedicare", "Line 4 is checked but social security/Medicare wages are reported"));
  }
  if (d.numberOfEmployees === 0 && d.wages > 0) {
    errors.push(err("F941-001", "numberOfEmployees", "Wages reported (line 2) but number of employees (line 1) is zero"));
  }
  if (d.fitWithheld > d.wages) {
    errors.push(err("F941-003", "fitWithheld", "Federal income tax withheld exceeds total wages"));
  }
  if (d.ssWages + d.ssTips > 0 && d.ssWages + d.ssTips < d.medicareWages * 0.5 && d.medicareWages > 0) {
    warnings.push(err("F941-W01", "ssWages", "Social security wages are far below Medicare wages; the social security wage base limit applies to social security wages and not to Medicare wages"));
  }
  if (d.ssWages > d.wages + 0.001 && d.wages > 0) {
    warnings.push(err("F941-W02", "ssWages", "Taxable social security wages exceed total wages (line 2)"));
  }

  checkStated(errors, warnings, "F941-010", "stated.line5aSsTax", "Line 5a column 2", st?.line5aSsTax, c.ssTax);
  checkStated(errors, warnings, "F941-011", "stated.line5bSsTipsTax", "Line 5b column 2", st?.line5bSsTipsTax, c.ssTipsTax);
  checkStated(errors, warnings, "F941-012", "stated.line5cMedicareTax", "Line 5c column 2", st?.line5cMedicareTax, c.medicareTax);
  checkStated(errors, warnings, "F941-013", "stated.line5dAddlMedicareTax", "Line 5d column 2", st?.line5dAddlMedicareTax, c.addlTax);
  checkStated(errors, warnings, "F941-014", "stated.line5eTotalSsMedicare", "Line 5e", st?.line5eTotalSsMedicare, c.total);
  checkStated(errors, warnings, "F941-015", "stated.line6TotalBeforeAdj", "Line 6", st?.line6TotalBeforeAdj, c.line6);
  checkStated(errors, warnings, "F941-016", "stated.line10TotalAfterAdj", "Line 10", st?.line10TotalAfterAdj, c.line10);
  checkStated(errors, warnings, "F941-017", "stated.line12TotalAfterCredits", "Line 12", st?.line12TotalAfterCredits, c.line12);
  checkStated(errors, warnings, "F941-018", "stated.line14BalanceDue", "Line 14", st?.line14BalanceDue, c.balanceDue);
  checkStated(errors, warnings, "F941-019", "stated.line15Overpayment", "Line 15", st?.line15Overpayment, c.overpayment);

  if (toCents(d.researchCredit) > c.line10) {
    errors.push(err("F941-020", "researchCredit", "Line 11 credit cannot exceed line 10 total taxes after adjustments"));
  }

  // Deposits vs liability (line 12 vs line 13)
  if (c.balanceDue >= 250_000) {
    warnings.push(err("F941-W10", "totalDeposits", `Deposits (${fmt(c.deposits)}) are below liability (${fmt(c.line12)}); line 14 shows a balance due of ${fmt(c.balanceDue)} and line 12 is $2,500 or more. The Instructions for Form 941 (Line 14, Balance Due) state that a balance due generally arises only when line 12 for the current or prior quarter is less than $2,500, and refer to section 11 of Pub. 15 for the deposit rules`));
  } else if (c.balanceDue > 0) {
    warnings.push(err("F941-W11", "totalDeposits", `Balance due of ${fmt(c.balanceDue)} (line 14) must be paid with the return`));
  }
  if (c.overpayment > 0) {
    warnings.push(err("F941-W12", "totalDeposits", `Deposits exceed liability by ${fmt(c.overpayment)} (line 15 overpayment)`));
  }

  // Deposit schedule vs liability
  // The input carries no prior-quarter figure, and the Instructions for Form 941 (line 16) allow the box on either condition, so a
  // current line 12 of $2,500 or more is not refused. A neutral advisory states both conditions.
  if (d.depositSchedule === "lessThan2500" && c.line12 >= 250_000) {
    warnings.push(err("F941-W31", "depositSchedule", `Line 12 is ${fmt(c.line12)}, which is $2,500 or more, and the 'less than $2,500' deposit schedule is selected. The Instructions for Form 941 (line 16) allow that box when line 12 is less than $2,500 on this return or on the prior quarter's return, and there was no $100,000 next-day deposit obligation in the current quarter. This return carries no prior-quarter figure, so only the current quarter is compared`));
  }
  if (d.depositSchedule === "monthly") {
    if (!d.monthlyLiability) {
      errors.push(err("F941-031", "monthlyLiability", "Monthly schedule depositors must report liability for each month"));
    } else {
      const m = d.monthlyLiability;
      const total = toCents(m.month1) + toCents(m.month2) + toCents(m.month3);
      if (total !== c.line12) {
        errors.push(err("F941-032", "monthlyLiability", `Monthly liability total (${fmt(total)}) must equal line 12 (${fmt(c.line12)})`));
      }
    }
  }
  const qMonths = [1, 2, 3].map((i) => (d.quarter - 1) * 3 + i);
  if (d.scheduleB) {
    const sb = d.scheduleB;
    const bTotal = checkDaily(errors, "F941-036", "scheduleB", [
      { year: d.taxYear, month: qMonths[0]!, amounts: sb.month1 },
      { year: d.taxYear, month: qMonths[1]!, amounts: sb.month2 },
      { year: d.taxYear, month: qMonths[2]!, amounts: sb.month3 },
    ]);
    if (bTotal !== c.line12) errors.push(err("F941-037", "scheduleB", `Schedule B daily total (${fmt(bTotal)}) must equal line 12 (${fmt(c.line12)})`));
    if (d.scheduleBTotal !== undefined && toCents(d.scheduleBTotal) !== bTotal) {
      errors.push(err("F941-038", "scheduleBTotal", `scheduleBTotal (${fmt(toCents(d.scheduleBTotal))}) disagrees with the Schedule B daily detail (${fmt(bTotal)})`));
    }
    if (d.monthlyLiability) {
      const ms = [sumCents(sb.month1), sumCents(sb.month2), sumCents(sb.month3)];
      const ml = [d.monthlyLiability.month1, d.monthlyLiability.month2, d.monthlyLiability.month3].map(toCents);
      if (ms.some((v, i) => v !== ml[i])) errors.push(err("F941-039", "scheduleB", "Schedule B monthly sums disagree with monthlyLiability"));
    }
    if (d.depositSchedule === "lessThan2500") errors.push(err("F941-035", "scheduleB", "Schedule B is not used with the 'less than $2,500' schedule"));
    if (d.depositSchedule === "monthly") warnings.push(err("F941-W30", "scheduleB", "Schedule B is normally filed by semiweekly depositors (or when the $100,000 next-day rule applies)"));
  }
  if (d.depositSchedule === "semiweekly") {
    if (d.scheduleBTotal === undefined && !d.scheduleB) {
      errors.push(err("F941-033", "scheduleBTotal", "Semiweekly schedule depositors must provide the Schedule B total (or daily detail in scheduleB)"));
    } else if (d.scheduleBTotal !== undefined && toCents(d.scheduleBTotal) !== c.line12) {
      errors.push(err("F941-034", "scheduleBTotal", `Schedule B total (${fmt(toCents(d.scheduleBTotal))}) must equal line 12 (${fmt(c.line12)})`));
    }
  }
  check8974(errors, warnings, "F941", d.researchCredit, d.form8974, d);
  checkRefund(errors, warnings, "F941", c.overpayment, d.refund);
  if (d.scheduleR) {
    const cl = d.scheduleR.clients;
    type K = "wages" | "ssWages" | "ssTips" | "medicareWages" | "addlMedicareWages";
    const sumOf = (k: K) => cl.reduce((t, x) => t + toCents(x[k]), 0);
    const ties: [K, number, string][] = [
      ["wages", d.wages, "line 2"],
      ["ssWages", d.ssWages, "line 5a column 1"],
      ["ssTips", d.ssTips, "line 5b column 1"],
      ["medicareWages", d.medicareWages, "line 5c column 1"],
      ["addlMedicareWages", d.addlMedicareWages, "line 5d column 1"],
    ];
    for (const [k, v, label] of ties) {
      if (sumOf(k) !== toCents(v)) errors.push(err("F941-050", `scheduleR.clients.${k}`, `Schedule R client ${k} total (${fmt(sumOf(k))}) must equal ${label} (${fmt(toCents(v))})`));
    }
    const seen = new Set<string>();
    cl.forEach((x, i) => {
      if (seen.has(x.ein)) errors.push(err("F941-051", `scheduleR.clients.${i}.ein`, `Client EIN ${x.ein} appears more than once`));
      seen.add(x.ein);
      if (x.ein === d.filer.ein) errors.push(err("F941-052", `scheduleR.clients.${i}.ein`, "A client EIN cannot equal the filer EIN"));
      if (!x.ein.startsWith("00-")) warnings.push(err("F941-W53", `scheduleR.clients.${i}.ein`, "Client EIN does not begin 00; use fake test EINs in this sandbox"));
    });
  }
  if (c.line12 >= 10_000_000) {
    warnings.push(err("F941-W20", "line12", "Liability of $100,000 or more triggers the next-day deposit rule"));
  }
  return {
    line5a_ssTax: fromCents(c.ssTax),
    line5b_ssTipsTax: fromCents(c.ssTipsTax),
    line5c_medicareTax: fromCents(c.medicareTax),
    line5d_addlMedicareTax: fromCents(c.addlTax),
    line5e_total: fromCents(c.total),
    line6_totalBeforeAdj: fromCents(c.line6),
    line10_totalAfterAdj: fromCents(c.line10),
    line12_totalAfterCredits: fromCents(c.line12),
    line13_deposits: fromCents(c.deposits),
    line14_balanceDue: fromCents(c.balanceDue),
    line15_overpayment: fromCents(c.overpayment),
  };
}

const a = (n: number) => n.toFixed(2);

function xml941(d: Data941, c: Record<string, number | string>, timestamp: string): string {
  const num = (k: string) => Number(c[k]);
  const lastDay = ["03-31", "06-30", "09-30", "12-31"][d.quarter - 1];
  const body: XNode[] = [
    [
      "IRS941",
      [
        ["EmployeeCnt", d.numberOfEmployees],
        ["WagesTipsOtherCompAmt", a(d.wages)],
        ["FederalIncomeTaxWithheldAmt", a(d.fitWithheld)],
        ["NoWagesSubjectToSSMedicareInd", d.noWagesSubjectToSsMedicare ? "X" : "false"],
        ["TaxableSocialSecurityWagesAmt", a(d.ssWages)],
        ["TaxableSocialSecurityTaxAmt", a(num("line5a_ssTax"))],
        ["TaxableSocialSecurityTipsAmt", a(d.ssTips)],
        ["TaxableSocialSecurityTipsTaxAmt", a(num("line5b_ssTipsTax"))],
        ["TaxableMedicareWagesTipsAmt", a(d.medicareWages)],
        ["TaxableMedicareTaxAmt", a(num("line5c_medicareTax"))],
        ["AddlMedicareWagesTipsAmt", a(d.addlMedicareWages)],
        ["AddlMedicareTaxAmt", a(num("line5d_addlMedicareTax"))],
        ["TotalSSMedicareTaxAmt", a(num("line5e_total"))],
        ["Section3121qNoticeAmt", a(d.section3121qAmount)],
        ["TotalTaxBeforeAdjustmentsAmt", a(num("line6_totalBeforeAdj"))],
        ["FractionsOfCentsAdjAmt", a(d.fractionsOfCentsAdj)],
        ["SickPayAdjAmt", a(d.sickPayAdj)],
        ["TipsGroupTermLifeAdjAmt", a(d.tipsGtlAdj)],
        ["TotalTaxAfterAdjustmentsAmt", a(num("line10_totalAfterAdj"))],
        ["ResearchPayrollTaxCreditAmt", a(d.researchCredit)],
        ["TotalTaxAfterAdjAndCreditsAmt", a(num("line12_totalAfterCredits"))],
        ["TotalDepositsAmt", a(num("line13_deposits"))],
        ["BalanceDueAmt", a(num("line14_balanceDue"))],
        ["OverpaymentAmt", a(num("line15_overpayment"))],
        ["DepositScheduleCd", d.depositSchedule],
        ...(d.form8974 ? ([["Form8974", [["ResearchCreditAmt", a(d.form8974.creditAmount)], ["ElectedOnForm6765Ind", "X"]]]] as XNode[]) : []),
        ...(d.monthlyLiability
          ? ([
              [
                "MonthlyTaxLiability",
                [
                  ["Month1Amt", a(d.monthlyLiability.month1)],
                  ["Month2Amt", a(d.monthlyLiability.month2)],
                  ["Month3Amt", a(d.monthlyLiability.month3)],
                ],
              ],
            ] as XNode[])
          : []),
      ],
    ],
    ...(d.scheduleB
      ? ([["IRS941ScheduleB", ([["month1", d.scheduleB.month1], ["month2", d.scheduleB.month2], ["month3", d.scheduleB.month3]] as [string, number[]][]).map(([m, xs]): XNode => [`${m}Daily`, xs.map((v, i): XNode => [`Day${i + 1}Amt`, a(v)])])]] as XNode[])
      : []),
    ...(d.scheduleR
      ? ([["IRS941ScheduleR", [["FilerTypeCd", d.scheduleR.filerType], ...d.scheduleR.clients.map((x): XNode => ["Client", [["EIN", x.ein], ["WagesAmt", a(x.wages)], ["SSWagesAmt", a(x.ssWages)], ["SSTipsAmt", a(x.ssTips)], ["MedicareWagesAmt", a(x.medicareWages)], ["AddlMedicareWagesAmt", a(x.addlMedicareWages)]]])]]] as XNode[])
      : []),
  ];
  return wrapReturn(
    "941",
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

export const form941: FormDef<Data941> = {
  id: "941",
  title: "Employer's Quarterly Federal Tax Return",
  period: "quarterly",
  family: "94x-quarterly",
  description: "Quarterly federal payroll tax return (income tax withheld, social security and Medicare).",
  schema: schema941,
  check: check941,
  toXml: xml941,
  identity: (d) => ({ ein: d.filer.ein, taxYear: d.taxYear, period: `Q${d.quarter}` }),
};
