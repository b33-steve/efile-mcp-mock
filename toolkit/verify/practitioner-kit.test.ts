/**
 * Verifies the Practitioner Agent Toolkit against the sandbox code in this repository.
 *
 * Run from the repository root:  npx vitest run toolkit
 *
 * The test starts the sandbox MCP server in this process, connects a real MCP client to it over an
 * in-memory transport, and calls the same tools a person's assistant would call
 * (validate_return, mock_submit_return, get_acknowledgement) for every scenario in the client book.
 * EXPECTED.md is the source of truth: the test parses its tables and compares them with what the sandbox returns.
 * Nothing leaves this process. Test data only; nothing is sent to the IRS.
 *
 * To check a build other than this source tree, start it over stdio instead, for example the published package:
 *   KIT_SERVER="npx -y mcp-efile-mock" npx vitest run toolkit
 * It must be a freshly started local server, because the book relies on an empty sandbox.
 */
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createServer } from "../../src/server.js";
import { findRealIdentifier } from "../../src/guard.js";
import { createMcpHandler } from "../../src/http.js";
import { SessionStore } from "../../src/sessions.js";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(join(KIT, rel), "utf8");
const json = <T = any>(rel: string): T => JSON.parse(read(rel)) as T;

interface Filing { scenarioId: string; clientId: string; formType: string; description: string; data: any; synthetic: boolean }
interface Hook { hookId: string; clientId: string; formType: string; mode: "submitTwice" | "forceReject" | "shapeError" | "single"; sameDataAs?: string; data?: any; description: string; synthetic: boolean }
interface Correction { fixesScenario: string; clientReply: string; change: string; data: any; synthetic: boolean }
interface ClientRow { clientId: string; name: string; entityType: string; ein?: string; ssn?: string; spouseSsn?: string; address: { line1: string; city: string; state: string; zip: string }; notes: string; synthetic: boolean }

const clients = json<ClientRow[]>("data/clients.json");
const filings = json<Filing[]>("data/filings.json");
const hooks = json<Hook[]>("data/mock-hooks.json");
const corrections = json<Correction[]>("data/corrections.json");
const practice = json("data/practice.json");
const clientById = new Map(clients.map((c) => [c.clientId, c]));

// ---------- EXPECTED.md ----------
interface Expectation { id: string; client: string; form: string; outcome: "Accepted" | "Rejected" | "Not submitted"; codes: string[]; warnings: string[]; notice: string }
const cells = (line: string) => line.split("|").slice(1, -1).map((c) => c.trim());
const list = (c: string) => (c === "none" ? [] : c.split(",").map((x) => x.trim()).filter(Boolean));
const expected = new Map<string, Expectation>();
for (const line of read("EXPECTED.md").split("\n")) {
  if (!/^\| (S\d\d|H\d\d)/.test(line)) continue;
  const [id, client, form, outcome, codes, warnings, notice] = cells(line);
  expected.set(id!, { id: id!, client: client!, form: form!, outcome: outcome as Expectation["outcome"], codes: list(codes!), warnings: list(warnings!), notice: notice ?? "" });
}
/** Codes the sandbox adds only at submission time, so validate_return does not show them. */
const SUBMIT_ONLY = new Set(["R0000-902-01", "X0000-005-01"]);

// ---------- sandbox client ----------
let client: Client;
async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0]!.text;
  return { isError: res.isError === true, body: JSON.parse(text) as Record<string, any> };
}

beforeAll(async () => {
  client = new Client({ name: "toolkit-verify", version: "0.0.0" });
  const override = process.env.KIT_SERVER?.trim().split(/\s+/);
  if (override && override[0]) {
    await client.connect(new StdioClientTransport({ command: override[0], args: override.slice(1), cwd: tmpdir(), stderr: "ignore" }));
  } else {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer().connect(serverSide);
    await client.connect(clientSide);
  }
});
afterAll(async () => {
  await client.close();
});

const sorted = (xs: string[]) => [...xs].sort();

