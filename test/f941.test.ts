import { describe, expect, it } from "vitest";
import { validateReturn } from "../src/registry.js";
import { compute941, schema941 } from "../src/forms/f941.js";
import { buildReturnXml } from "../src/registry.js";
import { base941, base944, base940 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);

describe("Form 941 math", () => {
  it("computes line totals", () => {
    const c = compute941(schema941.parse(base941()));
    expect(c.ssTax).toBe(1_240_000);
    expect(c.medicareTax).toBe(290_000);
    expect(c.total).toBe(1_530_000);
    expect(c.line6).toBe(2_530_000);
    expect(c.line12).toBe(2_530_000);
    expect(c.balanceDue).toBe(0);
    expect(c.overpayment).toBe(0);
  });

  it("accepts a consistent return", () => {
    const r = validateReturn("941", {
      ...base941(),
      stated: { line5eTotalSsMedicare: 15300, line6TotalBeforeAdj: 25300, line12TotalAfterCredits: 25300, line14BalanceDue: 0 },
    });
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.computed?.line12_totalAfterCredits).toBe(25300);
  });

  it("flags stated total mismatch (>$1) as error and <= $1 as warning", () => {
    const bad = validateReturn("941", { ...base941(), stated: { line6TotalBeforeAdj: 25000 } });
    expect(codes(bad.errors)).toContain("F941-015");
    const rnd = validateReturn("941", { ...base941(), stated: { line6TotalBeforeAdj: 25300.5 } });
    expect(rnd.valid).toBe(true);
    expect(codes(rnd.warnings)).toContain("F941-015-RND");
  });

  it("applies adjustments and credits", () => {
    const c = compute941(schema941.parse({ ...base941(), fractionsOfCentsAdj: -0.02, sickPayAdj: 100, researchCredit: 300 }));
    expect(c.line10).toBe(2_530_000 - 2 + 10_000);
    expect(c.line12).toBe(c.line10 - 30_000);
  });

  it("rejects a credit larger than total tax", () => {
    const r = validateReturn("941", { ...base941(), researchCredit: 99999 });
    expect(codes(r.errors)).toContain("F941-020");
  });

  it("deposits below liability -> balance due warning, FTD warning at >= $2,500", () => {
    const r = validateReturn("941", { ...base941(), totalDeposits: 20000 });
    expect(r.computed?.line14_balanceDue).toBe(5300);
    expect(codes(r.warnings)).toContain("F941-W10");
  });

  it("small balance due is a pay-with-return warning", () => {
    const r = validateReturn("941", { ...base941(), totalDeposits: 25000 });
    expect(codes(r.warnings)).toContain("F941-W11");
    expect(codes(r.warnings)).not.toContain("F941-W10");
  });

  it("deposits above liability -> overpayment", () => {
    const r = validateReturn("941", { ...base941(), totalDeposits: 26000 });
    expect(r.computed?.line15_overpayment).toBe(700);
    expect(codes(r.warnings)).toContain("F941-W12");
  });

  it("monthly liability must equal line 12", () => {
    const r = validateReturn("941", { ...base941(), monthlyLiability: { month1: 1, month2: 1, month3: 1 } });
    expect(codes(r.errors)).toContain("F941-032");
  });

  it("semiweekly requires Schedule B total equal to line 12", () => {
    const base = { ...base941(), depositSchedule: "semiweekly", monthlyLiability: undefined };
    expect(codes(validateReturn("941", base).errors)).toContain("F941-033");
    expect(codes(validateReturn("941", { ...base, scheduleBTotal: 100 }).errors)).toContain("F941-034");
    expect(validateReturn("941", { ...base, scheduleBTotal: 25300 }).valid).toBe(true);
  });

  describe("lessThan2500 deposit schedule (line 16) vs line 12", () => {
    // The Instructions for Form 941 (line 16) allow the box when line 12 is under $2,500 on this return OR on the prior quarter's
    // return. The input has no prior-quarter figure, so a current line 12 of $2,500 or more is an advisory, never an error.
    const atLine12 = (amount: number) => ({
      ...base941(),
      wages: amount,
      fitWithheld: amount,
      ssWages: 0,
      medicareWages: 0,
      totalDeposits: amount,
      depositSchedule: "lessThan2500",
      monthlyLiability: undefined,
    });

    it("line 12 of $2,500 or more is not an error (the prior quarter may qualify) and carries a neutral advisory", () => {
      const r = validateReturn("941", { ...base941(), depositSchedule: "lessThan2500" });
      expect(codes(r.errors)).not.toContain("F941-030");
      expect(codes(r.warnings)).toContain("F941-W31");
      const w = r.warnings.find((x) => x.code === "F941-W31")!;
      expect(w.message).toMatch(/this return or on the prior quarter's return/);
      expect(w.message).toMatch(/\$100,000 next-day/);
      expect(w.message).not.toMatch(/\buse\b|should|consider|suggest/i);
    });

    it("boundary: $2,499.99 gives neither the advisory nor an error", () => {
      const r = validateReturn("941", atLine12(2499.99));
      expect(r.computed?.line12_totalAfterCredits).toBe(2499.99);
      expect(codes(r.errors)).not.toContain("F941-030");
      expect(codes(r.warnings)).not.toContain("F941-W31");
    });

    it("boundary: $2,500.00 gives the advisory and no error", () => {
      const r = validateReturn("941", atLine12(2500));
      expect(r.computed?.line12_totalAfterCredits).toBe(2500);
      expect(codes(r.errors)).not.toContain("F941-030");
      expect(codes(r.warnings)).toContain("F941-W31");
    });

    it("the advisory does not appear for the monthly or semiweekly schedules", () => {
      expect(codes(validateReturn("941", base941()).warnings)).not.toContain("F941-W31");
    });

    it("Schedule B with the lessThan2500 schedule is still refused (F941-035)", () => {
      const r = validateReturn("941", { ...atLine12(2499.99), scheduleB: { month1: [2499.99], month2: [], month3: [] } });
      expect(codes(r.errors)).toContain("F941-035");
    });
  });

  it("line 4 checkbox contradicts SS wages; FIT cannot exceed wages", () => {
    const r = validateReturn("941", { ...base941(), noWagesSubjectToSsMedicare: true, fitWithheld: 200000 });
    expect(codes(r.errors)).toEqual(expect.arrayContaining(["F941-004", "F941-003"]));
  });

  it("schema errors: bad EIN, bad quarter, unknown key", () => {
    const r = validateReturn("941", { ...base941(), filer: { ein: "123", businessName: "x" }, quarter: 5, extra: 1 });
    expect(r.valid).toBe(false);
    expect(r.errors.every((e) => e.code === "SCHEMA")).toBe(true);
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });

  it("warns on non-placeholder EIN", () => {
    const r = validateReturn("941", { ...base941(), filer: { ein: "11-1111111", businessName: "x" } });
    expect(codes(r.warnings)).toContain("MOCK-W01");
    expect(codes(r.errors)).toContain("R0000-148");
  });

  it("rejects unsupported form", () => {
    expect(validateReturn("1040", {}).errors[0]?.code).toBe("UNSUPPORTED_FORM");
  });
});

