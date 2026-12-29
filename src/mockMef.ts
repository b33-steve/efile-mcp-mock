/**
 * In-memory MOCK of IRS MeF. No network, no persistence, no credentials.
 * Submission IDs mimic the documented 20-character shape (6-digit EFIN + year +
 * Julian day + 7 lowercase alphanumerics) using a fake EFIN of 000000.
 * The 7-character suffix carries the outcome the mock decided at submit time plus a short keyed
 * checksum, so get_acknowledgement still works when the in-memory record is on another server instance.
 * Acknowledgement rule codes below are ILLUSTRATIVE and are not authoritative IRS rule numbers.
 */
import { createHmac } from "node:crypto";
import type { Issue } from "./types.js";
import { err } from "./types.js";
import type { Header } from "./header.js";
import { buildAckXml, buildTransmission, type Transmission } from "./transmission.js";

export type AckStatus = "Received" | "Processing" | "Accepted" | "Rejected";

export interface MockSubmission {
  submissionId: string;
  formType: string;
  ein: string;
  taxYear: number;
  period: string;
  receivedAt: string;
  xmlBytes: number;
  messageId: string;
  etin: string;
  testIndicator: "T" | "P";
}

export interface Acknowledgement {
  submissionId: string;
  status: AckStatus;
  /** "StatusRecord" (Received/Processing) is not proof of acceptance; "Acknowledgement" is the final Accepted/Rejected file. */
  kind: "StatusRecord" | "Acknowledgement";
  /** Absent when the acknowledgement was rebuilt from the submission ID alone. */
  messageId?: string;
  testIndicator: "T" | "P";
  mock: true;
  ackTimestamp?: string;
  /** Present when the acknowledgement was rebuilt from the submission ID (details not in memory). */
  note?: string;
  errors: Issue[];
  warnings: Issue[];
}

interface Record_ {
  submission: MockSubmission;
  finalStatus: "Accepted" | "Rejected";
  errors: Issue[];
  warnings: Issue[];
  pollsRemaining: number;
}

export interface MockMefOptions {
  /** Number of get_acknowledgement polls that answer "Processing" before the final ack. Default 0. */
  pollsBeforeReady?: number;
  now?: () => Date;
  /** Software IDs that "passed testing" for production-indicator submissions (R0000-904-03). Default: none. */
  passedSoftwareIds?: string[];
  /** If true, a 941-X with no accepted original 941 for the same EIN/year/quarter in this mock is rejected. Default false (warning only). */
  requirePrior941For941X?: boolean;
  /** Keep at most this many submissions in memory; the oldest are dropped first. Default: unlimited. */
  maxRecords?: number;
}

export const FAKE_EFIN = "000000";

/**
 * Key for the submission-ID checksum. Forging a mock acknowledgement has no consequence (this is a practice
 * server and nothing leaves it), so a fixed built-in key is fine; SANDBOX_ACK_KEY overrides it if set.
 */
const BUILTIN_ACK_KEY = "efile-sandbox-practice-ack-v1";
const ackKey = (): string => process.env.SANDBOX_ACK_KEY || BUILTIN_ACK_KEY;

/** Extension forms (CL-198): their acknowledgement must keep carrying the "nothing was filed" notice. */
export const EXTENSION_FORMS: ReadonlySet<string> = new Set(["4868", "7004"]);

interface Outcome {
  status: "Accepted" | "Rejected";
  testIndicator: "T" | "P";
  extension: boolean;
}

/** One-letter outcome code in the submission ID suffix (a-h): bit 0 rejected, bit 1 production indicator, bit 2 extension form. */
const OUTCOME_LETTERS = "abcdefgh";
const encodeOutcome = (o: Outcome): string => OUTCOME_LETTERS[(o.status === "Rejected" ? 1 : 0) + (o.testIndicator === "P" ? 2 : 0) + (o.extension ? 4 : 0)]!;

/** 4 base36 characters of HMAC-SHA256 over the 13-digit prefix, the outcome letter and the 2-character nonce. */
function checksum(body: string): string {
  const mac = createHmac("sha256", ackKey()).update(body).digest();
  return (mac.readUInt32BE(0) % 36 ** 4).toString(36).padStart(4, "0");
}

/**
 * Outcome decoded from a submission ID alone (no server state), or undefined if the ID is not a
 * well-formed sandbox ID with a valid checksum.
 */
