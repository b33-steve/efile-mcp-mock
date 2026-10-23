/**
 * Optional XSD validation (xmllint-wasm, pure WASM, no network).
 *
 * The official IRS MeF XSD packages are NOT publicly downloadable (IRS Pub 4163:
 * "Schemas and Business Rules are now only available through the Secure Object
 * Repository", i.e. e-Services login). Until a person with SOR access drops the
 * package in, validation reports status "not_available" -- it never pretends.
 *
 * Layout read from disk (all local):
 *   schemas/xsd/<formType>/manifest.json  { "main": "<relative path to root .xsd>", "version": "<package label>" }
 *   schemas/xsd/<formType>/**.xsd         the schema package (main + imports/includes)
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateXML } from "xmllint-wasm";

export interface XsdResult {
  status: "valid" | "invalid" | "not_available";
  schemaVersion?: string;
  errors: { message: string; line?: number }[];
  note?: string;
}

export const DEFAULT_XSD_ROOT = fileURLToPath(new URL("../schemas/xsd", import.meta.url));

function listXsd(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listXsd(p, out);
    else if (name.toLowerCase().endsWith(".xsd")) out.push(p);
  }
  return out;
}

export function hasRealSchema(formType: string, root: string = DEFAULT_XSD_ROOT): boolean {
  return existsSync(join(root, formType, "manifest.json"));
}

export async function validateAgainstXsd(formType: string, xml: string, root: string = DEFAULT_XSD_ROOT): Promise<XsdResult> {
  const dir = resolve(root, formType);
  const manifestPath = join(dir, "manifest.json");
  if (!/^[A-Za-z0-9-]+$/.test(formType) || !existsSync(manifestPath)) {
    return {
      status: "not_available",
      errors: [],
      note: "Official IRS MeF XSDs are not installed (distributed only via the IRS Secure Object Repository). XML was NOT schema-validated.",
    };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { main: string; version?: string };
  const mainPath = resolve(dir, manifest.main);
  if (relative(dir, mainPath).startsWith("..")) throw new Error("manifest.main escapes schema directory");
  const files = listXsd(dir).map((p) => ({ fileName: relative(dir, p), contents: readFileSync(p, "utf8") }));
  const mainName = relative(dir, mainPath);
  const main = files.find((f) => f.fileName === mainName);
  if (!main) throw new Error(`manifest.main '${manifest.main}' not found in ${dir}`);
  const res = await validateXML({
    xml: [{ fileName: "return.xml", contents: xml }],
    schema: [main],
    preload: files.filter((f) => f !== main),
    maxMemoryPages: 1024,
  });
  return {
    status: res.valid ? "valid" : "invalid",
    ...(manifest.version ? { schemaVersion: manifest.version } : {}),
    errors: res.errors.map((e) => ({ message: e.message, ...(e.loc ? { line: e.loc.lineNumber } : {}) })),
  };
}
