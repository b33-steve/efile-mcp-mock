import type { z } from "zod";
import { basisOf } from "./rules.js";

export interface Issue {
  /** MeF-style rule identifier. ILLUSTRATIVE: these are not official IRS business rule numbers. */
  code: string;
  path: string;
  message: string;
  /** "illustrative" unless the code is taken from an IRS document in server/schemas/ (see rules.ts). */
  basis: string;
  /** Input field names the issue is about, when the issue is about several (for example ignored keys). */
  fields?: string[];
}

export interface ValidationResult {
  valid: boolean;
  errors: Issue[];
  warnings: Issue[];
  /** Derived values (dollars) recomputed from the input; absent if schema validation failed. */
  computed?: Record<string, number | string>;
}

export interface FormDef<T = unknown> {
  id: string;
  title: string;
  period: "quarterly" | "annual" | "extension";
  /** Software ID / signature rule family. */
  family: import("./header.js").Family;
  /** What identity().ein holds. SSN-keyed forms (4868) carry a fake SSN there. Default EIN. */
  idKind?: "EIN" | "SSN";
  description: string;
  schema: z.ZodType<T, unknown>;
  /** Business-rule checks after the schema passed. Pushes to errors/warnings. */
  check(data: T, errors: Issue[], warnings: Issue[]): Record<string, number | string>;
  /** ILLUSTRATIVE XML (not schema-valid). */
  toXml(data: T, computed: Record<string, number | string>, timestamp: string): string;
  /** Identity of the filing period, used by the mock MeF for duplicate detection. */
  identity(data: T): { ein: string; taxYear: number; period: string };
}

export const err = (code: string, path: string, message: string): Issue => ({ code, path, message, basis: basisOf(code) });
