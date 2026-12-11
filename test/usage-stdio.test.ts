import { describe, expect, it, vi, beforeEach } from "vitest";
import { createServer as createHttpServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const trackSpy = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@vercel/analytics/server", () => ({ track: trackSpy }));

import { createServer } from "../src/server.js";
import { base941 } from "./fixtures.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

beforeEach(() => trackSpy.mockClear());

describe("local stdio package sends nothing", () => {
  it("the server used by stdio never calls track, even with USAGE_EVENTS=on", async () => {
    vi.stubEnv("USAGE_EVENTS", "on");
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = createServer();
    await server.connect(a);
    const client = new Client({ name: "claude-code", version: "2.0.0" });
    await client.connect(b);
    await client.callTool({ name: "list_supported_forms", arguments: {} });
    await client.callTool({ name: "validate_return", arguments: { formType: "941", data: base941() } });
    await client.callTool({ name: "mock_submit_return", arguments: { formType: "941", data: base941() } });
    await client.callTool({ name: "get_acknowledgement", arguments: { submissionId: "00000020263359999999" } });
    await client.close();
    vi.unstubAllEnvs();
    expect(trackSpy).not.toHaveBeenCalled();
  });

  it("the stdio entry point and everything it imports never reference usage or analytics code", () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/@vercel\/analytics|@vercel\/functions|usage\.js|USAGE_EVENTS/);
      for (const m of text.matchAll(/from\s+"(\.[^"]+)"/g)) visit(join(dirname(file), m[1]!.replace(/\.js$/, ".ts")));
    };
    visit(join(root, "src/index.ts"));
    expect(seen.size).toBeGreaterThan(3);
    expect([...seen].some((f) => f.endsWith("http.ts") || f.endsWith("usage.ts"))).toBe(false);
  });

  it.skipIf(!existsSync(join(root, "dist/index.js")))("a real stdio process with USAGE_EVENTS=on makes no analytics request", async () => {
    const hits: string[] = [];
    const sink = createHttpServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      res.end("ok");
    });
    await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
    const port = (sink.address() as { port: number }).port;
    const child = spawn(process.execPath, [join(root, "dist/index.js")], {
      env: { PATH: process.env.PATH ?? "", USAGE_EVENTS: "on", VERCEL_URL: `http://127.0.0.1:${port}`, VERCEL_WEB_ANALYTICS_ENDPOINT: `http://127.0.0.1:${port}/_vercel/insights/event`, NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines: string[] = [];
    child.stdout.on("data", (d) => lines.push(String(d)));
    const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + "\n");
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.0.0" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_supported_forms", arguments: {} } });
    for (let i = 0; i < 100 && !lines.join("").includes('"id":2'); i++) await new Promise((r) => setTimeout(r, 50));
    expect(lines.join("")).toContain('"id":2');
    await new Promise((r) => setTimeout(r, 300));
    child.kill();
    await new Promise<void>((r) => sink.close(() => r()));
    expect(hits).toEqual([]);
  });
});
