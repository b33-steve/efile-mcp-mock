import { describe, expect, it, vi, afterEach } from "vitest";
import {
  ALLOWED_FIELDS,
  ERROR_CLASSES,
  USAGE_TOOLS,
  USAGE_FORMS,
  normalizeClient,
  classifyResponse,
  buildToolEvent,
  usageEnabled,
  createUsageReporter,
  type TrackFn,
} from "../src/usage.js";

const EIN = /(^|[^0-9])\d{2}-?\d{7}([^0-9]|$)/;
const SSN = /(^|[^0-9])\d{3}-?\d{2}-?\d{4}([^0-9]|$)/;
const ROUTING = /(^|[^0-9])\d{9}([^0-9]|$)/;
const idShaped = (s: string) => EIN.test(s) || SSN.test(s) || ROUTING.test(s);

afterEach(() => vi.unstubAllEnvs());

describe("normalizeClient", () => {
  it.each([
    ["claude-code", "2.1.4", "claude-code-2"],
    ["Claude Code", "2.0.0", "claude-code-2"],
    ["Visual Studio Code", "1.99.0", "visual-studio-code-1"],
    ["cursor", undefined, "cursor"],
    ["mcp-inspector", "0.14.1", "mcp-inspector-0"],
    ["  ChatGPT/Connector_v1 ", "v3.2", "chatgpt-connector-v1-3"],
  ])("%s %s -> %s", (n, v, want) => expect(normalizeClient(n, v)).toBe(want));

  it.each([undefined, null, 42, {}, [], "", "   ", "!!!", "é日本語", "-"])("unknown input %j -> other", (n) => expect(normalizeClient(n, "1.0")).toBe("other"));

  it("uses only [a-z0-9-] and at most 40 characters", () => {
    const out = normalizeClient("A".repeat(200) + " Client!", "9.9");
    expect(out).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.startsWith("-") || out.endsWith("-")).toBe(false);
  });

  it("drops a version that is not a short major number", () => {
    expect(normalizeClient("tool", "20250101")).toBe("tool");
    expect(normalizeClient("tool", "1234.5")).toBe("tool");
    expect(normalizeClient("tool", "abc")).toBe("tool");
    expect(normalizeClient("tool", 7)).toBe("tool");
  });

  it("maps names carrying many digits to other (they could be identifiers)", () => {
    for (const n of ["00-1234567", "123-45-6789", "021000021", "client 1234", "a1b2c3d4"]) expect(normalizeClient(n, "1")).toBe("other");
  });

  it("never yields an EIN, SSN or routing-number shape, whatever the client sends", () => {
    const names = ["00-1234567", "123456789", "12-3456789", "123-45-6789", "x-123-45", "ab123", "a1-2b-3c", "9".repeat(30), "1-2-3-4-5-6-7-8-9", "tool 1 2 3 4"];
    for (const n of names) for (const v of ["1", "12", "123", "1234", "123456789", "1.2.3", "00-1234567"]) {
      const out = normalizeClient(n, v);
      expect(idShaped(out), `${n} ${v} -> ${out}`).toBe(false);
      expect(out.replace(/[^0-9]/g, "").length).toBeLessThanOrEqual(6);
    }
  });
});