describe("filer business address", () => {
  const address = { line1: "100 Test Street", city: "Testville", state: "FL", zip: "33101" };

  it("writes a supplied address to the ReturnHeader Filer USAddress (941, 944, 940)", () => {
    for (const [ft, base] of [["941", base941()], ["944", base944()], ["940", base940()]] as const) {
      const { xml } = buildReturnXml(ft, { ...base, filer: { ...base.filer, address } });
      expect(xml, ft).toContain("<USAddress>");
      expect(xml, ft).toContain("<AddressLine1Txt>100 Test Street</AddressLine1Txt>");
      expect(xml, ft).toContain("<CityNm>Testville</CityNm>");
      expect(xml, ft).toContain("<StateAbbreviationCd>FL</StateAbbreviationCd>");
      expect(xml, ft).toContain("<ZIPCd>33101</ZIPCd>");
    }
  });

  it("writes the trade name as business name line 2 and omits USAddress when no address is given", () => {
    const { xml } = buildReturnXml("941", { ...base941(), filer: { ...base941().filer, tradeName: "Test Trade Name" } });
    expect(xml).toContain("<BusinessNameLine2Txt>Test Trade Name</BusinessNameLine2Txt>");
    expect(xml).not.toContain("USAddress");
  });

  it("accepts an unrecognized filer key, ignores it and warns without failing", () => {
    for (const [ft, base] of [["941", base941()], ["944", base944()], ["940", base940()]] as const) {
      const data = { ...base, filer: { ...base.filer, businessAddress: address, street: "x" } };
      const r = validateReturn(ft, data);
      expect(r.valid, ft).toBe(true);
      const w = r.warnings.find((x) => x.code === "FILER-IGNORED");
      expect(w, ft).toBeDefined();
      expect(w!.fields).toEqual(["filer.businessAddress", "filer.street"]);
      expect(w!.message).toContain("filer.address");
      const built = buildReturnXml(ft, data);
      expect(built.xml, ft).not.toBeNull();
      expect(built.xml).not.toContain("USAddress");
      expect(built.validation.warnings.map((x) => x.code)).toContain("FILER-IGNORED");
    }
  });

  it("does not warn when the filer keys are all known", () => {
    expect(validateReturn("941", { ...base941(), filer: { ...base941().filer, address, tradeName: "T" } }).warnings.map((x) => x.code)).not.toContain("FILER-IGNORED");
  });
});
