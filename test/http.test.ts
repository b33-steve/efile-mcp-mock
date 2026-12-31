import { describe, expect, it, vi } from "vitest";
import { SessionStore } from "../src/sessions.js";
import { createMcpHandler, handleMcpRequest, MAX_BODY_BYTES } from "../src/http.js";
import { findRealIdentifier } from "../src/guard.js";
import { base941 } from "./fixtures.js";

const URL_ = "https://mcp.example.test/mcp";
const post = (body: unknown) =>
  handleMcpRequest(
    new Request(URL_, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Protocol-Version": "2025-06-18" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const call = async (name: string, args: Record<string, unknown>, id = 9) => {
  const res = await post({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  expect(res.status).toBe(200);
  const j = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  return { isError: j.result.isError === true, body: JSON.parse(j.result.content[0]!.text) as Record<string, any> };
};

const rpc = async (handler: typeof handleMcpRequest, name: string, args: Record<string, unknown>, session: string, id = 3) => {
  const res = await handler(
    new Request(URL_, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": session },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const j = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  return { isError: j.result.isError === true, body: JSON.parse(j.result.content[0]!.text) as Record<string, any> };
};

describe("hosted HTTP mock", () => {
  it("initializes and lists the five tools", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(init.status).toBe(200);
    const ij = (await init.json()) as any;
    expect(ij.result.serverInfo.name).toBe("mcp-efile-mock");
    expect(ij.result.instructions).toContain("public hosted sandbox");
    expect(init.headers.get("access-control-allow-origin")).toBe("*");
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const lj = (await list.json()) as any;
    expect(lj.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(
      ["build_return_xml", "get_acknowledgement", "list_supported_forms", "mock_submit_return", "validate_return"],
    );
  });

  it("accepts test identifiers and keeps a submission for the acknowledgement call within a session", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    const sid = init.headers.get("mcp-session-id")!;
    expect(sid).toBeTruthy();
    const inSession = async (name: string, args: Record<string, unknown>) => {
      const res = await handleMcpRequest(new Request(URL_, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }) }));
      const j = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: j.result.isError === true, body: JSON.parse(j.result.content[0]!.text) as Record<string, any> };
    };
    const v = await inSession("validate_return", { formType: "941", data: base941() });
    expect(v.isError).toBe(false);
    const s = await inSession("mock_submit_return", { formType: "941", data: base941() });
    expect(s.body.submissionId).toMatch(/^\d{13}[0-9a-z]{7}$/);
    const a = await inSession("get_acknowledgement", { submissionId: s.body.submissionId });
    expect(a.body.mock).toBe(true);
    expect(["Accepted", "Rejected"]).toContain(a.body.status);
  });

  it("returns the acknowledgement when the session's record is not in memory (another instance or session)", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    const sid = init.headers.get("mcp-session-id")!;
    const s = await rpc(handleMcpRequest, "mock_submit_return", { formType: "941", data: { ...base941(), taxYear: 2031, quarter: 3 } }, sid);
    const same = await rpc(handleMcpRequest, "get_acknowledgement", { submissionId: s.body.submissionId }, sid);
    expect(same.body.status).toBe("Accepted");
    expect(same.body.messageId).toBeDefined(); // full record: unchanged behavior
    expect(same.body.note).toBeUndefined();
    vi.resetModules();
    const fresh = await import("../src/http.js"); // new module instance = new empty session store, like another serverless instance
    const a = await rpc(fresh.handleMcpRequest, "get_acknowledgement", { submissionId: s.body.submissionId }, sid);
    expect(a.isError).toBe(false);
    expect(a.body).toMatchObject({ mock: true, status: "Accepted", kind: "Acknowledgement", submissionId: s.body.submissionId });
    expect(a.body.notice).toContain("Sandbox");
    const edited = s.body.submissionId.slice(0, 19) + (s.body.submissionId[19] === "x" ? "y" : "x");
    const bad = await rpc(fresh.handleMcpRequest, "get_acknowledgement", { submissionId: edited }, sid);
    expect(bad.isError).toBe(true);
  });

  it("recovers all four concurrent submissions on a new server with an empty session store", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    const sid = init.headers.get("mcp-session-id")!;
    expect(sid).toBeTruthy();
    const submissions = await Promise.all([1, 2, 3, 4].map((quarter) =>
      rpc(handleMcpRequest, "mock_submit_return", { formType: "941", data: { ...base941(), quarter } }, sid, quarter + 1)
    ));
    const ids = submissions.map(({ isError, body }) => {
      expect(isError).toBe(false);
      expect(body.submissionId).toMatch(/^\d{13}[0-9a-z]{7}$/);
      return body.submissionId;
    });
    expect(new Set(ids).size).toBe(4);
    const fresh = createMcpHandler(new SessionStore());
    const acks = await Promise.all(ids.map((submissionId, i) =>
      rpc(fresh, "get_acknowledgement", { submissionId }, sid, i + 6)
    ));
    acks.forEach(({ isError, body }, i) => {
      expect(isError).toBe(false);
      expect(body).toMatchObject({ mock: true, kind: "Acknowledgement", status: "Accepted", submissionId: ids[i] });
    });
  });

  it("explains a missing submission in hosted terms", async () => {
    const a = await call("get_acknowledgement", { submissionId: "00000020263359999999" });
    expect(a.isError).toBe(true);
    expect(a.body.error).toContain("npx -y mcp-efile-mock");
    expect(a.body.error).toContain("session");
  });

  it("refuses a real-looking SSN without echoing it", async () => {
    const data = { ...base941(), note: "employee 123-45-6789" };
    const r = await call("validate_return", { formType: "941", data });
    expect(r.isError).toBe(true);
    expect(r.body.kind).toBe("ssn");
    expect(JSON.stringify(r.body)).not.toContain("123-45-6789");
  });

  it("rejects non-POST, oversized and batch requests", async () => {
    expect((await handleMcpRequest(new Request(URL_, { method: "GET" }))).status).toBe(405);
    expect((await handleMcpRequest(new Request(URL_, { method: "OPTIONS" }))).status).toBe(204);
    expect((await post("x".repeat(MAX_BODY_BYTES + 1))).status).toBe(413);
    expect((await post([{ jsonrpc: "2.0", id: 1, method: "tools/list" }])).status).toBe(400);
    expect((await post("{not json")).status).toBe(400);
  });
});

