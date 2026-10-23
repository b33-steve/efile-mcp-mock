import { describe, expect, it } from "vitest";
import { MockMef } from "../src/mockMef.js";
import { buildReturnXml, getForm } from "../src/registry.js";
import { buildAckXml, buildTransmission, MAX_SUBMISSIONS_PER_CONTAINER } from "../src/transmission.js";
import { base941, hdr941 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const sub = (i: number) => ({ submissionId: String(i).padStart(20, "0"), formType: "941", taxYear: 2025, xml: "<x/>" });
const base = { messageId: "M".repeat(20), etin: "00001", testIndicator: "T" as const, timestamp: "2026-01-01T00:00:00.000Z" };

function submit(mef: MockMef, data: ReturnType<typeof base941> & { header?: object }, forceReject = false) {
  const { xml, validation } = buildReturnXml("941", data);
  const form = getForm("941")!;
  return mef.submit({ formType: "941", ...form.identity(form.schema.parse(data)), xml: xml!, validationErrors: validation.errors, validationWarnings: validation.warnings, forceReject, header: (form.schema.parse(data) as any).header });
}

describe("transmission container", () => {
  it("lists one zip entry per submission with manifest/xml folders", () => {
    const t = buildTransmission({ ...base, submissions: [sub(1), { ...sub(2), attachments: ["8453-EMP.pdf"] }] });
    expect(t.issues).toEqual([]);
    expect(t.container.entries.map((e) => e.name)).toEqual([`${sub(1).submissionId}.zip`, `${sub(2).submissionId}.zip`]);
    expect(t.container.entries[1]!.contents).toEqual(["manifest/manifest.xml", "xml/submission.xml", "attachment/8453-EMP.pdf"]);
    expect(t.headerXml).toContain("<TestCd>T</TestCd>");
    expect(t.headerXml).toContain("ILLUSTRATIVE, NOT SCHEMA-VALID");
    expect(t.manifestXml).toContain("<SubmissionCnt>2</SubmissionCnt>");
  });
  it("manifest entry with no matching zip raises X0000-010 (sourced); over 100 is illustrative", () => {
    const t = buildTransmission({ ...base, submissions: [sub(1), sub(2)], containerEntryNames: [`${sub(1).submissionId}.zip`] });
    const e = t.issues.find((i) => i.code === "X0000-010")!;
    expect(e.basis).toContain("Pub 4164");
    const many = buildTransmission({ ...base, submissions: Array.from({ length: MAX_SUBMISSIONS_PER_CONTAINER + 1 }, (_, i) => sub(i)) });
    expect(many.issues.find((i) => i.code === "TRN-002")?.basis).toBe("illustrative");
    expect(codes(buildTransmission({ ...base, submissions: [sub(1), sub(1)] }).issues)).toContain("TRN-003");
    expect(codes(buildTransmission({ ...base, submissions: [] }).issues)).toContain("TRN-001");
  });
  it("mock submit returns a 20-digit message id carrying the ETIN and test indicator", () => {
    const mef = new MockMef({ now: () => new Date("2026-02-01T12:00:00Z") });
    const s = submit(mef, { ...base941(), header: hdr941() } as any);
    expect(s.transmission.messageId).toMatch(/^00001\d{15}$/);
    expect(s.transmission.messageId).toHaveLength(20);
    expect(s.transmission.headerXml).toContain("<ETIN>00001</ETIN>");
    expect(s.transmission.headerXml).toContain("<TransmitterSoftwareId>25990001</TransmitterSoftwareId>");
    expect(s.transmission.container.entries[0]!.name).toBe(`${s.submissionId}.zip`);
  });
});

describe("production indicator and Software ID testing (R0000-904-03)", () => {
  const prod = { ...base941(), filer: { ein: "11-1111111", businessName: "Test Co Mock" }, header: { ...hdr941(), testIndicator: "production" } };
  it("rejects a production submission whose Software ID has not passed testing", () => {
    const mef = new MockMef();
    const a = mef.getAcknowledgement(submit(mef, prod as any).submissionId)!;
    expect(a.status).toBe("Rejected");
    expect(a.errors.find((e) => e.code === "R0000-904-03")?.basis).toContain("Pub 4164");
    expect(a.testIndicator).toBe("P");
  });
  it("accepts when the Software ID is registered as passed", () => {
    const mef = new MockMef({ passedSoftwareIds: ["25990001"] });
    expect(mef.getAcknowledgement(submit(mef, prod as any).submissionId)!.status).toBe("Accepted");
  });
});

describe("acknowledgement XML and status records", () => {
  it("Processing is a status record; final result is an acknowledgement", () => {
    const mef = new MockMef({ pollsBeforeReady: 1 });
    const s = submit(mef, base941());
    const p = mef.getAcknowledgement(s.submissionId)!;
    expect(p.kind).toBe("StatusRecord");
    expect(mef.getAcknowledgementXml(s.submissionId)).toBeDefined();
  });
  it("renders accepted and rejected XML with rule numbers and basis", () => {
    const mef = new MockMef();
    const ok = submit(mef, base941());
    const xml = mef.getAcknowledgementXml(ok.submissionId)!;
    expect(xml).toContain("<Acknowledgement>");
    expect(xml).toContain("<AcceptanceStatusTxt>Accepted</AcceptanceStatusTxt>");
    expect(xml).toContain("ILLUSTRATIVE, NOT SCHEMA-VALID");
    const bad = submit(mef, { ...base941(), monthlyLiability: { month1: 1, month2: 1, month3: 1 } });
    const bx = mef.getAcknowledgementXml(bad.submissionId)!;
    expect(bx).toContain("<AcceptanceStatusTxt>Rejected</AcceptanceStatusTxt>");
    expect(bx).toContain("<RuleNum>F941-032</RuleNum>");
    expect(bx).toContain("<RuleBasisTxt>illustrative</RuleBasisTxt>");
    expect(mef.getAcknowledgementXml("0".repeat(20))).toBeUndefined();
  });
  it("buildAckXml escapes content and renders a status record", () => {
    const xml = buildAckXml({ submissionId: "1".repeat(20), testIndicator: "T", kind: "StatusRecord", status: "Processing", errors: [], warnings: [{ code: "W", path: "a<b", message: "x & y", basis: "illustrative" }] });
    expect(xml).toContain("<StatusRecord>");
    expect(xml).toContain("<SubmissionStatusTxt>Processing</SubmissionStatusTxt>");
    expect(xml).toContain("a&lt;b");
    expect(xml).toContain("x &amp; y");
  });
});
