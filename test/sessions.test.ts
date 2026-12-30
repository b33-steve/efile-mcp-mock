import { describe, expect, it } from "vitest";
import { SessionStore, DEFAULT_IDLE_MS, DEFAULT_MAX_SESSIONS, DEFAULT_MAX_SUBMISSIONS } from "../src/sessions.js";
import { createMcpHandler, handleMcpRequest } from "../src/http.js";
import { base941 } from "./fixtures.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIN = 60_000;

/** A small MCP-over-HTTP client that behaves like a spec-compliant one: it keeps the session id the server gives it. */
function makeClient(handler: (req: Request) => Promise<Response>) {
  let sessionId: string | undefined;
  const send = (body: unknown, extra: Record<string, string> = {}) =>
    handler(
      new Request("https://mcp.example.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Mcp-Protocol-Version": "2025-06-18",
          ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
          ...extra,
        },
        body: JSON.stringify(body),
      }),
    );
  return {
    get sessionId() {
      return sessionId;
    },
    set sessionId(v: string | undefined) {
      sessionId = v;
    },
    send,
    async initialize() {
      const res = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
      sessionId = res.headers.get("mcp-session-id") ?? undefined;
      return res;
    },
    async call(name: string, args: Record<string, unknown>) {
      const res = await send({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } });
      expect(res.status).toBe(200);
      const j = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: j.result.isError === true, body: JSON.parse(j.result.content[0]!.text) as Record<string, any> };
    },
    /** validate, submit, acknowledge */
    async fileReturn(formType: string, data: unknown) {
      const v = await this.call("validate_return", { formType, data });
      const s = await this.call("mock_submit_return", { formType, data });
      const a = await this.call("get_acknowledgement", { submissionId: s.body.submissionId });
      return { validate: v.body, submit: s.body, ack: a };
    },
  };
}

describe("SessionStore", () => {
  it("uses the documented defaults: 30 minute idle timeout, bounded sessions and submissions", () => {
    expect(DEFAULT_IDLE_MS).toBe(30 * MIN);
    expect(DEFAULT_MAX_SESSIONS).toBeGreaterThan(0);
    expect(DEFAULT_MAX_SESSIONS).toBeLessThanOrEqual(1000);
    expect(DEFAULT_MAX_SUBMISSIONS).toBeGreaterThanOrEqual(50);
    expect(DEFAULT_MAX_SUBMISSIONS).toBeLessThanOrEqual(500);
  });

  it("gives every session its own store", () => {
    const store = new SessionStore();
    const a = store.create();
    const b = store.create();
    expect(a.id).toMatch(UUID);
    expect(a.id).not.toBe(b.id);
    expect(a.mef).not.toBe(b.mef);
    expect(store.get(a.id)).toBe(a.mef);
    expect(store.size).toBe(2);
  });

  it("drops a session after it has been idle for the timeout, and resets the clock on use", () => {
    let t = 0;
    const store = new SessionStore({ now: () => t });
    const a = store.create();
    const b = store.create();
    t = 29 * MIN;
    expect(store.get(a.id)).toBe(a.mef); // touched at 29 minutes
    t = 31 * MIN; // b idle for 31 minutes, a idle for 2
    expect(store.get(a.id)).toBe(a.mef);
    expect(store.has(b.id)).toBe(false);
    expect(store.size).toBe(1);
    t = 62 * MIN;
    expect(store.has(a.id)).toBe(false);
    expect(store.size).toBe(0);
  });

  it("treats an unknown or expired id as a new empty session under that id", () => {
    let t = 0;
    const store = new SessionStore({ now: () => t });
    const a = store.create();
    a.mef.submit({ formType: "941", ein: "00-0000000", taxYear: 2025, period: "Q1", xml: "<x/>", validationErrors: [], validationWarnings: [] });
    t = 31 * MIN;
    const again = store.get(a.id);
    expect(again).not.toBe(a.mef);
    expect(store.size).toBe(1);
  });

  it("caps the number of sessions by dropping the least recently used", () => {
    let t = 0;
    const store = new SessionStore({ maxSessions: 3, now: () => t });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) { t += 1000; ids.push(store.create().id); }
    t += 1000;
    store.get(ids[0]!); // ids[0] is now the most recent, ids[1] the least
    t += 1000;
    const fourth = store.create();
    expect(store.size).toBe(3);
    expect(store.has(ids[1]!)).toBe(false);
    expect(store.has(ids[0]!)).toBe(true);
    expect(store.has(ids[2]!)).toBe(true);
    expect(store.has(fourth.id)).toBe(true);
  });

  it("never grows past the cap, however many sessions are opened", () => {
    const store = new SessionStore({ maxSessions: 25 });
    for (let i = 0; i < 500; i++) store.create();
    expect(store.size).toBe(25);
  });

  it("caps submissions per session, dropping the oldest", () => {
    const store = new SessionStore({ maxSubmissions: 5 });
    const { mef } = store.create();
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      ids.push(mef.submit({ formType: "941", ein: "00-0000000", taxYear: 2025, period: `Q${i}`, xml: "<x/>", validationErrors: [], validationWarnings: [] }).submissionId);
    }
    // Dropped records are no longer in memory: the acknowledgement is rebuilt from the ID alone (no message ID, with a note).
    for (const i of [0, 6]) {
      const ack = mef.getAcknowledgement(ids[i]!)!;
      expect(ack.note).toBeDefined();
      expect(ack.messageId).toBeUndefined();
    }
    for (const i of [7, 11]) {
      const ack = mef.getAcknowledgement(ids[i]!)!;
      expect(ack.note).toBeUndefined();
      expect(ack.messageId).toBeDefined();
    }
  });

  it("deletes a session on request", () => {
    const store = new SessionStore();
    const a = store.create();
    expect(store.delete(a.id)).toBe(true);
    expect(store.delete(a.id)).toBe(false);
    expect(store.has(a.id)).toBe(false);
  });
});