export function decodeSubmissionId(id: string): Outcome | undefined {
  const m = /^(\d{13})([a-h])([0-9a-z]{2})([0-9a-z]{4})$/.exec(id);
  if (!m) return undefined;
  const [, prefix, code, nonce, sum] = m as unknown as [string, string, string, string, string];
  if (checksum(`${prefix}${code}${nonce}`) !== sum) return undefined;
  const bits = OUTCOME_LETTERS.indexOf(code);
  return { status: bits & 1 ? "Rejected" : "Accepted", testIndicator: bits & 2 ? "P" : "T", extension: (bits & 4) !== 0 };
}

/** Test EIN that always triggers an EIN/name-control style rejection. */
export const REJECT_EIN = "99-9999999";

export class MockMef {
  private readonly records = new Map<string, Record_>();
  private seq = 0;
  private readonly pollsBeforeReady: number;
  private readonly now: () => Date;
  private readonly passedSoftwareIds: Set<string>;
  private readonly requirePrior941For941X: boolean;
  private readonly maxRecords: number;

  constructor(opts: MockMefOptions = {}) {
    this.passedSoftwareIds = new Set(opts.passedSoftwareIds ?? []);
    this.requirePrior941For941X = opts.requirePrior941For941X ?? false;
    this.pollsBeforeReady = opts.pollsBeforeReady ?? 0;
    this.maxRecords = opts.maxRecords ?? Number.POSITIVE_INFINITY;
    this.now = opts.now ?? (() => new Date());
  }

  /** Builds a new 20-character submission ID from the current sequence counter (bumped in submit). */
  private newId(d: Date, outcome: string): string {
    const start = Date.UTC(d.getUTCFullYear(), 0, 0);
    const julian = Math.floor((d.getTime() - start) / 86_400_000);
    const prefix = `${FAKE_EFIN}${d.getUTCFullYear()}${String(julian).padStart(3, "0")}`;
    // 2-character nonce from the counter keeps IDs distinct within an instance (wraps after 1296 per day and outcome).
    const nonce = (this.seq % 36 ** 2).toString(36).padStart(2, "0");
    return `${prefix}${outcome}${nonce}${checksum(`${prefix}${outcome}${nonce}`)}`;
  }

  private newMessageId(etin: string, d: Date): string {
    const start = Date.UTC(d.getUTCFullYear(), 0, 0);
    const julian = Math.floor((d.getTime() - start) / 86_400_000);
    return `${etin}${d.getUTCFullYear()}${String(julian).padStart(3, "0")}${String(this.seq).padStart(8, "0")}`;
  }

  submit(args: {
    formType: string;
    ein: string;
    taxYear: number;
    period: string;
    xml: string;
    validationErrors: Issue[];
    validationWarnings: Issue[];
    forceReject?: boolean;
    /** Return header from the input data, if any. Absent means a default test transmission (ETIN 00000). */
    header?: Header;
  }): { submissionId: string; status: "Received"; receivedAt: string; transmission: Transmission } {
    const at = this.now();
    const etin = args.header?.etin ?? "00000";
    const testIndicator = args.header?.testIndicator === "production" ? "P" : "T";
    this.seq += 1;
    const messageId = this.newMessageId(etin, at);
    const errors: Issue[] = [...args.validationErrors];

    if (args.ein === REJECT_EIN) {
      errors.push(err("R0000-504-01", "filer.ein", "EIN and business name do not match IRS records (mock rule)"));
    }
    const dup = [...this.records.values()].find(
      (r) =>
        r.finalStatus === "Accepted" &&
        r.submission.formType === args.formType &&
        r.submission.ein === args.ein &&
        r.submission.taxYear === args.taxYear &&
        r.submission.period === args.period,
    );
    if (dup) {
      errors.push(err("R0000-902-01", "(return)", `Duplicate: an accepted return already exists (submission ${dup.submission.submissionId}) (mock rule)`));
    }
    if (testIndicator === "P" && !(args.header && this.passedSoftwareIds.has(args.header.softwareId))) {
      errors.push(err("R0000-904-03", "header.softwareId", "Software ID in the Return Header must have passed testing for the form family and tax year"));
    }
    if (args.formType === "941-X") {
      const prior = [...this.records.values()].find(
        (r) => r.finalStatus === "Accepted" && r.submission.formType === "941" && r.submission.ein === args.ein && r.submission.taxYear === args.taxYear && args.period.startsWith(`${r.submission.period}-`),
      );
      if (!prior && this.requirePrior941For941X) {
        errors.push(err("R941X-001", "(return)", "No accepted original Form 941 for this EIN/year/quarter exists in this mock (illustrative)"));
      } else if (!prior) {
        args.validationWarnings = [...args.validationWarnings, err("R941X-W01", "(return)", "No accepted original Form 941 for this EIN/year/quarter was found in this sandbox; ATS-style standalone 941-X is allowed")];
      }
    }
    const attachments = (args.header?.attachments ?? []).map((x) => `${x.description.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`);
    const transmit = (submissionId: string) =>
      buildTransmission({
        messageId,
        etin,
        softwareId: args.header?.softwareId,
        testIndicator,
        timestamp: at.toISOString(),
        submissions: [{ submissionId, formType: args.formType, taxYear: args.taxYear, xml: args.xml, attachments }],
      });
    // The outcome is part of the submission ID, so decide it first (transmission issues do not depend on the ID value),
    // then build the transmission with the real ID.
    errors.push(...transmit("0".repeat(20)).issues);
    if (args.forceReject && errors.length === 0) {
      errors.push(err("X0000-005-01", "(transmission)", "Forced rejection requested for testing (mock rule)"));
    }
    const finalStatus = errors.length > 0 ? "Rejected" : "Accepted";
    const submissionId = this.newId(at, encodeOutcome({ status: finalStatus, testIndicator, extension: EXTENSION_FORMS.has(args.formType) }));
    const transmission = transmit(submissionId);

    this.records.set(submissionId, {
      submission: {
        submissionId,
        formType: args.formType,
        ein: args.ein,
        taxYear: args.taxYear,
        period: args.period,
        receivedAt: at.toISOString(),
        xmlBytes: Buffer.byteLength(args.xml, "utf8"),
        messageId,
        etin,
        testIndicator,
      },
      finalStatus,
      errors,
      warnings: args.validationWarnings,
      pollsRemaining: this.pollsBeforeReady,
    });
    while (this.records.size > this.maxRecords) {
      const oldest = this.records.keys().next().value;
      if (oldest === undefined) break;
      this.records.delete(oldest);
    }
    return { submissionId, status: "Received", receivedAt: at.toISOString(), transmission };
  }

