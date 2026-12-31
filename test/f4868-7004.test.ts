import { describe, expect, it } from "vitest";
import { validateReturn, buildReturnXml, FORM_IDS, UNAVAILABLE_FORMS } from "../src/registry.js";
import { dueDates7004, schema7004 } from "../src/forms/f7004.js";
import { base4868, base7004, bank } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const hdrIn = (extra: object = {}) => ({ softwareId: "25000001", etin: "00001", testIndicator: "test" as const, ...extra });

describe("Form 4868", () => {
  it("accepts a no-payment extension and computes due dates", () => {
    const r = validateReturn("4868", base4868());
    expect(r.errors).toEqual([]);
    expect(r.computed?.line6_balanceDue).toBe(0);
    expect(r.computed?.originalDueDate).toBe("2026-04-15");
    expect(r.computed?.extendedDueDate).toBe("2026-10-15");
  });
  it("uses the June and December deadlines for line 9 in validation and XML", () => {
    const data = { ...base4868(), nonresidentNoWithholding: true };
    const { validation, xml } = buildReturnXml("4868", data);
    expect(validation.errors).toEqual([]);
    expect(validation.computed).toMatchObject({ originalDueDate: "2026-06-15", extendedDueDate: "2026-12-15" });
    expect(xml).toContain("<ExtendedDueDt>2026-12-15</ExtendedDueDt>");
  });
  it.each([
    [{ taxYear: 2029, nonresidentNoWithholding: true }, "2030-06-17", "2030-12-16"],
    [{ fiscalYearEnd: "2025-06-30", nonresidentNoWithholding: true }, "2025-12-15", "2026-06-15"],
    [{ fiscalYearEnd: "2025-06-30", nonresidentNoWithholding: false }, "2025-10-15", "2026-04-15"],
    [{ outOfCountry: true }, "2026-04-15", "2026-10-15"],
  ] as const)("computes deadlines for %j", (fields, originalDueDate, extendedDueDate) => {
    const result = validateReturn("4868", { ...base4868(), ...fields });
    expect(result.errors).toEqual([]);
    expect(result.computed).toMatchObject({ originalDueDate, extendedDueDate });
  });
  it("checks the line 9 payment warning against the original June deadline", () => {
    const warnings = (requestedPaymentDate: string) => codes(validateReturn("4868", {
      ...base4868(), nonresidentNoWithholding: true, estimatedTaxLiability: 6000, amountPaidWithExtension: 1000,
      payment: { method: "achDebit", bank: bank(), requestedPaymentDate }, header: hdrIn({ achDebitAgreement: true }),
    }).warnings);
    expect(warnings("2026-06-15")).not.toContain("F4868-W06");
    expect(warnings("2026-06-16")).toContain("F4868-W06");
  });
  it("weekend due dates roll to Monday", () => {
    // TY2026: Apr 15 2027 is a Thursday; Oct 15 2027 is a Friday. TY2027: Oct 15 2028 is a Sunday -> Monday Oct 16.
    expect(validateReturn("4868", { ...base4868(), taxYear: 2027 }).computed?.extendedDueDate).toBe("2028-10-16");
  });
  it("payment requires a method; ACH needs bank and a signature option or agreement", () => {
    const pay = { ...base4868(), estimatedTaxLiability: 6000, amountPaidWithExtension: 1000 };
    expect(codes(validateReturn("4868", pay).errors)).toContain("F4868-003");
    const ach = { ...pay, payment: { method: "achDebit" } };
    expect(codes(validateReturn("4868", ach).errors)).toEqual(expect.arrayContaining(["F4868-005", "F4868-006"]));
    const ok = validateReturn("4868", { ...pay, payment: { method: "achDebit", bank: bank() }, header: hdrIn({ achDebitAgreement: true }) });
    expect(ok.errors).toEqual([]);
    expect(codes(validateReturn("4868", { ...base4868(), payment: { method: "cardOrEftps" } }).errors)).toContain("F4868-004");
  });
  it("signature option without a payment draws a warning (signature only with payment)", () => {
    const r = validateReturn("4868", { ...base4868(), header: hdrIn({ signatureOption: "PINNumber", pinEnteredBy: "Taxpayer", taxpayerPin: "12345", signer: { name: "T", title: "Self", dateSigned: "2026-04-01" } }) });
    expect(codes(r.warnings)).toContain("F4868-W07");
  });
  it("test SSN shape, routing checksum, state code", () => {
    const bad = { ...base4868(), taxpayer: { ...base4868().taxpayer, ssn: "111-11-1111" } };
    expect(validateReturn("4868", bad).valid).toBe(false);
    expect(validateReturn("4868", { ...base4868(), estimatedTaxLiability: 6000, amountPaidWithExtension: 1000, payment: { method: "achDebit", bank: { ...bank(), routing: "123456789" } } }).valid).toBe(false);
    expect(validateReturn("4868", { ...base4868(), taxpayer: { ...base4868().taxpayer, address: { ...base4868().taxpayer.address, state: "zz" } } }).valid).toBe(false);
  });
  it("cross-checks stated balance due and builds XML", () => {
    expect(codes(validateReturn("4868", { ...base4868(), estimatedTaxLiability: 9000, stated: { balanceDue: 1 } }).errors)).toContain("F4868-010");
    expect(buildReturnXml("4868", base4868()).xml).toContain("<IRS4868>");
  });
  it("is exposed; 8868 and 940 are not", () => {
    expect(FORM_IDS).toEqual(expect.arrayContaining(["4868", "7004", "941-X", "941", "944"]));
    for (const f of UNAVAILABLE_FORMS) expect(FORM_IDS).not.toContain(f);
  });
});

