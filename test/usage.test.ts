import { describe, expect, it, vi, afterEach } from "vitest";
import {
  ALLOWED_FIELDS,
  ERROR_CLASSES,
  KNOWN_CLIENTS,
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

describe("normalizeClient (allow-list)", () => {
  it("lists exactly the approved product names", () => {
    expect(Object.keys(KNOWN_CLIENTS).sort()).toEqual(
      ["claude-ai", "claude-code", "claude-desktop", "cline", "chatgpt", "codex", "continue", "cursor", "gemini-cli", "vscode", "windsurf", "zed"].sort(),
    );
    for (const k of Object.keys(KNOWN_CLIENTS)) expect(k).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it.each([
    ["claude-code", "2.1.4", "claude-code-2"],
    ["Claude Code", "2.0.0", "claude-code-2"],
    ["claude-ai", "0.1.0", "claude-ai-0"],
    ["Claude Desktop", "1.5.0", "claude-desktop-1"],
    ["Visual Studio Code", "1.99.0", "vscode-1"],
    ["Visual Studio Code - Insiders", "1.100.0", "vscode-1"],
    ["cursor-vscode", "0.45.1", "cursor-0"],
    ["cursor", undefined, "cursor"],
    ["windsurf-client", "1.2", "windsurf-1"],
    ["openai-mcp", "1.0.0", "chatgpt-1"],
    ["codex-mcp-client", "0.30.0", "codex-0"],
    ["gemini-cli", "0.1.5", "gemini-cli-0"],
    ["Zed", "0.170.0", "zed-0"],
    ["Cline", "3.2.1", "cline-3"],
    ["continue", "v1.0", "continue-1"],
  ])("%s %s -> %s", (n, v, want) => expect(normalizeClient(n, v)).toBe(want));

  it.each(["smith-cpa-bot-1", "Smith CPA Bot", "john.smith@example.com", "acme-payroll-agent", "my-firm-mcp", "mcp-inspector", "test-client", "t", "x"])(
    "a firm- or person-like or unlisted name %j -> other",
    (n) => expect(normalizeClient(n, "1.0")).toBe("other"),
  );

  it.each([undefined, null, 42, {}, [], "", "   ", "!!!", "é日本語", "-"])("unknown input %j -> other", (n) => expect(normalizeClient(n, "1.0")).toBe("other"));

  it("a listed name followed by extra text reports only the listed product, never the extra text", () => {
    expect(normalizeClient("cursor-smith-cpa-bot", "1")).toBe("cursor-1");
    expect(normalizeClient("claude-code-for-smith-llp", "2.0")).toBe("claude-code-2");
  });

  it("a name that merely contains a product name is other", () => {
    for (const n of ["not-cursor", "mycursor", "zedd", "continued", "smith-claude-code"]) expect(normalizeClient(n, "1")).toBe("other");
  });

  it("keeps only a 1 to 3 digit major version", () => {
    expect(normalizeClient("cursor", "20250101")).toBe("cursor");
    expect(normalizeClient("cursor", "1234.5")).toBe("cursor");
    expect(normalizeClient("cursor", "abc")).toBe("cursor");
    expect(normalizeClient("cursor", 7)).toBe("cursor");
    expect(normalizeClient("cursor", "00-1234567")).toBe("cursor");
  });

  it("output is always a listed product (optionally with -major) or other", () => {
    const re = new RegExp(`^(${Object.keys(KNOWN_CLIENTS).join("|")})(-[0-9]{1,3})?$`);
    const names = ["00-1234567", "123-45-6789", "021000021", "claude code", "a".repeat(200), "smith-cpa-bot-1", ...Object.values(KNOWN_CLIENTS).flat()];
    for (const n of names) for (const v of ["1", "12", "123", "1234", "123456789", "1.2.3", "00-1234567", undefined]) {
      const out = normalizeClient(n, v);
      expect(out === "other" || re.test(out), `${n} ${v} -> ${out}`).toBe(true);
      expect(idShaped(out)).toBe(false);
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
    const r = createUsageReporter({ track, enabled: on });
    r.sessionStart("Has Spaces 123-45-6789");
    r.sessionStart("smith-cpa-bot-1");
    r.sessionStart("claude-code-2");
    r.sessionStart("claude-code-2-smith");
    expect(track.mock.calls.map((c) => c[1])).toEqual([{ client: "other" }, { client: "other" }, { client: "claude-code-2" }, { client: "other" }]);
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
    const hostile = ["00-1234567", "123-45-6789", "021000021", "12-3456789", "claude-code 2", "smith-cpa-bot-1", "a".repeat(100), "9".repeat(40)];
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

describe("every event field takes only its listed values", () => {
  it("tool, form, error and client are each one of the listed values", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: () => true, maxPerMinute: 1_000_000 });
    const junk = ["", "x", "00-1234567", "123-45-6789", "smith-cpa-bot-1", "VALIDATE_RETURN", "<xml/>", "941 ", "9411", null, undefined, 7, {}];
    for (const tool of [...USAGE_TOOLS, ...junk]) for (const form of [...USAGE_FORMS, ...junk]) for (const error of [null, ...ERROR_CLASSES, ...junk.filter((j) => j !== null && j !== undefined)])
      r.toolCall({ tool, form, error } as never);
    for (const c of [...Object.keys(KNOWN_CLIENTS), ...junk, "claude-code-2", "claude-code-2000", "cursor-0"]) r.sessionStart(c as never);
    const client = new RegExp(`^(${Object.keys(KNOWN_CLIENTS).join("|")})(-[0-9]{1,3})?$`);
    const allowed: Record<string, (v: string) => boolean> = {
      tool: (v) => v === "other" || (USAGE_TOOLS as readonly string[]).includes(v),
      form: (v) => USAGE_FORMS.includes(v),
      error: (v) => v === "other" || (ERROR_CLASSES as readonly string[]).includes(v),
      client: (v) => v === "other" || client.test(v),
    };
    let seen = 0;
    for (const [name, props, opts] of track.mock.calls) {
      seen++;
      expect(Object.keys(ALLOWED_FIELDS)).toContain(name);
      expect(Object.keys(props).sort()).toEqual([...ALLOWED_FIELDS[name as keyof typeof ALLOWED_FIELDS]].sort());
      for (const [k, v] of Object.entries(props)) expect(allowed[k]!(v), `${name}.${k}=${JSON.stringify(v)}`).toBe(true);
      expect(opts).toEqual({ headers: {} });
    }
    expect(seen).toBeGreaterThan(1000);
  });
});

describe("waitUntil: the send finishes after the response", () => {
  const on = () => true;
  const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const settled = async (p: Promise<unknown>) => (await Promise.race([p.then(() => true), tick(0).then(() => false)])) as boolean;

  it("hands one promise per event to waitUntil, synchronously, before any await in the caller", () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: on, waitUntil });
    r.sessionStart("claude-code-2");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    r.toolCall({ tool: "get_acknowledgement", form: "none", error: "not_found" });
    expect(waitUntil).toHaveBeenCalledTimes(3);
    for (const [p] of waitUntil.mock.calls) expect(typeof (p as Promise<unknown>).then).toBe("function");
  });

  it("the promise stays pending while track runs and settles when it finishes", async () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    let finish!: () => void;
    const track = vi.fn<TrackFn>(() => new Promise<void>((res) => (finish = res)));
    createUsageReporter({ track, enabled: on, waitUntil, timeoutMs: 5000 }).toolCall({ tool: "validate_return", form: "941", error: null });
    const p = waitUntil.mock.calls[0]![0];
    await tick(10);
    expect(await settled(p)).toBe(false);
    finish();
    expect(await settled(p)).toBe(true);
  });

  it("the promise includes loading the analytics module, not only the track call", async () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    let release!: (t: TrackFn) => void;
    const track = vi.fn<TrackFn>(async () => undefined);
    createUsageReporter({ enabled: on, waitUntil, timeoutMs: 5000, load: () => new Promise<TrackFn>((res) => (release = res)) }).sessionStart("cursor-0");
    await tick(10);
    expect(await settled(waitUntil.mock.calls[0]![0])).toBe(false);
    release(track);
    await waitUntil.mock.calls[0]![0];
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("keeps the timeout: a hanging track settles the promise after timeoutMs", async () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    createUsageReporter({ track: () => new Promise<void>(() => undefined), enabled: on, waitUntil, timeoutMs: 25 }).toolCall({ tool: "validate_return", form: "941", error: null });
    const t0 = Date.now();
    await waitUntil.mock.calls[0]![0];
    expect(Date.now() - t0).toBeGreaterThanOrEqual(20);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("the promise never rejects, whatever track or the loader does", async () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    createUsageReporter({ track: async () => { throw new Error("x"); }, enabled: on, waitUntil }).toolCall({ tool: "validate_return", form: "941", error: null });
    createUsageReporter({ track: () => { throw new Error("y"); }, enabled: on, waitUntil }).toolCall({ tool: "validate_return", form: "941", error: null });
    createUsageReporter({ enabled: on, waitUntil, load: async () => { throw new Error("z"); } }).sessionStart("cursor");
    expect(waitUntil).toHaveBeenCalledTimes(3);
    for (const [p] of waitUntil.mock.calls) await expect(p).resolves.toBeUndefined();
  });

  it("flag off: waitUntil is not called", () => {
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    const r = createUsageReporter({ track: async () => undefined, enabled: () => false, waitUntil });
    r.sessionStart("cursor");
    r.toolCall({ tool: "validate_return", form: "941", error: null });
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("a waitUntil that throws does not escape and the event is still sent", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    const r = createUsageReporter({ track, enabled: on, waitUntil: () => { throw new Error("no context"); } });
    expect(() => r.toolCall({ tool: "validate_return", form: "941", error: null })).not.toThrow();
    expect(track).toHaveBeenCalledTimes(1);
  });

  it("the default uses @vercel/functions waitUntil, which reads the Vercel request context", () => {
    const ctxWaitUntil = vi.fn();
    const sym = Symbol.for("@vercel/request-context");
    (globalThis as any)[sym] = { get: () => ({ waitUntil: ctxWaitUntil }) };
    try {
      createUsageReporter({ track: async () => undefined, enabled: on }).toolCall({ tool: "validate_return", form: "941", error: null });
      expect(ctxWaitUntil).toHaveBeenCalledTimes(1);
      expect(typeof ctxWaitUntil.mock.calls[0]![0].then).toBe("function");
    } finally {
      delete (globalThis as any)[sym];
    }
  });

  it("with no Vercel context (local, tests) the default is a harmless no-op", () => {
    const track = vi.fn<TrackFn>(async () => undefined);
    expect(() => createUsageReporter({ track, enabled: on }).toolCall({ tool: "validate_return", form: "941", error: null })).not.toThrow();
    expect(track).toHaveBeenCalledTimes(1);
  });
});
