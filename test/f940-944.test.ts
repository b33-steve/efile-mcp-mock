import { describe, expect, it } from "vitest";
import { validateReturn, buildReturnXml } from "../src/registry.js";
import { base940, base944, base941 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);

describe("Form 940", () => {
  it("computes FUTA at 0.6% of taxable wages", () => {
    const r = validateReturn("940", base940());
    expect(r.computed?.line7_taxableFutaWages).toBe(20000);
    expect(r.computed?.line8_futaBeforeAdj).toBe(120);
    expect(r.computed?.line14_balanceDue).toBe(0);
    expect(r.valid).toBe(true);
  });
  it("flags negative taxable wages and stated mismatch", () => {
    expect(codes(validateReturn("940", { ...base940(), exemptPayments: 60000 }).errors)).toContain("F940-001");
    expect(codes(validateReturn("940", { ...base940(), stated: { line8FutaBeforeAdj: 500 } }).errors)).toContain("F940-011");
  });
  it("quarterly liability must total line 12", () => {
    expect(codes(validateReturn("940", { ...base940(), quarterlyLiability: [30, 30, 30, 20] }).errors)).toContain("F940-020");
    expect(validateReturn("940", { ...base940(), quarterlyLiability: [30, 30, 30, 30] }).valid).toBe(true);
  });
});

describe("Form 944", () => {
  it("computes totals", () => {
    const r = validateReturn("944", base944());
    expect(r.computed?.totalAfterCredits).toBe(765);
    expect(r.valid).toBe(true);
  });
  it("monthly depositors need 12 matching months", () => {
    const r = validateReturn("944", { ...base944(), depositSchedule: "monthly" });
    expect(codes(r.errors)).toContain("F944-031");
  });
});

describe("XML", () => {
  it("941 XML is labeled illustrative and escapes values", () => {
    const { xml } = buildReturnXml("941", { ...base941(), filer: { ein: "00-0000000", businessName: "A & B <Mock>" } }, "2026-01-01T00:00:00.000Z");
    expect(xml).toContain("ILLUSTRATIVE, NOT SCHEMA-VALID");
    expect(xml).toContain("A &amp; B &lt;Mock&gt;");
    expect(xml).toContain("<TotalTaxAfterAdjAndCreditsAmt>25300.00</TotalTaxAfterAdjAndCreditsAmt>");
    expect(xml).toContain("<TaxPeriodEndDt>2025-03-31</TaxPeriodEndDt>");
  });
  it("940 and 944 build; schema-invalid input yields null xml", () => {
    expect(buildReturnXml("940", base940()).xml).toContain("<IRS940>");
    expect(buildReturnXml("944", base944()).xml).toContain("<IRS944>");
    expect(buildReturnXml("941", { nope: true }).xml).toBeNull();
  });
});