describe("Form 7004", () => {
  it("accepts a no-payment extension", () => {
    const r = validateReturn("7004", base7004());
    expect(r.errors).toEqual([]);
    expect(r.computed?.originalDueDate).toBe("2027-04-15");
    expect(r.computed?.extendedDueDate).toBe("2027-10-15");
  });
  it("due dates match IRS chart data points (schemas/ty2026-7004-due-dates)", () => {
    const d = (returnType: string, taxPeriodEnd: string) => dueDates7004(schema7004.parse({ ...base7004(), returnType, taxPeriodEnd, estateVariant: returnType === "1041" ? "estateOrTrust" : undefined })).original;
    expect(d("1120", "2027-12-31")).toBe("2028-04-17");
    expect(d("1120", "2027-01-31")).toBe("2027-05-17");
    expect(d("1065", "2027-12-31")).toBe("2028-03-15");
    expect(d("1065", "2027-01-31")).toBe("2027-04-15");
    expect(d("1042", "2026-12-31")).toBe("2027-03-15");
  });
  it("1041 estate/trust gets 5.5 months, bankruptcy estate 6", () => {
    const d = (estateVariant: string) => dueDates7004(schema7004.parse({ ...base7004(), returnType: "1041", estateVariant })).extended;
    expect(d("estateOrTrust")).toBe("2027-09-30");
    expect(d("bankruptcyEstate")).toBe("2027-10-15");
    expect(codes(validateReturn("7004", { ...base7004(), returnType: "1041" }).errors)).toContain("F7004-003");
  });
  it("1120-S and unknown types are refused", () => {
    const s = validateReturn("7004", { ...base7004(), returnType: "1120-S" });
    expect(s.valid).toBe(false);
    expect(s.errors[0]?.message).toContain("not available in this sandbox");
    expect(validateReturn("7004", { ...base7004(), returnType: "8868" }).valid).toBe(false);
  });
  it("calendar-only forms, short-year reason, period sanity", () => {
    expect(codes(validateReturn("7004", { ...base7004(), returnType: "1042", taxPeriodEnd: "2026-06-30" }).errors)).toContain("F7004-002");
    expect(codes(validateReturn("7004", { ...base7004(), shortYear: true }).errors)).toContain("F7004-004");
    expect(codes(validateReturn("7004", { ...base7004(), shortYearReason: "other" }).errors)).toContain("F7004-005");
    expect(validateReturn("7004", { ...base7004(), shortYear: true, shortYearReason: "initialReturn" }).errors).toEqual([]);
    expect(codes(validateReturn("7004", { ...base7004(), taxPeriodEnd: "2030-12-31" }).errors)).toContain("F7004-001");
  });
  it("payment: ERO practitioner PIN or ACH agreement required", () => {
    const pay = { ...base7004(), tentativeTotalTax: 11000, amountPaid: 1000, payment: { method: "achDebit", bank: bank() } };
    expect(codes(validateReturn("7004", pay).errors)).toContain("F7004-009");
    expect(validateReturn("7004", { ...pay, header: hdrIn({ softwareId: "26000001", achDebitAgreement: true }) }).errors).toEqual([]);
    const ero = hdrIn({ softwareId: "26000001", signatureOption: "PINNumber", pinEnteredBy: "ERO", practitionerPin: "12345", ero: { efin: "000000", firmName: "Mock" }, signer: { name: "T", title: "Owner", dateSigned: "2027-03-01" } });
    expect(validateReturn("7004", { ...pay, header: ero }).errors).toEqual([]);
    expect(codes(validateReturn("7004", { ...base7004(), amountPaid: 5 }).errors)).toContain("F7004-006");
  });
  it("cross-checks balance and builds XML", () => {
    expect(codes(validateReturn("7004", { ...base7004(), tentativeTotalTax: 9000, totalPayments: 0, stated: { balanceDue: 5 } }).errors)).toContain("F7004-010");
    const xml = buildReturnXml("7004", base7004()).xml!;
    expect(xml).toContain("<ExtendedReturnTypeCd>1120</ExtendedReturnTypeCd>");
    expect(xml).toContain("<ExtendedDueDt>2027-10-15</ExtendedDueDt>");
  });
});
