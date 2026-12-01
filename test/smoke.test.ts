import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { base941 } from "./fixtures.js";

// Real stdio smoke test against the BUILT server (npm test builds first).
const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
let client: Client;

async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  return { isError: res.isError === true, body: JSON.parse(text) as Record<string, any> };
}

beforeAll(async () => {
  client = new Client({ name: "smoke", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], stderr: "ignore" }));
});
afterAll(async () => {
  await client.close();
});

describe("MCP stdio smoke", () => {
  it("exposes the five tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["build_return_xml", "get_acknowledgement", "list_supported_forms", "mock_submit_return", "validate_return"],
    );
  });

  it("declares accurate tool annotations on every tool", async () => {
    const { tools } = await client.listTools();
    const expected: Record<string, { title: string; readOnlyHint: boolean; idempotentHint: boolean }> = {
      list_supported_forms: { title: "List supported forms", readOnlyHint: true, idempotentHint: true },
      validate_return: { title: "Validate return", readOnlyHint: true, idempotentHint: true },
      build_return_xml: { title: "Build return XML", readOnlyHint: true, idempotentHint: true },
      mock_submit_return: { title: "Mock submit return", readOnlyHint: false, idempotentHint: false },
      get_acknowledgement: { title: "Get acknowledgement", readOnlyHint: true, idempotentHint: true },
    };
    expect(tools.map((x) => x.name).sort()).toEqual(Object.keys(expected).sort());
    for (const tool of tools) {
      expect(tool.annotations, tool.name).toEqual({ ...expected[tool.name], destructiveHint: false, openWorldHint: false });
    }
  });

  it("lists forms", async () => {
    const { body } = await call("list_supported_forms", {});
    expect(body.forms.map((f: any) => f.formType)).toEqual(expect.arrayContaining(["941", "941-X", "944", "4868", "7004"]));
    const f941 = body.forms.find((f: any) => f.formType === "941");
    expect(f941.fields).toEqual(expect.arrayContaining([{ name: "filer", required: true }, { name: "header", required: false }]));
    expect(body.headerFields.map((f: any) => f.name)).toEqual(expect.arrayContaining(["softwareId", "etin", "testIndicator"]));
    for (const id of ["945", "1120-S", "8868", "940"]) expect(body.forms.find((f: any) => f.formType === id).status).toBe("not available in this mock");
    const f940 = body.forms.find((f: any) => f.formType === "940");
    expect(f940.status).toBe("not available in this mock");
  });

  it("validate -> build -> submit -> ack (accepted), then duplicate rejected", async () => {
    const v = await call("validate_return", { formType: "941", data: base941() });
    expect(v.body.valid).toBe(true);
    const x = await call("build_return_xml", { formType: "941", data: base941() });
    expect(x.body.xml).toContain("ILLUSTRATIVE, NOT SCHEMA-VALID");
    expect(x.body.xsd.status).toBe("not_available");
    expect(v.body.xsd.status).toBe("not_available");
    const s = await call("mock_submit_return", { formType: "941", data: base941() });
    expect(s.body.submitted).toBe(true);
    const a = await call("get_acknowledgement", { submissionId: s.body.submissionId });
    expect(a.body.status).toBe("Accepted");
    expect(s.body.transmission.container.entries[0].name).toBe(`${s.body.submissionId}.zip`);
    const ax = await call("get_acknowledgement", { submissionId: s.body.submissionId, format: "xml" });
    expect(ax.body.xml).toContain("<AcceptanceStatusTxt>Accepted</AcceptanceStatusTxt>");
    const s2 = await call("mock_submit_return", { formType: "941", data: base941() });
    const a2 = await call("get_acknowledgement", { submissionId: s2.body.submissionId });
    expect(a2.body.status).toBe("Rejected");
  });

  it("new forms work end to end over MCP, and unavailable forms are refused", async () => {
    const x = await call("validate_return", { formType: "4868", data: { taxYear: 2025, taxpayer: { ssn: "000-00-0000", firstName: "T", lastName: "P", address: { line1: "1 A", city: "B", state: "ZZ", zip: "00000" } }, estimatedTaxLiability: 1, totalPayments: 1 } });
    expect(x.body.valid).toBe(true);
    const r = await client.callTool({ name: "validate_return", arguments: { formType: "8868", data: {} } });
    expect(r.isError).toBe(true);
  });

  it("rejected return and error paths", async () => {
    const bad = { ...base941(), filer: { ein: "00-0000000", businessName: "Other Mock Co" }, totalDeposits: 100, depositSchedule: "lessThan2500", monthlyLiability: undefined };
    const s = await call("mock_submit_return", { formType: "941", data: bad });
    const a = await call("get_acknowledgement", { submissionId: s.body.submissionId });
    expect(a.body.status).toBe("Rejected");
    expect(a.body.errors.map((e: any) => e.code)).toContain("F941-030");

    const unknown = await call("get_acknowledgement", { submissionId: "1".repeat(20) });
    expect(unknown.isError).toBe(true);
    const notBuilt = await call("mock_submit_return", { formType: "941", data: { nope: 1 } });
    expect(notBuilt.isError).toBe(true);
  });
});