/** Validate, submit and acknowledge one return, then compare with EXPECTED.md. */
async function runAndCheck(id: string, formType: string, data: unknown, extra: Record<string, unknown> = {}) {
  const exp = expected.get(id);
  expect(exp, `EXPECTED.md has a row for ${id}`).toBeDefined();
  expect(formType).toBe(exp!.form.split(" ")[0]);

  const v = await call("validate_return", { formType, data });
  const validateCodes = v.body.errors.map((e: any) => e.code as string);
  expect(sorted(validateCodes), `${id} validate_return error codes`).toEqual(sorted(exp!.codes.filter((c) => !SUBMIT_ONLY.has(c))));
  expect(v.body.valid, `${id} validate_return valid`).toBe(validateCodes.length === 0);
  for (const w of v.body.warnings) expect(exp!.warnings, `${id} validate warning ${w.code} is listed in EXPECTED.md`).toContain(w.code);

  const s = await call("mock_submit_return", { formType, data, ...extra });
  if (exp!.outcome === "Not submitted") {
    expect(s.isError).toBe(true);
    expect(s.body.submitted).toBe(false);
    return { validate: v.body, submit: s.body, ack: undefined };
  }
  expect(s.body.submitted, `${id} submitted`).toBe(true);
  expect(s.body.submissionId).toMatch(/^\d{13}[0-9a-z]{7}$/);
  const a = await call("get_acknowledgement", { submissionId: s.body.submissionId });
  expect(a.body.kind).toBe("Acknowledgement");
  expect(a.body.mock).toBe(true);
  expect(a.body.status, `${id} acknowledgement status`).toBe(exp!.outcome);
  expect(sorted(a.body.errors.map((e: any) => e.code)), `${id} reject codes`).toEqual(sorted(exp!.codes));
  expect(sorted(a.body.warnings.map((e: any) => e.code)), `${id} warning codes`).toEqual(sorted(exp!.warnings));
  // Notice wording changes between builds, so it is checked only against this source tree.
  if (!process.env.KIT_SERVER) {
    expect(a.body.notice).toMatch(/test data only\. Nothing is sent to the IRS/i);
    if (formType === "4868" || formType === "7004") expect(a.body.extensionNotice).toMatch(/nothing was filed/i);
  }
  return { validate: v.body, submit: s.body, ack: a.body };
}

