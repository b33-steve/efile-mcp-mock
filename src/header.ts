/**
 * Return header model (Software ID, ETIN, test indicator, signature option, ERO/signer) and the
 * EIN prefix rule. MOCK: fake values only. Rule codes are ILLUSTRATIVE except those listed in rules.ts.
 *
 * Facts used (from the maintainer's unpublished research notes; Pub 5078 is not in schemas/, so items attributed to it are illustrative):
 *  - Software ID is 8 digits, first two = tax year (Pub 4164, in schemas/).
 *  - 94x Annual IDs look like YY88NNNN, 94x Quarterly YY99NNNN (Pub 5078, illustrative).
 *  - ETIN is 5 digits, EFIN 6 digits (Pub 4164).
 *  - Federal business test EINs must begin "00" (R0000-148 per Pub 5078; code kept but labeled illustrative here).
 *  - 94x ATS EIN range 00-3000000..00-3999999 (Pub 5078, illustrative).
 */
import { z } from "zod";
import { err, type Issue } from "./types.js";
import { isoDate } from "./money.js";
import type { XNode } from "./xml.js";

export type Family = "94x-quarterly" | "94x-annual" | "7004" | "1040-ext";

const ipv4 = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,3}){3}$/, "IPv4 address like 192.168.2.1")
  .refine((s) => s.split(".").every((o) => Number(o) <= 255), "octet above 255");

export const headerSchema = z
  .object({
    /** 8 digits, first two = tax year. Use a fake value. */
    softwareId: z.string().regex(/^\d{8}$/, "Software ID is 8 digits (first two = tax year)"),
    /** 5-digit transmitter number. Use a fake value. */
    etin: z.string().regex(/^\d{5}$/, "ETIN is 5 digits"),
    /** "test" = Assurance Testing System style transmission; "production" is simulated only, nothing is sent. */
    testIndicator: z.enum(["test", "production"]).default("test"),
    /** Apply the per-family ATS EIN ranges (94x only) on top of the "00" prefix rule. */
    atsMode: z.boolean().default(false),
    transmitterIp: ipv4.optional(),
    signatureOption: z.enum(["PINNumber", "BinaryAttachment8453"]).optional(),
    pinEnteredBy: z.enum(["ERO", "Taxpayer"]).optional(),
    /** 5-digit PIN, fake value. */
    practitionerPin: z.string().regex(/^\d{5}$/, "PIN is 5 digits").optional(),
    taxpayerPin: z.string().regex(/^\d{5}$/, "PIN is 5 digits").optional(),
    ero: z.object({ efin: z.string().regex(/^\d{6}$/, "EFIN is 6 digits"), firmName: z.string().trim().min(1).max(60) }).strict().optional(),
    signer: z.object({ name: z.string().trim().min(1).max(60), title: z.string().trim().min(1).max(60), dateSigned: isoDate }).strict().optional(),
    /** Descriptions of binary attachments (PDFs) in the submission, e.g. "8453-EMP Signature Document". */
    attachments: z.array(z.object({ description: z.string().trim().min(1).max(100) }).strict()).default([]),
    /** ACH Debit Agreement indicator (non-ERO payment authorization, 7004 / 4868). */
    achDebitAgreement: z.boolean().optional(),
  })
  .strict();

export type Header = z.infer<typeof headerSchema>;

export const EIGHT_453_EMP = "8453-EMP Signature Document";

export interface HeaderContext {
  family: Family;
  taxYear: number;
  /** EIN or fake SSN of the filer. */
  id: string;
  idKind: "EIN" | "SSN";
}

const is94x = (f: Family) => f === "94x-quarterly" || f === "94x-annual";

