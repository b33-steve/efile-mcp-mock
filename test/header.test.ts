import { describe, expect, it } from "vitest";
import { validateReturn } from "../src/registry.js";
import { base941, base944, hdr941, hdr944 } from "./fixtures.js";

const codes = (xs: { code: string }[]) => xs.map((x) => x.code);
const ein = (e: string) => ({ filer: { ein: e, businessName: "Test Co Mock" } });

describe('"00" EIN prefix rule', () => {
  it("rejects a non-00 EIN on a default test transmission, labeled illustrative", () => {
    const r = validateReturn("941", { ...base941(), ...ein("11-1111111") });
    expect(r.valid).toBe(false);
    const e = r.errors.find((x) => x.code === "R0000-148")!;
    expect(e.basis).toBe("illustrative");
  });
  it("accepts any 00-prefixed EIN", () => {
    expect(validateReturn("941", { ...base941(), ...ein("00-3000001") }).errors).toEqual([]);
  });
  it("production indicator refuses 00 EINs and warns it is simulated", () => {
    const r = validateReturn("941", { ...base941(), header: { ...hdr941(), testIndicator: "production" } });
    expect(codes(r.errors)).toContain("HDR-011");
    expect(codes(r.warnings)).toContain("HDR-W10");
  });
  it("ATS mode enforces the 94x range", () => {
    const h = { ...hdr941(), atsMode: true };
    expect(codes(validateReturn("941", { ...base941(), header: h }).errors)).toContain("HDR-012");
    expect(validateReturn("941", { ...base941(), ...ein("00-3000001"), header: h }).errors).toEqual([]);
  });
});

describe("Software ID, ETIN, header", () => {
  it("accepts a consistent quarterly and annual header", () => {
    expect(validateReturn("941", { ...base941(), header: hdr941() }).errors).toEqual([]);
    expect(validateReturn("944", { ...base944(), header: hdr944() }).errors).toEqual([]);
  });
  it("software ID must start with the tax year and match the family", () => {
    const wrongYear = validateReturn("941", { ...base941(), header: { ...hdr941(), softwareId: "26990001" } });
    expect(codes(wrongYear.errors)).toContain("HDR-001");
    const wrongFamily = validateReturn("941", { ...base941(), header: hdr944() });
    expect(codes(wrongFamily.errors)).toContain("HDR-002");
    expect(codes(validateReturn("944", { ...base944(), header: hdr941() }).errors)).toContain("HDR-002");
  });
  it("schema rejects malformed Software ID, ETIN and IP", () => {
    const r = validateReturn("941", { ...base941(), header: { softwareId: "123", etin: "1", testIndicator: "test", transmitterIp: "999.1.1.1" } });
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });
  it("header fields appear in the XML", async () => {
    const { buildReturnXml } = await import("../src/registry.js");
    const xml = buildReturnXml("941", { ...base941(), header: { ...hdr941(), transmitterIp: "192.168.2.1" } }).xml!;
    expect(xml).toContain("<SoftwareId>25990001</SoftwareId>");
    expect(xml).toContain("<TestInd>T</TestInd>");
    expect(xml).toContain("<IPAddress>192.168.2.1</IPAddress>");
  });
});

describe("signature option fields", () => {
  const pin = { ...hdr941(), signatureOption: "PINNumber" as const, pinEnteredBy: "ERO" as const, practitionerPin: "12345", ero: { efin: "000000", firmName: "Mock ERO" }, signer: { name: "Test Signer", title: "Owner", dateSigned: "2026-04-01" } };
  it("94x: signature option needs the 8453-EMP attachment (sourced rule R0000-183-01)", () => {
    const r = validateReturn("941", { ...base941(), header: pin });
    const e = r.errors.find((x) => x.code === "R0000-183-01")!;
    expect(e.basis).toContain("Pub 4164");
    const ok = validateReturn("941", { ...base941(), header: { ...pin, attachments: [{ description: "8453-EMP Signature Document" }] } });
    expect(ok.errors).toEqual([]);
  });
  it("94x: practitioner PIN all zeros fails (sourced rule R0000-185)", () => {
    const r = validateReturn("941", { ...base941(), header: { ...pin, practitionerPin: "00000", attachments: [{ description: "8453-EMP Signature Document" }] } });
    expect(r.errors.find((x) => x.code === "R0000-185")?.basis).toContain("Pub 4164");
  });
  it("PIN flows need their dependent fields and a signer", () => {
    const att = [{ description: "8453-EMP Signature Document" }];
    const r = validateReturn("941", { ...base941(), header: { ...hdr941(), signatureOption: "PINNumber", attachments: att } });
    expect(codes(r.errors)).toEqual(expect.arrayContaining(["HDR-020", "HDR-030"]));
    const t = validateReturn("941", { ...base941(), header: { ...hdr941(), signatureOption: "PINNumber", pinEnteredBy: "Taxpayer", attachments: att, signer: pin.signer } });
    expect(codes(t.errors)).toContain("HDR-022");
    const e = validateReturn("941", { ...base941(), header: { ...hdr941(), signatureOption: "PINNumber", pinEnteredBy: "ERO", attachments: att, signer: pin.signer } });
    expect(codes(e.errors)).toEqual(expect.arrayContaining(["HDR-021", "HDR-031"]));
  });
  it("rule codes are illustrative unless sourced", () => {
    const r = validateReturn("941", { ...base941(), header: { ...hdr941(), softwareId: "26990001" } });
    expect(r.errors.find((x) => x.code === "HDR-001")?.basis).toBe("illustrative");
    const s = validateReturn("941", { ...base941(), totalDeposits: 1 });
    expect(s.errors.concat(s.warnings).every((x) => x.basis === "illustrative")).toBe(true);
  });
});