// =====================================================================
describe("the book is synthetic and well formed", () => {
  const everyRow: [string, { synthetic?: boolean }][] = [
    ...clients.map((c): [string, any] => [`client ${c.clientId}`, c]),
    ...filings.map((f): [string, any] => [`filing ${f.scenarioId}`, f]),
    ...hooks.map((h): [string, any] => [`hook ${h.hookId}`, h]),
    ...corrections.map((c): [string, any] => [`correction ${c.fixesScenario}`, c]),
    ["practice", practice],
  ];
  it("marks every row synthetic: true", () => {
    for (const [name, row] of everyRow) expect(row.synthetic, name).toBe(true);
  });
  it("uses EINs that begin 00 and SSNs in the 000-00 range, everywhere in the data folder", () => {
    for (const f of readdirSync(join(KIT, "data"))) {
      const text = read(`data/${f}`);
      for (const m of text.matchAll(/(?<![\d.-])(\d{2})-(\d{7})(?![\d.])/g)) expect(m[1], `${f}: EIN ${m[0]}`).toBe("00");
      for (const m of text.matchAll(/(?<![\d.-])(\d{3})-(\d{2})-(\d{4})(?![\d.])/g)) {
        expect(`${m[1]}-${m[2]}`, `${f}: SSN ${m[0]}`).toBe("000-00");
      }
    }
  });
  it("is accepted by the hosted copy's real-identifier guard", () => {
    for (const f of filings) expect(findRealIdentifier({ formType: f.formType, data: f.data }), `filing ${f.scenarioId}`).toBeUndefined();
    for (const h of hooks) if (h.data) expect(findRealIdentifier({ data: h.data }), `hook ${h.hookId}`).toBeUndefined();
    for (const c of corrections) expect(findRealIdentifier({ data: c.data }), `correction ${c.fixesScenario}`).toBeUndefined();
  });
  it("covers the forms and situations the kit promises", () => {
    const forms = new Set(filings.map((f) => f.formType));
    for (const f of ["941", "941-X", "944", "4868", "7004"]) expect(forms.has(f), f).toBe(true);
    const businesses = clients.filter((c) => c.ein);
    const people = clients.filter((c) => c.ssn);
    expect(businesses.length).toBeGreaterThanOrEqual(8);
    expect(people.length).toBeGreaterThanOrEqual(2);
    expect(people.length).toBeLessThanOrEqual(3);
    expect(filings.some((f) => f.formType === "941" && f.data.scheduleB)).toBe(true);
    expect(filings.some((f) => f.formType === "941" && f.data.depositSchedule === "semiweekly" && !f.data.scheduleB && f.data.scheduleBTotal === undefined)).toBe(true);
    expect(filings.some((f) => f.formType === "941-X")).toBe(true);
    expect(filings.some((f) => f.formType === "944")).toBe(true);
  });
  it("links every filing to a client with the matching identifier", () => {
    for (const f of filings) {
      const c = clientById.get(f.clientId);
      expect(c, `filing ${f.scenarioId} client`).toBeDefined();
      if (f.formType === "4868") expect(f.data.taxpayer.ssn).toBe(c!.ssn);
      else expect(f.data.filer.ein).toBe(c!.ein);
    }
    expect(new Set(filings.map((f) => f.scenarioId)).size).toBe(filings.length);
  });
  it("keeps the CSV files in step with the JSON files", () => {
    const parse = (text: string) => {
      const rows: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ",") { row.push(cur); cur = ""; }
        else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
        else cur += ch;
      }
      const [head, ...body] = rows;
      return body.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? ""])));
    };
    const cc = parse(read("data/clients.csv"));
    expect(cc.map((r) => r.clientId)).toEqual(clients.map((c) => c.clientId));
    cc.forEach((r, i) => {
      const c = clients[i]!;
      expect(r.synthetic, c.clientId).toBe("true");
      expect(r.name).toBe(c.name);
      expect(r.ein).toBe(c.ein ?? "");
      expect(r.ssn).toBe(c.ssn ?? "");
      expect(r.notes).toBe(c.notes);
    });
    const fc = parse(read("data/filings.csv"));
    expect(fc.map((r) => r.scenarioId)).toEqual(filings.map((f) => f.scenarioId));
    fc.forEach((r, i) => {
      const f = filings[i]!; const c = clientById.get(f.clientId)!;
      expect(r.synthetic, f.scenarioId).toBe("true");
      expect(r.formType).toBe(f.formType);
      expect(r.clientId).toBe(f.clientId);
      expect(r.idNumber).toBe(c.ein ?? c.ssn);
      expect(r.description).toBe(f.description);
    });
  });
});

