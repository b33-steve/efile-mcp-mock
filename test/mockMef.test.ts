import { describe, expect, it } from "vitest";
import { MockMef } from "../src/mockMef.js";
import { buildReturnXml, getForm } from "../src/registry.js";
import { base941 } from "./fixtures.js";

const fixedNow = () => new Date("2026-02-01T12:00:00Z");

function submit(mef: MockMef, data: ReturnType<typeof base941>, forceReject = false) {
  const { xml, validation } = buildReturnXml("941", data);
  const form = getForm("941")!;
  return mef.submit({
    formType: "941",
    ...form.identity(form.schema.parse(data)),
    xml: xml!,
    validationErrors: validation.errors,
    validationWarnings: validation.warnings,
    forceReject,
  });
}

describe("MockMef flows", () => {
  it("accepts a valid return with a 20-digit submission id", () => {
    const mef = new MockMef({ now: fixedNow });
    const s = submit(mef, base941());
    expect(s.submissionId).toMatch(/^000000\d{14}$/);
    expect(s.submissionId).toHaveLength(20);
    const ack = mef.getAcknowledgement(s.submissionId)!;
    expect(ack.status).toBe("Accepted");
    expect(ack.mock).toBe(true);
    expect(ack.errors).toEqual([]);
  });

  it("rejects a return with business-rule errors, carrying the codes", () => {
    const mef = new MockMef();
    const s = submit(mef, { ...base941(), monthlyLiability: { month1: 1, month2: 1, month3: 1 } });
    const ack = mef.getAcknowledgement(s.submissionId)!;
    expect(ack.status).toBe("Rejected");
    expect(ack.errors.map((e) => e.code)).toContain("F941-032");
  });

  it("rejects the special test EIN and duplicates of accepted returns", () => {
    const mef = new MockMef();
    const bad = submit(mef, { ...base941(), filer: { ein: "99-9999999", businessName: "Reject Me" } });
    expect(mef.getAcknowledgement(bad.submissionId)!.errors.map((e) => e.code)).toContain("R0000-504-01");

    const first = submit(mef, base941());
    expect(mef.getAcknowledgement(first.submissionId)!.status).toBe("Accepted");
    const dup = submit(mef, base941());
    const ack = mef.getAcknowledgement(dup.submissionId)!;
    expect(ack.status).toBe("Rejected");
    expect(ack.errors.map((e) => e.code)).toContain("R0000-902-01");
  });

  it("supports forced rejection and Processing polls", () => {
    const mef = new MockMef({ pollsBeforeReady: 2 });
    const s = submit(mef, base941(), true);
    expect(mef.getAcknowledgement(s.submissionId)!.status).toBe("Processing");
    expect(mef.getAcknowledgement(s.submissionId)!.status).toBe("Processing");
    const fin = mef.getAcknowledgement(s.submissionId)!;
    expect(fin.status).toBe("Rejected");
    expect(fin.errors[0]?.code).toBe("X0000-005-01");
  });

  it("unknown id returns undefined", () => {
    expect(new MockMef().getAcknowledgement("0".repeat(20))).toBeUndefined();
  });
});