describe("classifyResponse", () => {
  const rpc = (o: unknown) => JSON.stringify(o);
  const toolErr = (text: string) => rpc({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text }] } });
  it("returns null for success", () => expect(classifyResponse(200, rpc({ result: { content: [{ type: "text", text: "{}" }] } }))).toBeNull());
  it("500 is internal", () => expect(classifyResponse(500, rpc({ error: { code: -32603 } }))).toBe("internal"));
  it("JSON-RPC errors", () => {
    expect(classifyResponse(200, rpc({ error: { code: -32602, message: "x" } }))).toBe("invalid_params");
    expect(classifyResponse(200, rpc({ error: { code: -32601, message: "x" } }))).toBe("rpc_error");
  });
  it("tool errors", () => {
    expect(classifyResponse(200, toolErr("MCP error -32602: Input validation error: bad"))).toBe("invalid_params");
    expect(classifyResponse(200, toolErr(JSON.stringify({ error: "Unknown submissionId 123" })))).toBe("not_found");
    expect(classifyResponse(200, toolErr(JSON.stringify({ submitted: false, validation: {} })))).toBe("validation");
    expect(classifyResponse(200, toolErr(JSON.stringify({ xml: null, validation: {} })))).toBe("validation");
    expect(classifyResponse(200, toolErr("something else"))).toBe("tool_error");
  });
  it("unparseable body is not classified from its contents", () => expect(classifyResponse(200, "not json")).toBeNull());
  it("only ever returns a closed-list value", () => {
    for (const body of [toolErr("zzz"), rpc({ error: {} }), toolErr(JSON.stringify({ error: "other" }))]) {
      const c = classifyResponse(200, body);
      if (c !== null) expect(ERROR_CLASSES).toContain(c);
    }
  });
});

describe("event schema", () => {
  it("documents the exact allowed fields", () => {
    expect(ALLOWED_FIELDS).toEqual({
      mcp_session_start: ["client"],
      mcp_tool_call: ["tool", "form"],
      mcp_tool_error: ["tool", "error"],
    });
    // Vercel Pro allows 2 custom properties per event.
    for (const f of Object.values(ALLOWED_FIELDS)) expect(f.length).toBeLessThanOrEqual(2);
  });

  it("success event has only tool and form", () => {
    expect(buildToolEvent({ tool: "validate_return", form: "941", error: null })).toEqual({ name: "mcp_tool_call", props: { tool: "validate_return", form: "941" } });
  });
  it("error event has only tool and error", () => {
    expect(buildToolEvent({ tool: "get_acknowledgement", form: "none", error: "not_found" })).toEqual({ name: "mcp_tool_error", props: { tool: "get_acknowledgement", error: "not_found" } });
  });
  it("rebuilds every value from closed lists; anything else becomes other", () => {
    const e = buildToolEvent({ tool: "drop table; 123-45-6789", form: "<xml>00-1234567</xml>", error: null } as never);
    expect(e).toEqual({ name: "mcp_tool_call", props: { tool: "other", form: "other" } });
    const e2 = buildToolEvent({ tool: "validate_return", form: "941", error: "secret text" } as never);
    expect(e2.props.error).toBe("other");
  });
  it("ignores extra input fields entirely", () => {
    const e = buildToolEvent({ tool: "validate_return", form: "941", error: null, xml: "<a/>", ip: "1.2.3.4", sessionId: "s", userAgent: "ua" } as never);
    expect(Object.keys(e.props).sort()).toEqual(["form", "tool"]);
  });
  it("closed lists cover the five tools and the forms", () => {
    expect([...USAGE_TOOLS].sort()).toEqual(["build_return_xml", "get_acknowledgement", "list_supported_forms", "mock_submit_return", "validate_return"]);
    for (const f of ["941", "941-X", "944", "4868", "7004", "none", "other"]) expect(USAGE_FORMS).toContain(f);
  });
});

describe("usageEnabled", () => {
  it("only the exact value on enables", () => {
    expect(usageEnabled({})).toBe(false);
    for (const v of ["", "ON", "On", "1", "true", "yes", " on", "on ", "off", "onn"]) expect(usageEnabled({ USAGE_EVENTS: v }), v).toBe(false);
    expect(usageEnabled({ USAGE_EVENTS: "on" })).toBe(true);
  });
  it("defaults to reading process.env at call time", async () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track });
    r.sessionStart("claude-code-2");
    expect(track).not.toHaveBeenCalled();
    vi.stubEnv("USAGE_EVENTS", "on");
    r.sessionStart("claude-code-2");
    expect(track).toHaveBeenCalledTimes(1);
  });
});