// =====================================================================
describe("EXPECTED.md matches the sandbox", () => {
  it("has a row for every scenario, special case and correction, and no others", () => {
    const ids = [...filings.map((f) => f.scenarioId), ...hooks.map((h) => h.hookId), ...corrections.map((c) => `${c.fixesScenario}-fix`)];
    expect(sorted([...expected.keys()])).toEqual(sorted(ids));
  });
  it("names the right client and form on every row", () => {
    for (const f of filings) {
      const e = expected.get(f.scenarioId)!;
      expect(e.client, f.scenarioId).toBe(clientById.get(f.clientId)!.name);
      expect(e.form.split(" ")[0], f.scenarioId).toBe(f.formType);
    }
    for (const h of hooks) expect(expected.get(h.hookId)!.client).toBe(clientById.get(h.clientId)!.name);
    for (const c of corrections) {
      const f = filings.find((x) => x.scenarioId === c.fixesScenario)!;
      expect(expected.get(`${c.fixesScenario}-fix`)!.client).toBe(clientById.get(f.clientId)!.name);
    }
  });

  // One fresh sandbox, the book in file order, then the special cases, then the corrections.
  describe("book, in file order", () => {
    for (const f of filings) {
      it(`${f.scenarioId} ${expected.get(f.scenarioId)?.client} ${f.formType}`, async () => {
        await runAndCheck(f.scenarioId, f.formType, f.data);
      });
    }
  });

  describe("special test cases", () => {
    for (const h of hooks) {
      it(`${h.hookId} ${h.mode}`, async () => {
        if (h.mode === "submitTwice") {
          const first = filings.find((f) => f.scenarioId === h.sameDataAs)!;
          expect(expected.get(first.scenarioId)!.outcome, "the first send must have been accepted").toBe("Accepted");
          await runAndCheck(h.hookId, h.formType, first.data);
        } else if (h.mode === "forceReject") {
          const r = await runAndCheck(h.hookId, h.formType, h.data, { forceReject: true });
          expect(r.validate.valid, "the data itself is valid; only the hook rejects it").toBe(true);
        } else if (h.mode === "shapeError") {
          const r = await runAndCheck(h.hookId, h.formType, h.data);
          expect(r.validate.errors[0].path).toBe("taxpayer.ssn");
        } else {
          const r = await runAndCheck(h.hookId, h.formType, h.data);
          if (h.hookId === "H04") expect(r.ack!.errors[0].basis, "H04 is one of the few sourced codes").not.toBe("illustrative");
        }
      });
    }
  });

  describe("corrections", () => {
    for (const c of corrections) {
      it(`${c.fixesScenario}-fix`, async () => {
        const original = filings.find((f) => f.scenarioId === c.fixesScenario)!;
        expect(expected.get(c.fixesScenario)!.outcome, "a correction only exists for a rejected return").toBe("Rejected");
        await runAndCheck(`${c.fixesScenario}-fix`, original.formType, c.data);
      });
    }
  });

  it("labels nearly every code illustrative (the README says mostly illustrative)", async () => {
    // Re-validate the whole book on a fresh sandbox: only codes taken from a source document may differ.
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer().connect(b);
    const fresh = new Client({ name: "basis", version: "0" });
    await fresh.connect(a);
    const bases = new Set<string>();
    for (const f of filings) {
      const res = await fresh.callTool({ name: "validate_return", arguments: { formType: f.formType, data: f.data } });
      const body = JSON.parse((res.content as any)[0].text);
      for (const issue of [...body.errors, ...body.warnings]) bases.add(issue.basis);
    }
    expect([...bases]).toEqual(["illustrative"]);
    await fresh.close();
  });
});

// =====================================================================
describe("the hosted sandbox gives each session its own memory", () => {
  /** Talks to the hosted HTTP handler the way a compliant MCP client does: it keeps the session id it is given. */
  function hostedClient(handler: (r: Request) => Promise<Response>) {
    let sessionId: string | undefined;
    const rpc = async (body: unknown) => {
      const res = await handler(new Request("https://mcp.example.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}) },
        body: JSON.stringify(body),
      }));
      return res;
    };
    const toolCall = async (name: string, args: Record<string, unknown>) => {
      const res = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
      const j = (await res.json()) as any;
      return JSON.parse(j.result.content[0].text) as Record<string, any>;
    };
    return {
      async init() {
        const res = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "kit", version: "0" } } });
        sessionId = res.headers.get("mcp-session-id") ?? undefined;
        expect(sessionId).toBeTruthy();
      },
      async runScenario(f: Filing) {
        await toolCall("validate_return", { formType: f.formType, data: f.data });
        const s = await toolCall("mock_submit_return", { formType: f.formType, data: f.data });
        return toolCall("get_acknowledgement", { submissionId: s.submissionId });
      },
    };
  }

  it("runs S01 in two concurrent sessions with no duplicate rejection between them", async () => {
    const s01 = filings.find((f) => f.scenarioId === "S01")!;
    const handler = createMcpHandler(new SessionStore());
    const one = hostedClient(handler);
    const two = hostedClient(handler);
    await Promise.all([one.init(), two.init()]);
    const [a, b] = await Promise.all([one.runScenario(s01), two.runScenario(s01)]);
    for (const ack of [a, b]) {
      expect(ack.status).toBe("Accepted");
      expect(ack.errors.map((e: any) => e.code)).not.toContain("R0000-902-01");
      expect(ack.warnings.map((e: any) => e.code)).toEqual(expected.get("S01")!.warnings);
    }
  });

  it("runs the whole book in two concurrent sessions and gives each the same answers as EXPECTED.md", async () => {
    const handler = createMcpHandler(new SessionStore());
    const people = [hostedClient(handler), hostedClient(handler)];
    await Promise.all(people.map((p) => p.init()));
    const runBook = async (p: ReturnType<typeof hostedClient>) => {
      const out: Record<string, any> = {};
      for (const f of filings) out[f.scenarioId] = await p.runScenario(f);
      return out;
    };
    const results = await Promise.all(people.map(runBook));
    for (const r of results) {
      for (const f of filings) {
        const e = expected.get(f.scenarioId)!;
        expect(r[f.scenarioId].status, f.scenarioId).toBe(e.outcome);
        expect(sorted(r[f.scenarioId].errors.map((x: any) => x.code)), f.scenarioId).toEqual(sorted(e.codes));
      }
    }
  });
});

