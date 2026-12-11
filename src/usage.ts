/**
 * Anonymous usage counts for the PUBLIC HOSTED sandbox only (https://mcp.efile.technology/mcp).
 *
 * This module is imported by src/http.ts and nothing else. The local npm package (stdio, src/index.ts) never imports
 * it, so it cannot send anything. A test checks that.
 *
 * What is sent, and only this (three event names, at most two fields each, every value from a closed list):
 *   mcp_session_start  client            known AI client (KNOWN_CLIENTS, else "other") + major version, e.g. "claude-code-2"
 *   mcp_tool_call      tool, form        which of our five tools, which form type ("none" when the call has none)
 *   mcp_tool_error     tool, error       which tool, and an error class from ERROR_CLASSES
 *
 * Never sent: request or response contents, XML, identifiers, submission or session IDs, IPs, user agents, free text.
 * The track() call is given empty headers on purpose: @vercel/analytics/server would otherwise forward the caller's
 * IP address, user agent and cookie headers to Vercel with the event.
 *
 * Off unless the environment variable USAGE_EVENTS is exactly "on". Fire-and-forget: a failure, a slow call or a missing
 * module never reaches the tool call.
 *
 * A Vercel function can be frozen as soon as the response is sent, which would drop a send still in flight. So each
 * send is handed to waitUntil (from @vercel/functions) synchronously, before the handler returns. That keeps the
 * function alive until the send ends or the timeout passes, without the request waiting for it. Outside Vercel
 * (local runs, tests) waitUntil does nothing.
 */
import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import { FORM_IDS } from "./registry.js";

export const USAGE_TOOLS = ["list_supported_forms", "validate_return", "build_return_xml", "mock_submit_return", "get_acknowledgement"] as const;
export const USAGE_FORMS: readonly string[] = [...FORM_IDS, "none", "other"];
export const ERROR_CLASSES = ["identifier_guard", "invalid_params", "not_found", "validation", "rpc_error", "internal", "tool_error"] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];

/** Event name -> the only property names it may carry. Vercel Pro allows 2 custom properties per event. */
export const ALLOWED_FIELDS = {
  mcp_session_start: ["client"],
  mcp_tool_call: ["tool", "form"],
  mcp_tool_error: ["tool", "error"],
} as const;

export type TrackFn = (name: string, props: Record<string, string>, options: { headers: Record<string, string> }) => Promise<unknown> | unknown;
export interface ToolCallInfo {
  tool: string;
  form: string;
  /** null when the call succeeded. */
  error: string | null;
}

/**
 * Known AI clients. Key: the name we report. Value: the names that client announces about itself in the MCP initialize
 * request (clientInfo.name, as a lowercase-hyphen slug). Anything not listed is reported as "other".
 *
 * RULE: entries must be product names (a tool a person installs or opens). Never add a firm, a person, a custom
 * integration or anything an individual user could be identified by. Changes to this list are code-reviewed (CL-359).
 *
 * A name matches when its slug equals an entry or starts with an entry plus "-" (for example "cursor-vscode",
 * "visual-studio-code-insiders"). Only the key is ever reported, never the rest of the announced name.
 */
export const KNOWN_CLIENTS: Readonly<Record<string, readonly string[]>> = {
  "claude-code": ["claude-code"],
  "claude-ai": ["claude-ai", "claudeai"],
  "claude-desktop": ["claude-desktop"],
  cursor: ["cursor"],
  vscode: ["vscode", "visual-studio-code"],
  windsurf: ["windsurf"],
  chatgpt: ["chatgpt", "openai-mcp"],
  codex: ["codex"],
  "gemini-cli": ["gemini-cli"],
  zed: ["zed"],
  cline: ["cline"],
  continue: ["continue"],
};

/**
 * "Claude Code" + "2.1.4" -> "claude-code-2". The name must be a known AI client (KNOWN_CLIENTS) or the result is
 * "other": a custom integration can name itself after a firm or a person, and that must not reach analytics.
 * Only a 1 to 3 digit major version is kept. Output is lowercase [a-z0-9-], well under 40 characters.
 */
export function normalizeClient(name: unknown, version?: unknown): string {
  if (typeof name !== "string") return "other";
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const known = Object.keys(KNOWN_CLIENTS).find((k) => KNOWN_CLIENTS[k]!.some((alias) => slug === alias || slug.startsWith(alias + "-")));
  if (!known) return "other";
  const major = typeof version === "string" ? /^v?(\d{1,3})(?:\.|$)/.exec(version.trim())?.[1] : undefined;
  return major ? `${known}-${major}` : known;
}

/** A client value is safe to send only if it is a known client, optionally followed by a 1 to 3 digit major version. */
const safeClient = (v: unknown): string => {
  if (typeof v !== "string") return "other";
  const m = /^([a-z]+(?:-[a-z]+)*?)(?:-([0-9]{1,3}))?$/.exec(v);
  return m && Object.prototype.hasOwnProperty.call(KNOWN_CLIENTS, m[1]!) ? v : "other";
};

