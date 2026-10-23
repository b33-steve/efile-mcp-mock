import { describe, expect, it } from "vitest";
import { validateReturn, buildReturnXml, getForm } from "../src/registry.js";
import { MockMef } from "../src/mockMef.js";
import { base941, base941X } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const over = () => ({ ...base941X(), processType: "claim", ssWages: { corrected: 90000, previous: 100000 }, medicareWages: { corrected: 90000, previous: 100000 }, dateDiscovered: undefined, claimCertification: "employeesConsented" });

describe("Form 941-X", () => {
  it("computes the tax correction from corrected vs previous amounts", () => {
    const r = validateReturn("941-X", base941X());
    expect(r.errors).toEqual([]);
    expect(r.computed?.ssTaxCorrection).toBe(1240);
    expect(r.computed?.medicareTaxCorrection).toBe(290);
    expect(r.computed?.totalCorrection).toBe(1530);
    expect(r.computed?.balanceDue).toBe(1530);
    expect(codes(r.warnings)).toContain("F941X-W10");
  });
  it("underreported tax needs a discovery date", () => {
    expect(codes(validateReturn("941-X", { ...base941X(), dateDiscovered: undefined }).errors)).toContain("F941X-004");
  });
  it("overreported claim needs a certification; claim cannot increase tax", () => {
    const ok = validateReturn("941-X", over());
    expect(ok.errors).toEqual([]);
    expect(ok.computed?.refundDue).toBe(1530);
    expect(codes(validateReturn("941-X", { ...over(), claimCertification: undefined }).errors)).toContain("F941X-003");
    expect(codes(validateReturn("941-X", { ...base941X(), processType: "claim" }).errors)).toContain("F941X-002");
  });
  it("overreported adjustment warns that it is credited, not refunded", () => {
    const r = validateReturn("941-X", { ...over(), processType: "adjustment", claimCertification: undefined });
    expect(r.errors).toEqual([]);
    expect(codes(r.warnings)).toContain("F941X-W06");
  });
  it("no difference anywhere is an error; research credit increase lowers tax", () => {
    expect(codes(validateReturn("941-X", { filer: base941X().filer, taxYear: 2025, quarter: 1, processType: "adjustment", explanation: "x", wages: { corrected: 5, previous: 5 } }).errors)).toContain("F941X-001");
    const r = validateReturn("941-X", { ...base941X(), researchCredit: { corrected: 300, previous: 0 } });
    expect(r.computed?.totalCorrection).toBe(1230);
  });
  it("stated totals are cross-checked; explanation is mandatory", () => {
    expect(codes(validateReturn("941-X", { ...base941X(), stated: { totalCorrection: 1 } }).errors)).toContain("F941X-010");
    expect(validateReturn("941-X", { ...base941X(), explanation: "" }).valid).toBe(false);
  });
  it("builds XML with differences", () => {
    const xml = buildReturnXml("941-X", base941X()).xml!;
    expect(xml).toContain("<IRS941X>");
    expect(xml).toContain("<DifferenceAmt>10000.00</DifferenceAmt>");
    expect(xml).toContain("<TotalTaxCorrectionAmt>1530.00</TotalTaxCorrectionAmt>");
  });
});

describe("941-X in the mock MeF", () => {
  const submit = (mef: MockMef, formType: string, data: unknown) => {
    const form = getForm(formType)!;
    const { xml, validation } = buildReturnXml(formType, data);
    return mef.submit({ formType, ...form.identity(form.schema.parse(data)), xml: xml!, validationErrors: validation.errors, validationWarnings: validation.warnings });
  };
  it("standalone 941-X is accepted with a warning by default", () => {
    const mef = new MockMef();
    const s = submit(mef, "941-X", base941X());
    const ack = mef.getAcknowledgement(s.submissionId)!;
    expect(ack.status).toBe("Accepted");
    expect(codes(ack.warnings)).toContain("R941X-W01");
  });
  it("is linked to an accepted original 941 and can be required", () => {
    const mef = new MockMef({ requirePrior941For941X: true });
    expect(mef.getAcknowledgement(submit(mef, "941-X", base941X()).submissionId)!.status).toBe("Rejected");
    submit(mef, "941", base941());
    const ack = mef.getAcknowledgement(submit(mef, "941-X", base941X()).submissionId)!;
    expect(ack.status).toBe("Accepted");
    expect(codes(ack.warnings)).not.toContain("R941X-W01");
  });
  it("a second correction of the same quarter has a different sequence and is not a duplicate", () => {
    const mef = new MockMef();
    expect(mef.getAcknowledgement(submit(mef, "941-X", base941X()).submissionId)!.status).toBe("Accepted");
    expect(mef.getAcknowledgement(submit(mef, "941-X", base941X()).submissionId)!.status).toBe("Rejected");
    expect(mef.getAcknowledgement(submit(mef, "941-X", { ...base941X(), correctionSequence: 2 }).submissionId)!.status).toBe("Accepted");
  });
});