// =====================================================================
describe("the written files follow the wording rules", () => {
  const walk = (dir: string): string[] => readdirSync(join(KIT, dir)).flatMap((n) => (statSync(join(KIT, dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
  const written = ["README.md", "EXPECTED.md", "COUNSEL-STRINGS.md", ...walk("prompts")];
  const banned: [string, RegExp][] = [
    ["IRS-approved", /IRS[- ]approved/i],
    ["certified or certification", /\bcertif/i],
    ["authorized or authorization", /\bauthori[sz]/i],
    ["endorse", /endorse/i],
    ["passed", /\bpass(ed|es)?\b/i],
    ["can't reach", /can'?t reach|cannot reach/i],
    ["isolated", /isolated/i],
    ["separate", /\bseparate/i],
    ["1040", /1040/],
    ["dollar amounts or prices", /\$\s?\d|\bpric(e|es|ing)\b|\bfree\b/i],
    ["years", /\b(19|20)\d\d\b/],
    ["calendar dates", /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b|\d{4}-\d{2}-\d{2}/],
    ["em or en dash", /[–—]/],
    ["invitation to file for real", /file (a |your )?real|real (filing|return)s? (here|now)/i],
  ];
  for (const rel of written) {
    it(rel, () => {
      const text = read(rel);
      for (const [label, re] of banned) expect(text, `${rel} contains: ${label}`).not.toMatch(re);
      expect(text, `${rel} states the test-data rule`).toMatch(/Test data only; nothing is sent to the IRS/);
    });
  }
  it("README says the rule codes are mostly illustrative", () => {
    expect(read("README.md")).toMatch(/mostly illustrative/);
  });
  it("COUNSEL-STRINGS.md contains every sentence of README.md", () => {
    const counsel = read("COUNSEL-STRINGS.md");
    let fenced = false;
    for (const line of read("README.md").split("\n")) {
      if (line.startsWith("```")) { fenced = !fenced; continue; }
      if (fenced || !line.trim()) continue;
      const bare = line.replace(/^#+\s+/, "").replace(/^- /, "").replace(/^\d+\.\s+/, "");
      for (const sentence of bare.split(/(?<=[.?!])\s+(?=[A-Z`"])/)) expect(counsel, `missing from COUNSEL-STRINGS.md: ${sentence}`).toContain(sentence);
    }
  });
});

describe("Form 4868 notice (counsel CL-352)", () => {
  const NOT_FILED = "nothing was filed with the IRS and no extension was obtained";
  const TIME_TO_PAY = "An extension is time to file, not time to pay.";
  const text4868 = `${NOT_FILED}. ${TIME_TO_PAY}`;
  it("is on every 4868 row of EXPECTED.md, and only there", () => {
    let seen = 0;
    for (const e of expected.values()) {
      if (e.form.split(" ")[0] === "4868") { seen++; expect(e.notice.toLowerCase(), e.id).toContain(NOT_FILED.toLowerCase()); expect(e.notice, e.id).toContain(TIME_TO_PAY); }
      else expect(e.notice, e.id).toBe("none");
    }
    expect(seen).toBeGreaterThanOrEqual(5);
  });
  it("matches what the sandbox itself says on every 4868 result", async () => {
    const f = filings.find((x) => x.formType === "4868")!;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer().connect(b);
    const c = new Client({ name: "notice", version: "0" });
    await c.connect(a);
    const run = async (name: string, args: Record<string, unknown>) => JSON.parse(((await c.callTool({ name, arguments: args })).content as any)[0].text);
    expect((await run("validate_return", { formType: "4868", data: f.data })).extensionNotice.toLowerCase()).toContain(NOT_FILED.toLowerCase());
    const s = await run("mock_submit_return", { formType: "4868", data: f.data });
    expect(s.extensionNotice.toLowerCase()).toContain(NOT_FILED.toLowerCase());
    expect((await run("get_acknowledgement", { submissionId: s.submissionId })).extensionNotice.toLowerCase()).toContain(NOT_FILED.toLowerCase());
    await c.close();
  });
  it("is in the README", () => {
    const readme = read("README.md");
    expect(readme).toContain(NOT_FILED);
    expect(readme).toContain(TIME_TO_PAY);
    expect(readme).toMatch(/Form 4868/);
  });
  it("is in every prompt that submits 4868 returns, in all three prompt files", () => {
    for (const rel of ["prompts/claude-code.md", "prompts/claude-desktop.md", "prompts/codex.md"]) {
      const blocks = [...read(rel).matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
      const with4868 = blocks.filter((b) => /4868/.test(b) && /mock-submit|mock_submit_return|submit each filing/.test(b));
      expect(with4868.length, rel).toBeGreaterThanOrEqual(2); // prompt 6 and prompt 7
      for (const b of with4868) { expect(b, rel).toContain(NOT_FILED); expect(b, rel).toContain(TIME_TO_PAY); }
    }
  });
  it("is in COUNSEL-STRINGS.md", () => {
    const c = read("COUNSEL-STRINGS.md");
    expect(c).toContain(TIME_TO_PAY);
    expect(c).toContain(NOT_FILED);
  });
  void text4868;
});

describe("the hosted page", () => {
  const page = readFileSync(join(KIT, "..", "public", "index.html"), "utf8");
  const sentence = "Each MCP session has its own temporary server memory for submissions, dropped after 30 idle minutes, and a submission may be gone on a later call";
  it("describes the per-session memory in the wording counsel reviews", () => {
    expect(page).toContain(`${sentence}.`);
    expect(page).not.toMatch(/kept only in temporary server memory/);
    expect(read("COUNSEL-STRINGS.md")).toContain(`${sentence}.`);
  });
  it("matches the repository README", () => {
    expect(readFileSync(join(KIT, "..", "README.md"), "utf8")).toContain(sentence);
  });
});

describe("the prompt files", () => {
  const files = ["claude-code.md", "claude-desktop.md", "codex.md"].map((n) => `prompts/${n}`);
  const blocks = (rel: string) => [...read(rel).matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
  it("carry the same ten prompts in every file", () => {
    const base = blocks(files[0]!);
    expect(base).toHaveLength(10);
    for (const f of files.slice(1)) expect(blocks(f), f).toEqual(base);
  });
  it("name only data files that exist, and every prompt that reads data names one", () => {
    const base = blocks(files[0]!);
    for (const [i, p] of base.entries()) {
      const named = [...p.matchAll(/\b((?:data\/[a-z-]+\.(?:json|csv))|EXPECTED\.md)/g)].map((m) => m[1]!);
      expect(named.length, `prompt ${i + 1} names a file`).toBeGreaterThan(0);
      for (const n of named) expect(existsSync(join(KIT, n)), `prompt ${i + 1}: ${n}`).toBe(true);
    }
  });
  it("never ask the assistant to change figures to clear an error", () => {
    for (const [i, p] of blocks(files[0]!).entries()) if (/mock_submit_return/.test(p)) expect(p, `prompt ${i + 1}`).toMatch(/Do not change any figure/);
  });
});

describe("build-zip.sh", () => {
  it("exists and is executable", () => {
    const st = statSync(join(KIT, "build-zip.sh"));
    expect(st.mode & 0o111).toBeGreaterThan(0);
  });
});
