/**
 * In-memory MOCK of IRS MeF. No network, no persistence, no credentials.
 * Submission IDs mimic the documented 20-digit shape (6-digit EFIN + year +
 * Julian day + 7-digit sequence) using a fake EFIN of 000000.
 * Acknowledgement rule codes below are ILLUSTRATIVE and are not authoritative IRS rule numbers.
 */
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
  messageId: string;
  testIndicator: "T" | "P";
  mock: true;
  ackTimestamp?: string;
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

  private newId(d: Date): string {
    const start = Date.UTC(d.getUTCFullYear(), 0, 0);
    const julian = Math.floor((d.getTime() - start) / 86_400_000);
    this.seq += 1;
    return `${FAKE_EFIN}${d.getUTCFullYear()}${String(julian).padStart(3, "0")}${String(this.seq).padStart(7, "0")}`;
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
    const submissionId = this.newId(at);
    const etin = args.header?.etin ?? "00000";
    const testIndicator = args.header?.testIndicator === "production" ? "P" : "T";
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
    const transmission = buildTransmission({
      messageId,
      etin,
      softwareId: args.header?.softwareId,
      testIndicator,
      timestamp: at.toISOString(),
      submissions: [{ submissionId, formType: args.formType, taxYear: args.taxYear, xml: args.xml, attachments: (args.header?.attachments ?? []).map((x) => `${x.description.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`) }],
    });
    errors.push(...transmission.issues);
    if (args.forceReject && errors.length === 0) {
      errors.push(err("X0000-005-01", "(transmission)", "Forced rejection requested for testing (mock rule)"));
    }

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
      finalStatus: errors.length > 0 ? "Rejected" : "Accepted",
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

  getAcknowledgement(submissionId: string): Acknowledgement | undefined {
    const r = this.records.get(submissionId);
    if (!r) return undefined;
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

  /** Same as getAcknowledgement, rendered as ILLUSTRATIVE acknowledgement / status-record XML. */
  getAcknowledgementXml(submissionId: string): string | undefined {
    const a = this.getAcknowledgement(submissionId);
    if (!a) return undefined;
    return buildAckXml(a);
  }
}
