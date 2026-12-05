// Advisory texts use neutral wording: explanations quote or summarize IRS instructions generally and never advise
// ("you should", "consider", "suggests", "you qualify", "use X to ..."). This guard fails when an advisory phrase appears
// in a string the mock MCP server can return: every string literal in src/*.ts and src/forms/*.ts (tool descriptions,
// check messages), plus the messages the mock checks actually return for the inputs that trigger the advisory texts.
// Synthetic values only.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { validateReturn } from "../src/registry.js";
import { base4868, base941, base941X, base944 } from "./fixtures.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "../src");

/** Advisory phrases. Procedural mock-data instructions such as "use fake test EINs" are not advice and do not match. */
export const ADVISORY_PHRASES: readonly [name: string, re: RegExp][] = [
  ["you should", /\byou should\b/i],
  ["we recommend / recommended", /\b(we )?recommend(s|ed|ation)?\b/i],
  ["consider", /\bconsider\b/i],
  ["suggest", /\bsuggest(s|ed|ion|ions)?\b/i],
  ["you qualify / eligible", /\byou (qualify|are eligible|re eligible)\b|\bconfirm eligibility\b/i],
  ["best", /\bbest\b/i],
  ["advise", /\badvis(e|es|ed|able)\b/i],
  ["double-check", /\bdouble-?check\b/i],
  ["check which / the", /\bcheck (which|the|whether|that)\b/i],
  ["you may want to", /\b(you|we) (may|might) want to\b/i],
  ["use <form or process> (imperative)", /\buse (the )?(claim|adjustment|monthly|semiweekly|semi-weekly|Form 9\d\d|Form 941)\b/i],
  ["use ... to request/file/claim", /\buse\b[^.;"`]{0,40}\bto (request|file|claim|apply)\b/i],
  ["possible penalty", /\bpossible (failure|penalt)/i],
  ["penalties may apply", /\b(interest|penalt\w*)( and \w+)? may apply\b/i],
];

const hits = (text: string): string[] => ADVISORY_PHRASES.filter(([, re]) => re.test(text)).map(([n]) => n);

/** All string and template literal text of a source file (comments are not output). */
const literals = (file: string): { text: string; line: number }[] => {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: { text: string; line: number }[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      out.push({ text: n.text, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
};

// Everything the hosted mock ships: all of src/*.ts and src/forms/*.ts.
const FILES = [
  ...readdirSync(SRC).filter((f) => f.endsWith(".ts")).map((f) => join(SRC, f)),
  ...readdirSync(join(SRC, "forms")).filter((f) => f.endsWith(".ts")).map((f) => join(SRC, "forms", f)),
];

describe("mock server output wording is neutral, never advisory", () => {
  it("scans the expected files", () => {
    const names = FILES.map((f) => f.slice(SRC.length + 1));
    expect(names).toEqual(expect.arrayContaining(["server.ts", "registry.ts", "forms/f941.ts", "forms/f944.ts", "forms/f941x.ts", "forms/f4868.ts", "forms/shared.ts"]));
  });

  it("the guard matches known advisory phrasings (positive control)", () => {
    expect(hits("balance due $5,300 on a liability of $2,500 or more suggests a possible failure-to-deposit penalty")).toEqual(expect.arrayContaining(["suggest", "possible penalty"]));
    expect(hits("confirm eligibility (consider Form 941)")).toEqual(expect.arrayContaining(["you qualify / eligible", "consider"]));
    expect(hits("credited to the next return, not refunded; use claim to request a refund")).toContain("use <form or process> (imperative)");
    expect(hits("not allowed; use monthly or semiweekly")).toContain("use <form or process> (imperative)");
    expect(hits("you should file; we recommend the best option")).toEqual(expect.arrayContaining(["you should", "we recommend / recommended", "best"]));
    expect(hits("boxes are set; check which applies")).toContain("check which / the");
    expect(hits("interest and penalties may apply")).toContain("penalties may apply");
  });

  it("the guard leaves neutral and mock-data wording alone", () => {
    expect(hits("use fake test EINs in this mock")).toEqual([]);
    expect(hits("The Instructions for Form 941-X (\"Overview of the Process\") describe the claim process as an option for overreported tax")).toEqual([]);
  });

  it.each(FILES.map((f) => [f.slice(SRC.length + 1), f] as const))("no advisory phrase in a string literal of %s", (name, file) => {
    const bad = literals(file).flatMap(({ text, line }) => hits(text).map((h) => `${name}:${line} [${h}] ${text.slice(0, 120)}`));
    expect(bad).toEqual([]);
  });

  it("the messages the mock returns for the advisory triggers use neutral wording and keep their codes", () => {
    const seen: { code: string; message: string }[] = [];
    const take = (r: { errors: { code: string; message: string }[]; warnings: { code: string; message: string }[] }): void => {
      seen.push(...r.errors, ...r.warnings);
    };
    take(validateReturn("941", { ...base941(), totalDeposits: 20000 }));
    take(validateReturn("941", { ...base941(), depositSchedule: "lessThan2500", monthlyLiability: undefined }));
    take(validateReturn("944", { ...base944(), irsNotifiedToFile944: false }));
    take(validateReturn("944", { ...base944(), wages: 100000, ssWages: 100000, medicareWages: 100000, totalDeposits: 0, depositSchedule: "monthly", monthlyLiability: undefined }));
    take(validateReturn("941-X", { ...base941X(), processType: "claim" }));
    take(validateReturn("941-X", { ...base941X(), ssWages: { corrected: 90000, previous: 100000 }, medicareWages: { corrected: 90000, previous: 100000 }, dateDiscovered: undefined }));
    take(validateReturn("941", { ...base941(), ssWages: 10000, medicareWages: 100000 }));
    take(validateReturn("941-X", { ...base941X(), wages: { corrected: 90000, previous: 100000 }, fitWithheld: { corrected: 11000, previous: 10000 } }));
    take(validateReturn("4868", { ...base4868(), payment: { method: "achDebit", requestedPaymentDate: "2099-01-01" } }));
    take(validateReturn("4868", { ...base4868(), nonresidentNoWithholding: true, outOfCountry: true }));
    const codes = seen.map((s) => s.code);
    expect(codes).toEqual(expect.arrayContaining(["F941-W10", "F941-W31", "F941-W01", "F944-W01", "F944-051", "F941X-002", "F941X-W05", "F941X-W06", "F4868-W06", "F4868-W10"]));
    expect(seen.flatMap((s) => hits(s.message).map((h) => `${s.code} [${h}] ${s.message}`))).toEqual([]);
  });
});
