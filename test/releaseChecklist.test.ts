import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The ID grep in RELEASE_CHECKLIST.md: synthetic patterns (EINs starting 00, SSNs 000-00) are allowed under toolkit/ only.
 * The test pulls the commands out of the checklist itself, so the document is what gets tested.
 */
const checklist = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "RELEASE_CHECKLIST.md"), "utf8");
const commands = [...checklist.matchAll(/`(git grep [^`]*)`/g)].map((m) => m[1]!);
const outside = commands.find((c) => c.includes("-nE") && c.includes("exclude") && c.includes("toolkit"));
const inside = commands.find((c) => c.includes("-- toolkit") && c.includes("grep -vE"));

function run(files: Record<string, string>, cmd: string): string {
  const dir = mkdtempSync(join(tmpdir(), "checklist-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    execFileSync("git", ["add", "-A"], { cwd: dir });
    try {
      return execFileSync("bash", ["-c", cmd], { cwd: dir, encoding: "utf8" });
    } catch (e) {
      // grep exits 1 when it prints nothing
      return (e as { stdout?: string }).stdout ?? "";
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("RELEASE_CHECKLIST.md ID grep", () => {
  it("has one command for files outside toolkit/ and one for toolkit/", () => {
    expect(outside, "command for files outside toolkit/").toBeDefined();
    expect(inside, "command for toolkit/").toBeDefined();
  });

  it("allows the kit's synthetic patterns under toolkit/", () => {
    const out = run({ "toolkit/data/a.json": '{"ein":"00-1000001","ssn":"000-00-0004","spouse":"000-00-0003"}\nEIN 00-0000000\n' }, inside!);
    expect(out.trim()).toBe("");
  });

  it.each([
    ["a real-looking EIN", "12-3456789"],
    ["a real-looking SSN", "123-45-6789"],
    ["an SSN that only starts with 000", "000-12-3456"],
    ["an EIN that only contains 00", "10-0000001"],
    ["a real-looking ID on the same line as a synthetic one", "00-1000001 and 12-3456789"],
  ])("still fails %s under toolkit/", (_label, text) => {
    const out = run({ "toolkit/data/a.json": `{"x":"${text}"}\n` }, inside!);
    expect(out.trim()).not.toBe("");
  });

  it("does not let toolkit/ patterns hide anything outside toolkit/", () => {
    const files = { "src/a.ts": 'const ein = "12-3456789";\n', "README.md": "SSN 000-00-0001\n" };
    const out = run(files, outside!);
    expect(out).toContain("src/a.ts");
    expect(out).toContain("README.md");
  });

  it("leaves files under toolkit/ to the toolkit command", () => {
    const out = run({ "toolkit/data/a.json": '{"x":"12-3456789"}\n', "src/ok.ts": "const a = 1;\n" }, outside!);
    expect(out.trim()).toBe("");
  });
});
