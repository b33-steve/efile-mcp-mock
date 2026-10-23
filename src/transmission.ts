/**
 * ILLUSTRATIVE transmission container and acknowledgement XML shapes. MOCK: no zip files are written,
 * nothing is sent. The structure follows the public description in IRS Pub 4164 (schemas/pub4164):
 * one uncompressed container holding up to 100 compressed submission zips, each with
 * manifest/manifest.xml, xml/submission.xml and optional attachment/*.pdf; the SOAP header
 * carries transmitter info and the SOAP body is the transmission manifest. Element names, the message
 * ID format and everything else not stated in Pub 4164 are hand-modeled and NOT schema-valid.
 */
import { err, type Issue } from "./types.js";
import { NS, render, type XNode } from "./xml.js";

export const MAX_SUBMISSIONS_PER_CONTAINER = 100;

export interface TransmissionSubmission {
  submissionId: string;
  formType: string;
  taxYear: number;
  xml: string;
  attachments?: string[];
}

export interface TransmissionInput {
  messageId: string;
  etin: string;
  softwareId?: string;
  testIndicator: "T" | "P";
  timestamp: string;
  submissions: TransmissionSubmission[];
  /** Override the entry names present in the container (tests use this to simulate a mismatch). */
  containerEntryNames?: string[];
}

export interface Transmission {
  messageId: string;
  headerXml: string;
  manifestXml: string;
  container: { description: string; entries: { name: string; contents: string[]; bytes: number }[] };
  issues: Issue[];
}

const comment = `<!-- ILLUSTRATIVE, NOT SCHEMA-VALID. Mock transmission shape modeled on public Pub 4164 text. Nothing is transmitted to the IRS. -->`;

export function buildTransmission(t: TransmissionInput): Transmission {
  const issues: Issue[] = [];
  if (t.submissions.length === 0) issues.push(err("TRN-001", "submissions", "A transmission needs at least one submission (illustrative)"));
  if (t.submissions.length > MAX_SUBMISSIONS_PER_CONTAINER) {
    issues.push(err("TRN-002", "submissions", `A container holds at most ${MAX_SUBMISSIONS_PER_CONTAINER} submission zips (Pub 4164); this code is illustrative`));
  }
  const ids = new Set<string>();
  for (const s of t.submissions) {
    if (ids.has(s.submissionId)) issues.push(err("TRN-003", "submissions", `Duplicate SubmissionID ${s.submissionId} (illustrative)`));
    ids.add(s.submissionId);
  }
  const entries = t.submissions.map((s) => ({
    name: `${s.submissionId}.zip`,
    contents: ["manifest/manifest.xml", "xml/submission.xml", ...(s.attachments ?? []).map((a) => `attachment/${a}`)],
    bytes: Buffer.byteLength(s.xml, "utf8"),
  }));
  const present = new Set((t.containerEntryNames ?? entries.map((e) => e.name)).map((n) => n.replace(/\.zip$/, "")));
  for (const s of t.submissions) {
    if (!present.has(s.submissionId)) {
      issues.push(err("X0000-010", `submissions.${s.submissionId}`, "Manifest lists a SubmissionID with no matching zip entry in the attachment container"));
    }
  }
  const headerNodes: XNode[] = [
    [
      "TransmissionHeader",
      [
        ["MessageID", t.messageId],
        ["Timestamp", t.timestamp],
        ["TransmissionTypeCd", "SendSubmissions"],
        ["ETIN", t.etin],
        ["TestCd", t.testIndicator],
        ["TransmitterSoftwareId", t.softwareId ?? "not-provided"],
      ],
    ],
  ];
  const manifestNodes: XNode[] = [
    [
      "TransmissionManifest",
      [
        ["SubmissionCnt", t.submissions.length],
        ...t.submissions.map((s): XNode => ["SubmissionDataList", [["SubmissionId", s.submissionId], ["ReturnType", s.formType], ["TaxYr", s.taxYear], ["ZipEntryNm", `${s.submissionId}.zip`]]]),
      ],
    ],
  ];
  const wrap = (nodes: XNode[]) => [`<?xml version="1.0" encoding="UTF-8"?>`, comment, `<Envelope xmlns="${NS}">`, render(nodes, 1), `</Envelope>`, ``].join("\n");
  return {
    messageId: t.messageId,
    headerXml: wrap(headerNodes),
    manifestXml: wrap(manifestNodes),
    container: { description: "Uncompressed container zip holding compressed submission zips (shape only; no file is created)", entries },
    issues,
  };
}

export interface AckXmlInput {
  submissionId: string;
  messageId?: string;
  testIndicator: "T" | "P";
  /** "StatusRecord" is not proof of acceptance; only an "Acknowledgement" carries Accepted/Rejected. */
  kind: "StatusRecord" | "Acknowledgement";
  status: string;
  ackTimestamp?: string;
  errors: Issue[];
  warnings: Issue[];
}

/** ILLUSTRATIVE acknowledgement (or status record) XML. */
export function buildAckXml(a: AckXmlInput): string {
  const issueNodes = (tag: string, sev: string, xs: Issue[]): XNode[] =>
    xs.map((e): XNode => [tag, [["RuleNum", e.code], ["SeverityCd", sev], ["ErrorMessageTxt", e.message], ["XPathTxt", e.path], ["RuleBasisTxt", e.basis]]]);
  const nodes: XNode[] = [
    [
      a.kind === "Acknowledgement" ? "Acknowledgement" : "StatusRecord",
      [
        ["SubmissionId", a.submissionId],
        ...(a.messageId ? ([["MessageID", a.messageId]] as XNode[]) : []),
        ["TestCd", a.testIndicator],
        [a.kind === "Acknowledgement" ? "AcceptanceStatusTxt" : "SubmissionStatusTxt", a.status],
        ...(a.ackTimestamp ? ([["StatusTs", a.ackTimestamp]] as XNode[]) : []),
        ...(a.errors.length ? ([["ValidationErrorList", [["ErrorCnt", a.errors.length], ...issueNodes("ValidationError", "Reject", a.errors)]]] as XNode[]) : []),
        ...(a.warnings.length ? ([["ValidationWarningList", issueNodes("ValidationWarning", "Alert", a.warnings)]] as XNode[]) : []),
      ],
    ],
  ];
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- ILLUSTRATIVE, NOT SCHEMA-VALID. Mock ${a.kind} shape. A status record is not proof a return was accepted or rejected. -->`,
    `<AcknowledgementList xmlns="${NS}" mock="true">`,
    render(nodes, 1),
    `</AcknowledgementList>`,
    ``,
  ].join("\n");
}