/** The "00" EIN prefix rule plus header-dependent checks. `header` undefined means "treat as a test transmission". */
export function checkHeader(ctx: HeaderContext, header: Header | undefined, errors: Issue[], warnings: Issue[]): void {
  const production = header?.testIndicator === "production";

  if (ctx.idKind === "EIN") {
    const prefix = ctx.id.slice(0, 2);
    if (!production && prefix !== "00") {
      errors.push(err("R0000-148", "filer.ein", "Test transmissions require an EIN beginning with 00 (sandbox rule; code is illustrative here, sourced from Pub 5078 which is not in schemas/)"));
    }
    if (production && prefix === "00") {
      errors.push(err("HDR-011", "filer.ein", "EINs beginning 00 are test-only values and cannot be used with the production indicator (illustrative)"));
    }
    if (header?.atsMode && is94x(ctx.family) && !production && prefix === "00") {
      const n = Number(ctx.id.slice(3));
      if (n < 3_000_000 || n > 3_999_999) {
        errors.push(err("HDR-012", "filer.ein", "ATS mode: 94x test EINs must be in 00-3000000..00-3999999 (range from Pub 5078; illustrative)"));
      }
    }
  }
  if (!header) return;

  if (!header.softwareId.startsWith(String(ctx.taxYear % 100).padStart(2, "0"))) {
    errors.push(err("HDR-001", "header.softwareId", `Software ID must start with the two-digit tax year (${String(ctx.taxYear % 100).padStart(2, "0")}) (Pub 4164: first two positions identify the tax year)`));
  }
  const mid = header.softwareId.slice(2, 4);
  if (ctx.family === "94x-quarterly" && mid !== "99") {
    errors.push(err("HDR-002", "header.softwareId", "94x Quarterly Software IDs have the form YY99NNNN (Pub 5078; illustrative)"));
  }
  if (ctx.family === "94x-annual" && mid !== "88") {
    errors.push(err("HDR-002", "header.softwareId", "94x Annual Software IDs have the form YY88NNNN (Pub 5078; illustrative)"));
  }
  if (production) {
    warnings.push(err("HDR-W10", "header.testIndicator", "Production indicator is simulated only: this sandbox never transmits anything. A production submission also needs a Software ID that passed testing (R0000-904-03)"));
  }

  const sig = header.signatureOption;
  if (sig === undefined) {
    if (header.pinEnteredBy || header.practitionerPin || header.taxpayerPin) {
      warnings.push(err("HDR-W20", "header.signatureOption", "PIN fields supplied without a signatureOption; they will be ignored"));
    }
    return;
  }
  const allZero = (p: string) => /^0+$/.test(p);
  const pinCode = is94x(ctx.family) ? "R0000-185" : "HDR-023";
  if (is94x(ctx.family) && !header.attachments.some((a) => a.description === EIGHT_453_EMP)) {
    errors.push(err("R0000-183-01", "header.attachments", `SignatureOption is set, so an attachment described "${EIGHT_453_EMP}" must be present`));
  }
  if (sig === "PINNumber") {
    if (!header.pinEnteredBy) errors.push(err("HDR-020", "header.pinEnteredBy", "signatureOption PINNumber needs pinEnteredBy (ERO or Taxpayer) (illustrative)"));
    if (header.pinEnteredBy === "ERO") {
      if (!header.practitionerPin) errors.push(err("HDR-021", "header.practitionerPin", "pinEnteredBy ERO needs practitionerPin (illustrative)"));
      if (!header.ero) errors.push(err("HDR-031", "header.ero", "pinEnteredBy ERO needs the ero block (efin, firmName) (illustrative)"));
    }
    if (header.pinEnteredBy === "Taxpayer" && !header.taxpayerPin) errors.push(err("HDR-022", "header.taxpayerPin", "pinEnteredBy Taxpayer needs taxpayerPin (illustrative)"));
  }
  for (const [k, v] of [["practitionerPin", header.practitionerPin], ["taxpayerPin", header.taxpayerPin]] as const) {
    if (v && allZero(v)) errors.push(err(k === "practitionerPin" ? pinCode : "HDR-024", `header.${k}`, `${k} must not be all zeros`));
  }
  if (!header.signer) errors.push(err("HDR-030", "header.signer", "A signature option is set, so the signer block (name, title, dateSigned) is required (illustrative)"));
}

/** Illustrative XML nodes for the header fields. */
export function headerNodes(h: Header | undefined): XNode[] {
  if (!h) return [];
  const n: XNode[] = [
    ["SoftwareId", h.softwareId],
    ["OriginatorETIN", h.etin],
    ["TestInd", h.testIndicator === "test" ? "T" : "P"],
  ];
  if (h.transmitterIp) n.push(["IPAddress", h.transmitterIp]);
  if (h.signatureOption) n.push(["SignatureOptionCd", h.signatureOption]);
  if (h.pinEnteredBy) n.push(["PINEnteredByCd", h.pinEnteredBy]);
  if (h.practitionerPin) n.push(["PractitionerPIN", h.practitionerPin]);
  if (h.taxpayerPin) n.push(["TaxpayerPIN", h.taxpayerPin]);
  if (h.achDebitAgreement !== undefined) n.push(["ACHDebitAgreementInd", h.achDebitAgreement ? "X" : "false"]);
  if (h.ero) n.push(["ERO", [["EFIN", h.ero.efin], ["FirmNm", h.ero.firmName]]]);
  if (h.signer) n.push(["Signer", [["NameTxt", h.signer.name], ["TitleTxt", h.signer.title], ["DateSigned", h.signer.dateSigned]]]);
  return n;
}
