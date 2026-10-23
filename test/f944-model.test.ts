import { describe, expect, it } from "vitest";
import { validateReturn, buildReturnXml } from "../src/registry.js";
import { base944, hdr944 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const semi = () => ({ ...base944(), depositSchedule: "semiweekly" });
const sched = (jan: number[]) => [jan, [], [], [], [], [], [], [], [], [], [], []];

describe("Form 944 field model", () => {
  it("reports line-numbered computed totals", () => {
    const r = validateReturn("944", base944());
    expect(r.computed?.line5_totalBeforeAdj).toBe(765);
    expect(r.computed?.line9_totalAfterCredits).toBe(765);
    expect(r.computed?.line11_balanceDue).toBe(0);
  });
  it("semiweekly needs the daily 945-A style schedule tying to total tax", () => {
    expect(codes(validateReturn("944", semi()).errors)).toContain("F944-033");
    expect(validateReturn("944", { ...semi(), liabilitySchedule945A: sched([765]) }).errors).toEqual([]);
    expect(codes(validateReturn("944", { ...semi(), liabilitySchedule945A: sched([700]) }).errors)).toContain("F944-035");
    expect(validateReturn("944", { ...semi(), liabilitySchedule945A: [Array(32).fill(0), ...sched([765]).slice(1)] }).valid).toBe(false);
  });
  it("Form 8974 credit rules apply to 944", () => {
    expect(codes(validateReturn("944", { ...base944(), researchCredit: 100 }).errors)).toContain("F944-040");
    const ok = validateReturn("944", { ...base944(), researchCredit: 100, totalDeposits: 665, form8974: { creditAmount: 100, electedOnForm6765: true } });
    expect(ok.errors).toEqual([]);
    expect(buildReturnXml("944", { ...base944(), researchCredit: 100, totalDeposits: 665, form8974: { creditAmount: 100, electedOnForm6765: true } }).xml).toContain("<Form8974>");
  });
  it("IRS notification, final return, refund and designee", () => {
    expect(codes(validateReturn("944", { ...base944(), irsNotifiedToFile944: false }).errors)).toContain("F944-051");
    expect(codes(validateReturn("944", { ...base944(), finalReturn: { closedDate: "2024-06-30" } }).errors)).toContain("F944-050");
    expect(codes(validateReturn("944", { ...base944(), totalDeposits: 900, refund: { choice: "applyToNextReturn" } }).errors)).toEqual([]);
    expect(codes(validateReturn("944", { ...base944(), refund: { choice: "sendRefund" } }).errors)).toContain("F944-060");
    const xml = buildReturnXml("944", { ...base944(), finalReturn: { closedDate: "2025-06-30" }, thirdPartyDesignee: { name: "Mock Person", phone: "0000000000", pin: "12345" } }).xml!;
    expect(xml).toContain("<BusinessClosedDt>2025-06-30</BusinessClosedDt>");
    expect(xml).toContain("<ThirdPartyDesignee>");
  });
  it("annual Software ID family and header", () => {
    expect(buildReturnXml("944", { ...base944(), header: hdr944() }).xml).toContain("<SoftwareId>25880001</SoftwareId>");
  });
});