  /** Form type of a stored submission, if it is still in memory. */
  getFormType(submissionId: string): string | undefined {
    return this.records.get(submissionId)?.submission.formType;
  }

  /** True if the submission is an extension form (4868/7004), from memory or from the submission ID. */
  isExtensionSubmission(submissionId: string): boolean {
    const ft = this.records.get(submissionId)?.submission.formType;
    return ft !== undefined ? EXTENSION_FORMS.has(ft) : (decodeSubmissionId(submissionId)?.extension ?? false);
  }

  getAcknowledgement(submissionId: string): Acknowledgement | undefined {
    const r = this.records.get(submissionId);
    if (!r) return this.statelessAcknowledgement(submissionId);
    if (r.pollsRemaining > 0) {
      r.pollsRemaining -= 1;
      return { submissionId, status: "Processing", kind: "StatusRecord", messageId: r.submission.messageId, testIndicator: r.submission.testIndicator, mock: true, errors: [], warnings: [] };
    }
    return {
      submissionId,
      status: r.finalStatus,
      kind: "Acknowledgement",
      messageId: r.submission.messageId,
      testIndicator: r.submission.testIndicator,
      mock: true,
      ackTimestamp: this.now().toISOString(),
      errors: r.errors,
      warnings: r.warnings,
    };
  }

  /**
   * Acknowledgement rebuilt from the submission ID alone, for an ID whose record is not in this instance's memory
   * (another serverless instance, evicted, or restarted). Returns undefined if the ID's checksum is not valid.
   * The message ID and the rule details are not in the ID, so a rejection carries a note instead of rule codes.
   */
  private statelessAcknowledgement(submissionId: string): Acknowledgement | undefined {
    const o = decodeSubmissionId(submissionId);
    if (!o) return undefined;
    return {
      submissionId,
      status: o.status,
      kind: "Acknowledgement",
      testIndicator: o.testIndicator,
      mock: true,
      ackTimestamp: this.now().toISOString(),
      errors: [],
      warnings: [],
      ...(o.status === "Rejected"
        ? { note: "This sandbox submission was rejected. The rule details were not kept on this server instance; run validate_return on the same data to see the errors, or submit again." }
        : { note: "Rebuilt from the submission ID; the message ID and warnings from the original submit are not kept on this server instance." }),
    };
  }

  /** Same as getAcknowledgement, rendered as ILLUSTRATIVE acknowledgement / status-record XML. */
  getAcknowledgementXml(submissionId: string): string | undefined {
    const a = this.getAcknowledgement(submissionId);
    if (!a) return undefined;
    return buildAckXml(a);
  }
}