describe("hosted identifier guard", () => {
  it.each([
    ["000-00-0000"], ["00-0000000"], ["00-3000001"], ["000000000"], ["111-11-1111"], ["99-9999999"], ["2027-04-15"], ["00000020263350000001"],
  ])("allows test value %s", (v) => expect(findRealIdentifier({ v })).toBeUndefined());
  it.each([
    ["123-45-6789", "ssn"], ["12-3456789", "ein"], ["123456789", "nine_digit_number"], ["021000021", "nine_digit_number"],
  ])("refuses %s", (v, kind) => expect(findRealIdentifier({ v })?.kind).toBe(kind));
  it("never treats amounts as identifiers", () => {
    expect(findRealIdentifier({ wages: 123456789, tax: "123456789.00", total: 987654321 })).toBeUndefined();
    expect(findRealIdentifier({ ssn: 123456789 })?.kind).toBe("nine_digit_number");
  });
  it("refuses a real-looking bank account under an account key", () => {
    expect(findRealIdentifier({ bank: { routing: "000000000", account: "4402187730" } })?.kind).toBe("bank_account");
    expect(findRealIdentifier({ bank: { routing: "000000000", account: "0000" } })).toBeUndefined();
  });
});

describe("CL-198 extension labels", () => {
  it("labels 4868 results and acknowledgements as mock with no extension obtained", async () => {
    const { base4868 } = await import("./fixtures.js");
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    const sid = init.headers.get("mcp-session-id")!;
    const inSession = async (name: string, args: Record<string, unknown>) => {
      const res = await handleMcpRequest(new Request(URL_, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Session-Id": sid }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }) }));
      const j = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: j.result.isError === true, body: JSON.parse(j.result.content[0]!.text) as Record<string, any> };
    };
    const v = await inSession("validate_return", { formType: "4868", data: base4868() });
    expect(v.body.extensionNotice).toBe("Sandbox: nothing was filed with the IRS and no extension was obtained.");
    const s = await inSession("mock_submit_return", { formType: "4868", data: base4868() });
    expect(s.body.extensionNotice).toContain("no extension was obtained");
    const a = await inSession("get_acknowledgement", { submissionId: s.body.submissionId });
    expect(a.body.extensionNotice).toContain("no extension was obtained");
    const n = await inSession("validate_return", { formType: "941", data: base941() });
    expect(n.body.extensionNotice).toBeUndefined();
  });
  it("prefixes every tool description with the mock label", async () => {
    const res = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const j = (await res.json()) as any;
    for (const t of j.result.tools) expect(t.description.startsWith("Sandbox: test data only; nothing is sent to the IRS.")).toBe(true);
  });
});

describe("hosted mock never writes request contents to logs", () => {
  it("prints nothing to the console for successful, malformed, invalid or refused requests", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const marker = "SENTINEL-7781-not-for-logs";
    try {
      await post(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${marker}"`);
      await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "validate_return", arguments: { formType: "941", data: { [marker]: marker } } } });
      await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: marker, arguments: {} } });
      await post({ jsonrpc: "2.0", id: 4, method: marker, params: { x: marker } });
      await post({ id: 5, nonsense: marker });
      await post({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "validate_return", arguments: { formType: "941", data: { note: `${marker} 123-45-6789` } } } });
      await post({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "get_acknowledgement", arguments: { submissionId: marker } } });
      // Successful calls too (CL-198 addendum 3): the full happy path must print nothing.
      const { base4868 } = await import("./fixtures.js");
      await post({ jsonrpc: "2.0", id: 8, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: marker, version: "1" } } });
      await post({ jsonrpc: "2.0", id: 9, method: "tools/list" });
      await call("list_supported_forms", {});
      for (const [ft, data] of [["941", base941()], ["4868", base4868()]] as const) {
        const v = await call("validate_return", { formType: ft, data });
        expect(v.isError).toBe(false);
        const b = await call("build_return_xml", { formType: ft, data });
        expect(b.isError).toBe(false);
        const sub = await call("mock_submit_return", { formType: ft, data });
        expect(sub.body.submissionId).toMatch(/^\d{13}[0-9a-z]{7}$/);
        await call("get_acknowledgement", { submissionId: sub.body.submissionId });
        await call("get_acknowledgement", { submissionId: sub.body.submissionId, format: "xml" });
      }
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
  it("answers a malformed body with a fixed error that does not echo the input", async () => {
    const res = await post('{"secret":"SENTINEL-echo-check"');
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("SENTINEL-echo-check");
  });
});
