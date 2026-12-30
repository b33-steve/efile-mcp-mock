import { describe, expect, it } from "vitest";
import { MockMef, decodeSubmissionId } from "../src/mockMef.js";
import { buildReturnXml, getForm } from "../src/registry.js";
import { base941, base4868 } from "./fixtures.js";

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
  it("accepts a valid return with a 20-character submission id (13 digits + 7 lowercase letters or digits)", () => {
    const mef = new MockMef({ now: fixedNow });
    const s = submit(mef, base941());
    expect(s.submissionId).toMatch(/^000000\d{7}[a-h][0-9a-z]{6}$/);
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

  it("keeps IDs distinct for many submissions on one instance", () => {
    const mef = new MockMef({ now: fixedNow });
    const ids = new Set<string>();
    for (let i = 0; i < 50; i++) ids.add(submit(mef, { ...base941(), quarter: (i % 4) + 1, taxYear: 2023 + Math.floor(i / 4) }).submissionId);
    expect(ids.size).toBe(50);
  });
});

describe("acknowledgement without server state", () => {
  const fresh = () => new MockMef({ now: fixedNow });

  it("returns Accepted from a fresh instance for an accepted submission", () => {
    const s = submit(new MockMef({ now: fixedNow }), base941());
    const ack = fresh().getAcknowledgement(s.submissionId)!;
    expect(ack.status).toBe("Accepted");
    expect(ack.kind).toBe("Acknowledgement");
    expect(ack.mock).toBe(true);
    expect(ack.testIndicator).toBe("T");
    expect(ack.errors).toEqual([]);
    expect(fresh().getAcknowledgementXml(s.submissionId)).toContain("<AcceptanceStatusTxt>Accepted</AcceptanceStatusTxt>");
  });

  it("returns Rejected with a re-validate note and no invented rule codes", () => {
    const s = submit(new MockMef({ now: fixedNow }), { ...base941(), monthlyLiability: { month1: 1, month2: 1, month3: 1 } });
    const ack = fresh().getAcknowledgement(s.submissionId)!;
    expect(ack.status).toBe("Rejected");
    expect(ack.errors).toEqual([]);
    expect(ack.note).toContain("validate_return");
  });

  it("keeps the production indicator and the extension-form flag", () => {
    const mef = new MockMef({ now: fixedNow });
    const data = { ...base941(), header: { softwareId: "25990001", etin: "00000", testIndicator: "production" } };
    const { xml: pxml, validation: pval } = buildReturnXml("941", data);
    const f941 = getForm("941")!;
    const parsed = f941.schema.parse(data);
    const prod = mef.submit({ formType: "941", ...f941.identity(parsed), xml: pxml!, validationErrors: pval.errors, validationWarnings: pval.warnings, header: (parsed as { header: never }).header });
    expect(fresh().getAcknowledgement(prod.submissionId)).toMatchObject({ status: "Rejected", testIndicator: "P" });
    expect(decodeSubmissionId(prod.submissionId)?.extension).toBe(false);
    const { xml, validation } = buildReturnXml("4868", base4868());
    const form = getForm("4868")!;
    const ext = mef.submit({ formType: "4868", ...form.identity(form.schema.parse(base4868())), xml: xml!, validationErrors: validation.errors, validationWarnings: validation.warnings });
    expect(fresh().isExtensionSubmission(ext.submissionId)).toBe(true);
  });

  it("refuses an edited, truncated or made-up ID", () => {
    const s = submit(new MockMef({ now: fixedNow }), base941()).submissionId;
    const flip = (i: number) => s.slice(0, i) + (s[i] === "b" ? "c" : "b") + s.slice(i + 1);
    for (const bad of [flip(13), flip(14), flip(19), `${s.slice(0, 5)}1${s.slice(6)}`, s.slice(0, 19), "0".repeat(20), "00000020263630000001"]) {
      if (bad === s) continue;
      expect(fresh().getAcknowledgement(bad), bad).toBeUndefined();
    }
  });

  it("a different key does not validate an ID (SANDBOX_ACK_KEY)", () => {
    const s = submit(new MockMef({ now: fixedNow }), base941()).submissionId;
    const prev = process.env.SANDBOX_ACK_KEY;
    process.env.SANDBOX_ACK_KEY = "another-key";
    try {
      expect(decodeSubmissionId(s)).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.SANDBOX_ACK_KEY;
      else process.env.SANDBOX_ACK_KEY = prev;
    }
    expect(decodeSubmissionId(s)?.status).toBe("Accepted");
  });

  it("same-instance behavior is unchanged: full record with rule codes and message ID", () => {
    const mef = new MockMef({ now: fixedNow });
    const s = submit(mef, { ...base941(), monthlyLiability: { month1: 1, month2: 1, month3: 1 } });
    const ack = mef.getAcknowledgement(s.submissionId)!;
    expect(ack.errors.map((e) => e.code)).toContain("F941-032");
    expect(ack.messageId).toBeDefined();
    expect(ack.note).toBeUndefined();
  });
});