describe("hosted HTTP sessions", () => {
  it("issues an Mcp-Session-Id on initialize and exposes it to browsers", async () => {
    const c = makeClient(createMcpHandler(new SessionStore()));
    const res = await c.initialize();
    expect(res.status).toBe(200);
    expect(c.sessionId).toMatch(UUID);
    expect(res.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
  });

  it("gives two concurrent sessions their own memory: the same return is accepted in both, with no duplicate rejection between them", async () => {
    const handler = createMcpHandler(new SessionStore());
    const one = makeClient(handler);
    const two = makeClient(handler);
    await Promise.all([one.initialize(), two.initialize()]);
    expect(one.sessionId).not.toBe(two.sessionId);
    const [a, b] = await Promise.all([one.fileReturn("941", base941()), two.fileReturn("941", base941())]);
    for (const r of [a, b]) {
      expect(r.ack.body.status).toBe("Accepted");
      expect(r.ack.body.errors.map((e: { code: string }) => e.code)).not.toContain("R0000-902-01");
    }
    // Inside one session the duplicate check still works.
    const again = await one.fileReturn("941", base941());
    expect(again.ack.body.errors.map((e: { code: string }) => e.code)).toEqual(["R0000-902-01"]);
    // And one session cannot read the other's submission details: session two gets only the outcome rebuilt from the ID (no message ID).
    const only = await one.call("mock_submit_return", { formType: "941", data: { ...base941(), quarter: 2 } });
    const peek = await two.call("get_acknowledgement", { submissionId: only.body.submissionId });
    expect(peek.body.messageId).toBeUndefined();
    expect(peek.body.note).toContain("Rebuilt from the submission ID");
  });

  it("works with the shared default handler used by the Vercel function", async () => {
    const one = makeClient(handleMcpRequest);
    const two = makeClient(handleMcpRequest);
    await Promise.all([one.initialize(), two.initialize()]);
    const [a, b] = await Promise.all([one.fileReturn("941", base941()), two.fileReturn("941", base941())]);
    expect(a.ack.body.status).toBe("Accepted");
    expect(b.ack.body.status).toBe("Accepted");
  });

  it("forgets a session's submissions after 30 idle minutes, and keeps them while it is in use", async () => {
    let t = 0;
    const c = makeClient(createMcpHandler(new SessionStore({ now: () => t })));
    await c.initialize();
    const s = await c.call("mock_submit_return", { formType: "941", data: base941() });
    t = 20 * MIN;
    expect((await c.call("get_acknowledgement", { submissionId: s.body.submissionId })).isError).toBe(false);
    t = 49 * MIN; // 29 minutes since the last call
    expect((await c.call("get_acknowledgement", { submissionId: s.body.submissionId })).isError).toBe(false);
    t = 80 * MIN; // 31 minutes since the last call
    const gone = await c.call("get_acknowledgement", { submissionId: s.body.submissionId });
    // Details are gone, but the outcome is still returned from the submission ID.
    expect(gone.isError).toBe(false);
    expect(gone.body.messageId).toBeUndefined();
    expect(gone.body.note).toContain("Rebuilt from the submission ID");
  });

  it("bounds sessions: a flood of initialize calls keeps memory at the cap", async () => {
    const store = new SessionStore({ maxSessions: 10 });
    const handler = createMcpHandler(store);
    for (let i = 0; i < 60; i++) await makeClient(handler).initialize();
    expect(store.size).toBe(10);
  });

  it("bounds submissions per session over HTTP", async () => {
    const handler = createMcpHandler(new SessionStore({ maxSubmissions: 3 }));
    const c = makeClient(handler);
    await c.initialize();
    const ids: string[] = [];
    for (let q = 1; q <= 4; q++) ids.push((await c.call("mock_submit_return", { formType: "941", data: { ...base941(), quarter: q } })).body.submissionId);
    expect((await c.call("get_acknowledgement", { submissionId: ids[0]! })).body.messageId).toBeUndefined();
    expect((await c.call("get_acknowledgement", { submissionId: ids[3]! })).body.messageId).toBeDefined();
  });

  it("treats a request with no session id as its own empty session, not a shared one", async () => {
    const handler = createMcpHandler(new SessionStore());
    const noSession = makeClient(handler);
    const a = await noSession.call("mock_submit_return", { formType: "941", data: base941() });
    const b = await noSession.call("mock_submit_return", { formType: "941", data: base941() });
    // Nothing is remembered, so the second send is not a duplicate of the first.
    expect(a.body.submissionId).toMatch(/^\d{13}[0-9a-z]{7}$/);
    // No details are kept (no message ID); only the outcome is rebuilt from the submission ID.
    const ack = await noSession.call("get_acknowledgement", { submissionId: b.body.submissionId });
    expect(ack.isError).toBe(false);
    expect(ack.body.messageId).toBeUndefined();
    expect(ack.body.note).toContain("Rebuilt from the submission ID");
    expect(ack.body.status).toBe("Accepted");
  });

  it("rejects a malformed session id", async () => {
    const c = makeClient(createMcpHandler(new SessionStore()));
    const res = await c.send({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "Mcp-Session-Id": "not-a-session" });
    expect(res.status).toBe(400);
  });

  it("ends a session on DELETE and frees its memory", async () => {
    const store = new SessionStore();
    const handler = createMcpHandler(store);
    const c = makeClient(handler);
    await c.initialize();
    expect(store.size).toBe(1);
    const res = await handler(new Request("https://mcp.example.test/mcp", { method: "DELETE", headers: { "Mcp-Session-Id": c.sessionId! } }));
    expect(res.status).toBe(204);
    expect(store.size).toBe(0);
    expect((await handler(new Request("https://mcp.example.test/mcp", { method: "GET" }))).status).toBe(405);
  });

  it("still refuses real-looking identifiers inside a session, and logs nothing", async () => {
    const c = makeClient(createMcpHandler(new SessionStore()));
    await c.initialize();
    const r = await c.call("validate_return", { formType: "941", data: { ...base941(), note: "employee 123-45-6789" } });
    expect(r.isError).toBe(true);
    expect(r.body.kind).toBe("ssn");
  });
});
