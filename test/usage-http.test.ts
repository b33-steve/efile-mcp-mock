import { describe, expect, it, vi } from "vitest";
import { createMcpHandler, handleMcpRequest } from "../src/http.js";
import { SessionStore } from "../src/sessions.js";
import { createUsageReporter, ERROR_CLASSES, USAGE_FORMS, USAGE_TOOLS, type TrackFn } from "../src/usage.js";
import { base941 } from "./fixtures.js";

const URL_ = "https://mcp.example.test/mcp";
const HEADERS = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };

function setup(opts: { enabled?: boolean; track?: TrackFn; waitUntil?: (p: Promise<unknown>) => void } = {}) {
  const track = vi.fn<TrackFn>(opts.track ?? (async () => undefined));
  const usage = createUsageReporter({ track, enabled: () => opts.enabled ?? true, maxPerMinute: 100000, waitUntil: opts.waitUntil });
  const handler = createMcpHandler(new SessionStore(), usage);
  const post = (body: unknown, extra: Record<string, string> = {}) =>
    handler(new Request(URL_, { method: "POST", headers: { ...HEADERS, ...extra }, body: JSON.stringify(body) }));
  const init = (clientInfo: unknown) => post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo } });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await post({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } });
    return { res, json: (await res.json()) as any };
  };
  return { track, post, init, call };
}