const pick = (value: unknown, list: readonly string[]): string => (typeof value === "string" && list.includes(value) ? value : "other");

/** Build the event for a finished tool call from closed lists only. Anything outside a list becomes "other". */
export function buildToolEvent(info: ToolCallInfo): { name: string; props: Record<string, string> } {
  const tool = pick(info.tool, USAGE_TOOLS);
  if (info.error === null || info.error === undefined) return { name: "mcp_tool_call", props: { tool, form: pick(info.form, USAGE_FORMS) } };
  return { name: "mcp_tool_error", props: { tool, error: pick(info.error, ERROR_CLASSES) } };
}

/** The form type to report for a tool call's arguments: a closed-list match or "none". */
export function formOf(args: unknown): string {
  const f = (args as { formType?: unknown } | null | undefined)?.formType;
  if (f === undefined) return "none";
  return typeof f === "string" && (FORM_IDS as readonly string[]).includes(f) ? f : "other";
}

/**
 * Error class of a finished hosted response, from its status and body. The body is only read to choose a class;
 * none of it is copied. Returns null for a success and for a body that cannot be read.
 */
export function classifyResponse(status: number, body: string | null): ErrorClass | null {
  if (status >= 500) return "internal";
  if (!body) return null;
  let j: any;
  try {
    j = JSON.parse(body);
  } catch {
    return null;
  }
  if (j && typeof j === "object" && j.error && typeof j.error === "object") return j.error.code === -32602 ? "invalid_params" : "rpc_error";
  if (!j?.result?.isError) return null;
  const text: unknown = j.result.content?.[0]?.text;
  if (typeof text !== "string") return "tool_error";
  if (text.startsWith("MCP error -32602")) return "invalid_params";
  if (text.startsWith("MCP error")) return "rpc_error";
  let t: any;
  try {
    t = JSON.parse(text);
  } catch {
    return "tool_error";
  }
  if (t && typeof t.error === "string" && t.error.startsWith("Unknown submissionId")) return "not_found";
  if (t && (t.submitted === false || t.xml === null)) return "validation";
  return "tool_error";
}

/** Only the exact value "on" enables usage events. Everything else, including unset, is off. */
export const usageEnabled = (env: Record<string, string | undefined> = process.env): boolean => env.USAGE_EVENTS === "on";

export interface UsageReporter {
  sessionStart(client: string): void;
  toolCall(info: ToolCallInfo): void;
}

export interface ReporterOptions {
  /** Inject a track function (tests). Default: track from @vercel/analytics/server, loaded on first use. */
  track?: TrackFn;
  /** Inject the module loader (tests). */
  load?: () => Promise<TrackFn>;
  enabled?: () => boolean;
  /** Give up on a slow track call after this long. Default 1500 ms. */
  timeoutMs?: number;
  /** Per-instance cap, so a flood of requests cannot run up the event count. Default 600 a minute. */
  maxPerMinute?: number;
  now?: () => number;
  /** Inject waitUntil (tests). Default: waitUntil from @vercel/functions. */
  waitUntil?: (promise: Promise<unknown>) => unknown;
}

const loadVercelTrack = async (): Promise<TrackFn> => (await import("@vercel/analytics/server")).track as TrackFn;

export function createUsageReporter(opts: ReporterOptions = {}): UsageReporter {
  const enabled = opts.enabled ?? (() => usageEnabled());
  const timeoutMs = opts.timeoutMs ?? 1500;
  const maxPerMinute = opts.maxPerMinute ?? 600;
  const now = opts.now ?? Date.now;
  let windowStart = 0;
  let inWindow = 0;

  function send(name: string, props: Record<string, string>): void {
    try {
      if (!enabled()) return;
      const t = now();
      if (t - windowStart >= 60_000) {
        windowStart = t;
        inWindow = 0;
      }
      if (inWindow >= maxPerMinute) return;
      inWindow++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const run = (async () => {
        const track = opts.track ?? (await (opts.load ?? loadVercelTrack)());
        // Empty headers: do not forward the caller's IP, user agent or cookies to the analytics endpoint.
        await track(name, props, { headers: {} });
      })();
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      });
      // Never rejects, never waits longer than timeoutMs.
      const done = Promise.race([run, timeout])
        .catch(() => undefined)
        .finally(() => clearTimeout(timer))
        .then(() => undefined);
      try {
        // Synchronous, so it is registered before the handler returns the response.
        (opts.waitUntil ?? vercelWaitUntil)(done);
      } catch {
        // No request context (local run) or an odd runtime: the send is still attempted, just not kept alive.
      }
    } catch {
      // Analytics must never affect a tool call.
    }
  }

  return {
    sessionStart: (client) => send("mcp_session_start", { client: safeClient(client) }),
    toolCall: (info) => {
      const e = buildToolEvent(info);
      send(e.name, e.props);
    },
  };
}

/** The reporter the hosted function uses. Reads USAGE_EVENTS on every call. */
export const hostedUsage: UsageReporter = createUsageReporter();
