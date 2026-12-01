/**
 * Public hosted copy of the mock over MCP Streamable HTTP (stateless, JSON responses).
 * MOCK ONLY: no IRS connection. Accepts test identifiers only (see guard.ts). No logging of request bodies.
 * Submissions live in one in-memory MockMef per server instance (capped), so an acknowledgement may be gone later.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "./server.js";
import { MockMef } from "./mockMef.js";
import { findRealIdentifier, GUARD_MESSAGE } from "./guard.js";

export const MAX_BODY_BYTES = 256 * 1024;
const mef = new MockMef({ maxRecords: 500 });

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

const jsonResponse = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...extra } });

const rpcError = (code: number, message: string, status: number, id: unknown = null) =>
  jsonResponse({ jsonrpc: "2.0", error: { code, message }, id }, status);

export async function handleMcpRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return rpcError(-32000, "Method not allowed. This stateless sandbox server accepts POST only.", 405);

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

  const msg = parsed as { method?: unknown; id?: unknown; params?: { arguments?: unknown } };
  if (msg.method === "tools/call") {
    const hit = findRealIdentifier(msg.params?.arguments);
    if (hit) {
      return jsonResponse({
        jsonrpc: "2.0",
        id: msg.id ?? null,
        result: { content: [{ type: "text", text: JSON.stringify({ error: GUARD_MESSAGE, field: hit.path, kind: hit.kind }) }], isError: true },
      });
    }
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
    return new Response(body, { status: res.status, headers });
  } catch {
    return rpcError(-32603, "Internal error", 500, msg.id ?? null);
  } finally {
    await server.close().catch(() => undefined);
  }
}
