/**
 * Public hosted copy of the mock over MCP Streamable HTTP (JSON responses).
 * MOCK ONLY: no IRS connection. Accepts test identifiers only (see guard.ts). No logging of request bodies.
 *
 * Sessions: `initialize` returns an Mcp-Session-Id header and the client sends it back on later calls. Each session id
 * has its own in-memory MockMef (see sessions.ts), so people using the hosted copy at the same time never collide.
 * Sessions expire after 30 idle minutes and the number of sessions and submissions is capped, so memory stays bounded.
 * A request with no session id gets a fresh empty store that is not kept, so nothing is shared between such requests.
 * Submission details may be gone later: state is in the memory of one server instance. The final acknowledgement outcome is
 * recoverable from the checksummed submission ID (see mockMef.ts).
 *
 * Usage counts (usage.ts): only when the environment variable USAGE_EVENTS is exactly "on". Counts of sessions started,
 * tool calls by tool and form type, AI client name, and error class. No request contents. Hosted only: the local stdio
 * package never imports this file.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "./server.js";
import { MockMef } from "./mockMef.js";
import { SessionStore } from "./sessions.js";
import { findRealIdentifier, GUARD_MESSAGE } from "./guard.js";
import { classifyResponse, formOf, hostedUsage, normalizeClient, type UsageReporter } from "./usage.js";

export const MAX_BODY_BYTES = 256 * 1024;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

const jsonResponse = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...extra } });

const rpcError = (code: number, message: string, status: number, id: unknown = null) =>
  jsonResponse({ jsonrpc: "2.0", error: { code, message }, id }, status);

/** Build a request handler around a session store. `handleMcpRequest` below is the one the hosted function uses. */
export function createMcpHandler(sessions: SessionStore, usage: UsageReporter = hostedUsage): (req: Request) => Promise<Response> {
  return (req) => handle(req, sessions, usage);
}

async function handle(req: Request, sessions: SessionStore, usage: UsageReporter): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const sessionHeader = req.headers.get("mcp-session-id");
  if (sessionHeader !== null && !SESSION_ID.test(sessionHeader)) return rpcError(-32600, "Invalid Mcp-Session-Id.", 400);
  if (req.method === "DELETE") {
    if (sessionHeader) sessions.delete(sessionHeader);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", ...CORS } });
  }
  if (req.method !== "POST") return rpcError(-32000, "Method not allowed. This sandbox server accepts POST and DELETE only.", 405);

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return rpcError(-32600, "Request too large for the hosted sandbox (256 KB max).", 413);
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return rpcError(-32600, "Request too large for the hosted sandbox (256 KB max).", 413);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return rpcError(-32700, "Parse error", 400);
  }
  if (Array.isArray(parsed)) return rpcError(-32600, "Batch requests are not supported by the hosted sandbox.", 400);

  const msg = parsed as { method?: unknown; id?: unknown; params?: { arguments?: unknown; name?: unknown; clientInfo?: { name?: unknown; version?: unknown } } };
  // Usage counts. Only the tool name and form type from the request are looked at, and only to pick from closed lists.
  const countToolCall = (error: string | null, form: string = formOf(msg.params?.arguments)) =>
    usage.toolCall({ tool: String(msg.params?.name), form, error });
  if (msg.method === "tools/call") {
    const hit = findRealIdentifier(msg.params?.arguments);
    if (hit) {
      countToolCall("identifier_guard");
      return jsonResponse({
        jsonrpc: "2.0",
        id: msg.id ?? null,
        result: { content: [{ type: "text", text: JSON.stringify({ error: GUARD_MESSAGE, field: hit.path, kind: hit.kind }) }], isError: true },
      });
    }
  }

  // A new session on initialize; the client's own session on later calls; no kept state if it sent none.
  const isInitialize = msg.method === "initialize";
  let sessionId: string | undefined;
  let mef: MockMef;
  if (isInitialize) {
    const s = sessions.create();
    sessionId = s.id;
    mef = s.mef;
  } else if (sessionHeader) {
    sessionId = sessionHeader;
    mef = sessions.get(sessionHeader);
  } else {
    mef = new MockMef({ maxRecords: 100 });
  }

  const server = createServer(mef, { hosted: true });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    const res = await transport.handleRequest(req, { parsedBody: parsed });
    const body = res.body ? await res.text() : null;
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    headers.set("Cache-Control", "no-store");
    if (isInitialize && sessionId) headers.set("Mcp-Session-Id", sessionId);
    if (isInitialize && res.status === 200) usage.sessionStart(normalizeClient(msg.params?.clientInfo?.name, msg.params?.clientInfo?.version));
    if (msg.method === "tools/call") {
      const args = msg.params?.arguments as { submissionId?: unknown } | undefined;
      const form = msg.params?.name === "get_acknowledgement" && typeof args?.submissionId === "string" ? mef.getFormType(args.submissionId) ?? "none" : formOf(args);
      countToolCall(classifyResponse(res.status, body), form);
    }
    return new Response(body, { status: res.status, headers });
  } catch {
    if (msg.method === "tools/call") countToolCall("internal");
    return rpcError(-32603, "Internal error", 500, msg.id ?? null);
  } finally {
    await server.close().catch(() => undefined);
  }
}

export const handleMcpRequest = createMcpHandler(new SessionStore());
