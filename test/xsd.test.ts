import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { validateAgainstXsd, hasRealSchema } from "../src/xsd.js";
import { buildReturnXml, FORM_IDS, UNAVAILABLE_FORMS } from "../src/registry.js";
import { base941 } from "./fixtures.js";

const synthetic = fileURLToPath(new URL("./synthetic-xsd", import.meta.url));

describe("XSD validation plumbing (synthetic schema, NOT an IRS schema)", () => {
  const xml = buildReturnXml("941", base941()).xml!;

  it("reports not_available (never 'valid') when no IRS XSD is installed", async () => {
    expect(hasRealSchema("941")).toBe(false);
    const r = await validateAgainstXsd("941", xml);
    expect(r.status).toBe("not_available");
    expect(r.note).toMatch(/NOT schema-validated/);
  });

  it("accepts conforming XML and flags schema violations when a schema is installed", async () => {
    expect((await validateAgainstXsd("941", xml, synthetic)).status).toBe("valid");
    const bad = xml.replace("<EmployeeCnt>", "<EmployeeCnt>x").replace(/<ReturnData>[\s\S]*?<IRS941>/, "<ReturnData>\n<Bogus/><IRS941>");
    const r = await validateAgainstXsd("941", bad, synthetic);
    expect(r.status).toBe("invalid");
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("rejects path-like form types", async () => {
    expect((await validateAgainstXsd("../x", xml, synthetic)).status).toBe("not_available");
  });
});

describe("unavailable forms", () => {
  it("are not exposed", () => {
    for (const f of UNAVAILABLE_FORMS) expect(FORM_IDS).not.toContain(f);
  });
});
