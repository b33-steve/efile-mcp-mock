import type { FormDef, Issue, ValidationResult } from "./types.js";
import { err } from "./types.js";
import { form941 } from "./forms/f941.js";
import { form940 } from "./forms/f940.js";
import { form944 } from "./forms/f944.js";
import { form941X } from "./forms/f941x.js";
import { form4868 } from "./forms/f4868.js";
import { form7004 } from "./forms/f7004.js";
import { checkHeader, type Header } from "./header.js";
import { ignoredFilerKeys } from "./forms/shared.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FORMS: Record<string, FormDef<any>> = { "941": form941, "941-X": form941X, "944": form944, "4868": form4868, "7004": form7004, "940": form940 };

/** Forms this company cannot file (no authorization/access). Never implement or enable. */
export const UNAVAILABLE_FORMS = ["940", "945", "1120-S", "8868"] as const;

/** Form types exposed through MCP tools: everything except the forms this version of the mock does not expose. */
export const FORM_IDS = Object.keys(FORMS).filter((k) => !(UNAVAILABLE_FORMS as readonly string[]).includes(k)) as [string, ...string[]];

/** Forms the IRS schema work targets. All have illustrative XML generation; real XSDs must be supplied from the IRS SOR. */
export const SCHEMA_TARGETS = ["941", "944", "4868", "7004"] as const;

export const PLANNED_FORMS = [
  { formType: "943", status: "planned", note: "Agricultural employers; not implemented" },
] as const;

export function getForm(formType: string): FormDef | undefined {
  return FORMS[formType];
}

/** Forms whose `filer` block uses filerSchema (not strict, so unknown keys are dropped with a warning). */
const FILER_SCHEMA_FORMS: ReadonlySet<string> = new Set(["941", "941-X", "940", "944"]);

export function validateReturn(formType: string, data: unknown): ValidationResult {
  const form = getForm(formType);
  if (!form) {
    return { valid: false, errors: [err("UNSUPPORTED_FORM", "formType", `Unsupported form type '${formType}'`)], warnings: [] };
  }
  const parsed = form.schema.safeParse(data);
  if (!parsed.success) {
    const errors: Issue[] = parsed.error.issues.map((i) => err("SCHEMA", i.path.join(".") || "(root)", i.message));
    return { valid: false, errors, warnings: [] };
  }
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const computed = form.check(parsed.data, errors, warnings);
  if (FILER_SCHEMA_FORMS.has(formType)) {
    const ignored = ignoredFilerKeys(data);
    if (ignored.length > 0) {
      warnings.push({
        ...err("FILER-IGNORED", "filer", `Ignored filer fields: ${ignored.join(", ")}. Use filer.address {line1, city, state, zip} and filer.tradeName`),
        fields: ignored.map((k) => `filer.${k}`),
      });
    }
  }
  const ident = form.identity(parsed.data);
  const idKind = form.idKind ?? "EIN";
  const header = (parsed.data as { header?: Header }).header;
  checkHeader({ family: form.family, taxYear: ident.taxYear, id: ident.ein, idKind }, header, errors, warnings);
  if (idKind === "EIN" && !ident.ein.startsWith("00-") && ident.ein !== "99-9999999") {
    warnings.push(err("MOCK-W01", "filer.ein", "This is a sandbox-only prototype: use obviously fake test EINs (00-0000000), never real taxpayer identifiers"));
  }
  if (idKind === "SSN" && ident.ein !== "000-00-0000") {
    warnings.push(err("MOCK-W02", "taxpayer.ssn", "This is a sandbox-only prototype: use obviously fake SSNs (000-00-0000), never real taxpayer identifiers"));
  }
  return { valid: errors.length === 0, errors, warnings, computed };
}

/** Build illustrative XML. Returns null with the validation result if the input fails schema parsing. */
export function buildReturnXml(
  formType: string,
  data: unknown,
  timestamp: string = new Date().toISOString(),
): { xml: string | null; validation: ValidationResult } {
  const validation = validateReturn(formType, data);
  const form = getForm(formType);
  if (!form || !validation.computed) return { xml: null, validation };
  const parsed = form.schema.parse(data);
  return { xml: form.toXml(parsed, validation.computed, timestamp), validation };
}
