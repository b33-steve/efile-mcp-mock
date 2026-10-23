import { describe, expect, it } from "vitest";
import { validateReturn, buildReturnXml } from "../src/registry.js";
import { base941 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const semi = () => ({ ...base941(), depositSchedule: "semiweekly", monthlyLiability: undefined });
const days = (n: number, amt: number) => Array.from({ length: n }, () => amt);

describe("Schedule B (daily liability)", () => {
  it("accepts daily detail that totals line 12", () => {
    const r = validateReturn("941", { ...semi(), scheduleB: { month1: [8433.33], month2: [8433.33], month3: [8433.34] } });
    expect(r.errors).toEqual([]);
  });
  it("rejects a daily total that differs from line 12", () => {
    const r = validateReturn("941", { ...semi(), scheduleB: { month1: [1], month2: [1], month3: [1] } });
    expect(codes(r.errors)).toContain("F941-037");
  });
  it("rejects more days than the month has (Feb 2025 has 28)", () => {
    const r = validateReturn("941", { ...semi(), scheduleB: { month1: [0], month2: days(29, 0), month3: [25300] } });
    expect(codes(r.errors)).toContain("F941-036");
  });
  it("detail must agree with scheduleBTotal and monthlyLiability", () => {
    const sb = { month1: [8433.33], month2: [8433.33], month3: [8433.34] };
    expect(codes(validateReturn("941", { ...semi(), scheduleBTotal: 100, scheduleB: sb }).errors)).toContain("F941-038");
    const bad = validateReturn("941", { ...base941(), scheduleB: { month1: [8000], month2: [8433.33], month3: [8866.67] } });
    expect(codes(bad.errors)).toContain("F941-039");
    expect(codes(bad.warnings)).toContain("F941-W30");
  });
  it("is refused with the less-than-$2,500 schedule; detail alone satisfies semiweekly", () => {
    const small = { ...base941(), wages: 1000, fitWithheld: 0, ssWages: 1000, medicareWages: 1000, totalDeposits: 153, depositSchedule: "lessThan2500", monthlyLiability: undefined };
    expect(codes(validateReturn("941", { ...small, scheduleB: { month1: [153], month2: [], month3: [] } }).errors)).toContain("F941-035");
    expect(codes(validateReturn("941", semi()).errors)).toContain("F941-033");
  });
  it("is written to the XML", () => {
    const x = buildReturnXml("941", { ...semi(), scheduleB: { month1: [8433.33], month2: [8433.33], month3: [8433.34] } }).xml!;
    expect(x).toContain("<IRS941ScheduleB>");
    expect(x).toContain("<Day1Amt>8433.33</Day1Amt>");
  });
});

describe("Schedule R (aggregate filers)", () => {
  const sr = (clients: object[]) => ({ ...base941(), scheduleR: { filerType: "CPEO", clients } });
  const c = (ein: string, w: number) => ({ ein, wages: w, ssWages: w, medicareWages: w });
  it("accepts clients whose columns tie to the 941", () => {
    const r = validateReturn("941", sr([c("00-3000001", 60000), c("00-3000002", 40000)]));
    expect(r.errors).toEqual([]);
  });
  it("rejects totals that do not tie, duplicate EINs and a client equal to the filer", () => {
    const off = validateReturn("941", sr([c("00-3000001", 60000)]));
    expect(codes(off.errors)).toContain("F941-050");
    const dup = validateReturn("941", sr([c("00-3000001", 50000), c("00-3000001", 50000)]));
    expect(codes(dup.errors)).toContain("F941-051");
    const self = validateReturn("941", sr([c("00-0000000", 100000)]));
    expect(codes(self.errors)).toContain("F941-052");
  });
  it("warns on non-00 client EINs", () => {
    const r = validateReturn("941", sr([c("11-1111111", 100000)]));
    expect(codes(r.warnings)).toContain("F941-W53");
  });
});

describe("Form 8974", () => {
  // base: line 10 = 25,300; employer SS+Medicare share on $100,000 = 6,200 + 1,450 = 7,650
  const credit = (n: number, f8974: unknown) => {
    const total = 25300 - n;
    const m = Math.floor((total / 3) * 100) / 100;
    return { ...base941(), researchCredit: n, form8974: f8974, totalDeposits: total, monthlyLiability: { month1: m, month2: m, month3: Math.round((total - 2 * m) * 100) / 100 } };
  };
  it("credit claimed requires Form 8974 and must match the line", () => {
    const miss = validateReturn("941", { ...base941(), researchCredit: 300, totalDeposits: 25000 });
    expect(codes(miss.errors)).toContain("F941-040");
    const mism = validateReturn("941", credit(300, { creditAmount: 200, electedOnForm6765: true }));
    expect(codes(mism.errors)).toContain("F941-042");
  });
  it("8974 without a credit is an error", () => {
    const r = validateReturn("941", { ...base941(), form8974: { creditAmount: 100, electedOnForm6765: true } });
    expect(codes(r.errors)).toContain("F941-041");
  });
  it("credit above the employer share limit is an error; a valid credit passes", () => {
    const over = validateReturn("941", credit(8000, { creditAmount: 8000, electedOnForm6765: true }));
    expect(codes(over.errors)).toContain("F941-043");
    const good = validateReturn("941", credit(300, { creditAmount: 300, electedOnForm6765: true }));
    expect(good.errors.filter((e) => e.code.startsWith("F941-04"))).toEqual([]);
    expect(buildReturnXml("941", credit(300, { creditAmount: 300, electedOnForm6765: true })).xml).toContain("<Form8974>");
  });
});

describe("refund choice", () => {
  it("overpayment without a choice warns; direct deposit needs a valid bank", () => {
    const over = { ...base941(), totalDeposits: 26000 };
    expect(codes(validateReturn("941", over).warnings)).toContain("F941-W40");
    expect(codes(validateReturn("941", { ...over, refund: { choice: "directDeposit" } }).errors)).toContain("F941-061");
    expect(validateReturn("941", { ...over, refund: { choice: "directDeposit", bank: { routing: "000000000", account: "0000", accountType: "checking" } } }).errors).toEqual([]);
    expect(validateReturn("941", { ...over, refund: { choice: "directDeposit", bank: { routing: "123456789", account: "0000", accountType: "checking" } } }).valid).toBe(false);
    expect(codes(validateReturn("941", { ...base941(), refund: { choice: "sendRefund" } }).errors)).toContain("F941-060");
  });
});