describe("reporter", () => {
  const on = () => true;
  it("flag off sends nothing", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: () => false });
    r.sessionStart("x");
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    expect(track).not.toHaveBeenCalled();
  });
  it("sends one event per call with empty headers (no IP, user agent or cookie is forwarded)", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: on });
    r.sessionStart("claude-code-2");
    r.toolCall({ tool: "mock_submit_return", form: "944", error: null });
    expect(track).toHaveBeenCalledTimes(2);
    expect(track.mock.calls[0]).toEqual(["mcp_session_start", { client: "claude-code-2" }, { headers: {} }]);
    expect(track.mock.calls[1]).toEqual(["mcp_tool_call", { tool: "mock_submit_return", form: "944" }, { headers: {} }]);
  });
  it("re-validates the client value before sending", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    createUsageReporter({ track, enabled: on }).sessionStart("Has Spaces 123-45-6789");
    expect(track.mock.calls[0]![1]).toEqual({ client: "other" });
  });
  it("a synchronous throw from track does not escape", () => {
    const track = vi.fn<TrackFn>(() => {
      throw new Error("boom 123-45-6789");
    });
    const r = createUsageReporter({ track, enabled: on });
    expect(() => r.sessionStart("a")).not.toThrow();
    expect(() => r.toolCall({ tool: "validate_return", form: "941", error: null })).not.toThrow();
  });
  it("a rejected track promise is swallowed (no unhandled rejection)", async () => {
    const seen: unknown[] = [];
    const h = (e: unknown) => seen.push(e);
    process.on("unhandledRejection", h);
    const r = createUsageReporter({ track: async () => Promise.reject(new Error("nope")), enabled: on });
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    await new Promise((res) => setTimeout(res, 30));
    process.off("unhandledRejection", h);
    expect(seen).toEqual([]);
  });
  it("never waits on a track call that hangs", async () => {
    const r = createUsageReporter({ track: () => new Promise<void>(() => undefined), enabled: on, timeoutMs: 20 });
    const t0 = Date.now();
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    expect(Date.now() - t0).toBeLessThan(15);
  });
  it("caps events per minute per instance", () => {
    let now = 0;
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: on, maxPerMinute: 3, now: () => now });
    for (let i = 0; i < 10; i++) r.toolCall({ tool: "validate_return", form: "941", error: null });
    expect(track).toHaveBeenCalledTimes(3);
    now = 61_000;
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    expect(track).toHaveBeenCalledTimes(4);
  });
  it("a missing @vercel/analytics module is swallowed", async () => {
    const r = createUsageReporter({ enabled: on, load: async () => Promise.reject(new Error("no module")) });
    expect(() => r.sessionStart("a")).not.toThrow();
    await new Promise((res) => setTimeout(res, 20));
  });
  it("payload scan: no payload sent contains an EIN, SSN or routing number shape", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const hostile = ["00-1234567", "123-45-6789", "021000021", "12-3456789", "claude-code 2", "a".repeat(100), "9".repeat(40)];
    const all = createUsageReporter({ track, enabled: on, maxPerMinute: 100000 });
    for (const tool of [...USAGE_TOOLS, "00-1234567"]) for (const form of [...USAGE_FORMS, "123-45-6789", "021000021"]) for (const error of [null, ...ERROR_CLASSES, "021000021"])
      all.toolCall({ tool, form, error } as never);
    for (const c of hostile) all.sessionStart(normalizeClient(c, "123456789"));
    expect(track.mock.calls.length).toBeGreaterThan(100);
    for (const [name, props, opts] of track.mock.calls) {
      const s = JSON.stringify([name, props, opts]);
      expect(idShaped(s), s).toBe(false);
      expect(Object.keys(props!).every((k) => ["client", "tool", "form", "error"].includes(k))).toBe(true);
      expect(Object.values(props!).every((v) => typeof v === "string")).toBe(true);
    }
  });
});