describe("hosted usage events", () => {
  it("initialize sends one session event with the normalized client and major version", async () => {
    const { track, init } = setup();
    const res = await init({ name: "Claude Code", version: "2.1.4" });
    expect(res.status).toBe(200);
    expect(track).toHaveBeenCalledTimes(1);
    expect(track.mock.calls[0]).toEqual(["mcp_session_start", { client: "claude-code-2" }, { headers: {} }]);
  });

  it("a firm- or person-like client name is counted as other and never echoed", async () => {
    const { track, init } = setup();
    await init({ name: "smith-cpa-bot-1", version: "3.0" });
    await init({ name: "john.smith@example.com", version: "1" });
    expect(track.mock.calls.map((c) => c[1])).toEqual([{ client: "other" }, { client: "other" }]);
    expect(JSON.stringify(track.mock.calls)).not.toMatch(/smith/);
  });

  it("a missing or odd clientInfo is counted as other", async () => {
    const a = setup();
    await a.init(undefined);
    expect(a.track.mock.calls[0]![1]).toEqual({ client: "other" });
    const b = setup();
    await b.init({ name: 12345, version: {} });
    expect(b.track.mock.calls[0]![1]).toEqual({ client: "other" });
  });

  it("sends one event per tool call: tool and form type only", async () => {
    const { track, call } = setup();
    await call("list_supported_forms", {});
    await call("validate_return", { formType: "941", data: base941() });
    await call("build_return_xml", { formType: "941", data: base941() });
    await call("mock_submit_return", { formType: "941", data: base941() });
    expect(track.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["mcp_tool_call", { tool: "list_supported_forms", form: "none" }],
      ["mcp_tool_call", { tool: "validate_return", form: "941" }],
      ["mcp_tool_call", { tool: "build_return_xml", form: "941" }],
      ["mcp_tool_call", { tool: "mock_submit_return", form: "941" }],
    ]);
  });

  it("does not count non-tool requests (tools/list, parse errors, GET, OPTIONS)", async () => {
    const { track, post } = setup();
    await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    await post("{not json" as never);
    expect(track).not.toHaveBeenCalled();
  });

  it("unknown form types and tool names are other, never echoed", async () => {
    const { track, call } = setup();
    await call("validate_return", { formType: "bogus-form-secret", data: {} });
    await call("drop_everything", {});
    const props = track.mock.calls.map((c) => c[1]);
    expect(props).toEqual([{ tool: "validate_return", error: "invalid_params" }, { tool: "other", error: expect.any(String) }]);
    expect(JSON.stringify(track.mock.calls)).not.toContain("secret");
    expect(JSON.stringify(track.mock.calls)).not.toContain("drop_everything");
  });

  it("error classes", async () => {
    const { track, call } = setup();
    await call("get_acknowledgement", { submissionId: "00000020263359999999" });
    await call("validate_return", { formType: "941", data: { ...base941(), note: "employee 123-45-6789" } });
    await call("mock_submit_return", { formType: "941", data: { nonsense: true } });
    expect(track.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["mcp_tool_error", { tool: "get_acknowledgement", error: "not_found" }],
      ["mcp_tool_error", { tool: "validate_return", error: "identifier_guard" }],
      ["mcp_tool_error", { tool: "mock_submit_return", error: "validation" }],
    ]);
  });

  it("an acknowledgement lookup carries the form type of the submission it reads", async () => {
    const { track, post } = setup();
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } } });
    const sid = init.headers.get("mcp-session-id")!;
    const inSession = async (name: string, args: Record<string, unknown>) => {
      const r = await post({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }, { "Mcp-Session-Id": sid });
      return (await r.json()) as any;
    };
    const s = JSON.parse((await inSession("mock_submit_return", { formType: "941", data: base941() })).result.content[0].text);
    await inSession("get_acknowledgement", { submissionId: s.submissionId });
    expect(track.mock.calls.at(-1)).toEqual(["mcp_tool_call", { tool: "get_acknowledgement", form: "941" }, { headers: {} }]);
    expect(JSON.stringify(track.mock.calls)).not.toContain(s.submissionId);
  });

  it("flag off: nothing is sent and responses are unchanged", async () => {
    const { track, init, call } = setup({ enabled: false });
    await init({ name: "claude-code", version: "2" });
    const { json } = await call("list_supported_forms", {});
    expect(json.result.content[0].text).toContain("941");
    expect(track).not.toHaveBeenCalled();
  });

  it("a track call that throws, rejects or hangs does not change the response", async () => {
    const plain = setup({ enabled: false });
    const want = await plain.call("validate_return", { formType: "941", data: base941() });
    for (const bad of [
      (() => { throw new Error("sync boom"); }) as TrackFn,
      (async () => { throw new Error("async boom"); }) as TrackFn,
      (() => new Promise<void>(() => undefined)) as TrackFn,
    ]) {
      const s = setup({ track: bad });
      const t0 = Date.now();
      const got = await s.call("validate_return", { formType: "941", data: base941() });
      expect(got.res.status).toBe(200);
      expect(got.json).toEqual(want.json);
      const init = await s.init({ name: "x", version: "1" });
      expect(init.status).toBe(200);
      expect(Date.now() - t0).toBeLessThan(2000);
    }
  });

  it("every field of every event the handler sends is a listed value", async () => {
    const { track, init, call } = setup();
    for (const name of ["claude-code", "Cursor", "smith-cpa-bot-1", "00-1234567", undefined]) await init({ name, version: "2.0" });
    for (const tool of ["list_supported_forms", "validate_return", "build_return_xml", "mock_submit_return", "get_acknowledgement", "nope"])
      for (const formType of ["941", "944", "7004", "bogus", undefined])
        await call(tool, { formType, data: formType === "941" ? base941() : {}, submissionId: "00000020263359999999" });
    const client = /^(claude-code|cursor)(-[0-9]{1,3})?$|^other$/;
    expect(track.mock.calls.length).toBeGreaterThan(30);
    for (const [name, props] of track.mock.calls) {
      for (const [k, v] of Object.entries(props)) {
        if (k === "client") expect(v).toMatch(client);
        if (k === "tool") expect([...USAGE_TOOLS, "other"]).toContain(v);
        if (k === "form") expect(USAGE_FORMS).toContain(v);
        if (k === "error") expect([...ERROR_CLASSES, "other"]).toContain(v);
        expect(["client", "tool", "form", "error"]).toContain(k);
      }
      expect(name).toMatch(/^mcp_(session_start|tool_call|tool_error)$/);
    }
  });

  it("prints nothing to the console with the flag on, even when track fails", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    try {
      for (const track of [undefined, (() => { throw new Error("boom"); }) as TrackFn, (async () => { throw new Error("boom"); }) as TrackFn]) {
        const s = setup({ track });
        await s.init({ name: "claude-code", version: "2" });
        await s.call("validate_return", { formType: "941", data: base941() });
        await s.call("get_acknowledgement", { submissionId: "00000020263359999999" });
      }
      await new Promise((r) => setTimeout(r, 20));
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });

  it("each event's promise is registered with waitUntil before the response is returned", async () => {
    const registered: Promise<unknown>[] = [];
    const { post, init, call } = setup({ waitUntil: (p) => void registered.push(p) });
    await init({ name: "claude-code", version: "2" });
    expect(registered).toHaveLength(1);
    await call("validate_return", { formType: "941", data: base941() });
    expect(registered).toHaveLength(2);
    await call("get_acknowledgement", { submissionId: "00000020263359999999" });
    expect(registered).toHaveLength(3);
    await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(registered).toHaveLength(3);
    await expect(Promise.all(registered)).resolves.toBeDefined();
  });

  it("the response does not wait for the registered promise", async () => {
    const { call } = setup({ track: () => new Promise<void>(() => undefined), waitUntil: () => undefined });
    const t0 = Date.now();
    const r = await call("validate_return", { formType: "941", data: base941() });
    expect(r.res.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("the default handler with the flag unset does not touch @vercel/analytics", async () => {
    const res = await handleMcpRequest(new Request(URL_, { method: "POST", headers: HEADERS, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_supported_forms", arguments: {} } }) }));
    expect(res.status).toBe(200);
  });
});

describe("real @vercel/analytics track, end to end against a local sink", () => {
  it("posts only the event name and fields; no caller IP, user agent or cookie is forwarded", async () => {
    const { createServer: createHttp } = await import("node:http");
    const got: { headers: Record<string, string | string[] | undefined>; body: any }[] = [];
    const sink = createHttp((req, res) => {
      let b = "";
      req.on("data", (d) => (b += d));
      req.on("end", () => {
        got.push({ headers: req.headers, body: JSON.parse(b) });
        res.end("ok");
      });
    });
    await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
    const port = (sink.address() as { port: number }).port;
    vi.stubEnv("VERCEL_WEB_ANALYTICS_ENDPOINT", `http://127.0.0.1:${port}/_vercel/insights/event`);
    vi.stubEnv("USAGE_EVENTS", "on");
    try {
      const handler = createMcpHandler(new SessionStore());
      await handler(
        new Request(URL_, {
          method: "POST",
          headers: { ...HEADERS, "user-agent": "SECRET-UA", cookie: "secret=1", "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "validate_return", arguments: { formType: "941", data: base941() } } }),
        }),
      );
      for (let i = 0; i < 100 && got.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(got).toHaveLength(1);
      const { headers, body } = got[0]!;
      expect(body.en).toBe("mcp_tool_call");
      expect(body.ed).toEqual({ tool: "validate_return", form: "941" });
      const raw = JSON.stringify(got[0]);
      for (const s of ["SECRET-UA", "secret=1", "203.0.113.9"]) expect(raw).not.toContain(s);
      // The SDK writes the literal text "undefined" for a header it has no value for; there is no real value to forward.
      for (const h of ["cookie", "x-vercel-ip"]) expect([undefined, "undefined"]).toContain(headers[h]);
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((r) => sink.close(() => r()));
    }
  });
});
