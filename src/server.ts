import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FORMS, FORM_IDS, PLANNED_FORMS, UNAVAILABLE_FORMS, buildReturnXml, validateReturn, getForm } from "./registry.js";
import { MockMef, EXTENSION_FORMS } from "./mockMef.js";
import { validateAgainstXsd, type XsdResult } from "./xsd.js";
import { headerSchema, type Header } from "./header.js";

const MOCK_NOTICE =
  "Sandbox: test data only. Nothing is sent to the IRS. Rule codes are illustrative unless a result marks basis as an IRS document.";

const formType = z
  .enum(FORM_IDS)
  .describe(`Form to process: ${FORM_IDS.join(", ")}. Call list_supported_forms first to see each form's fields. 940, 945, 1120-S and 8868 are not available.`);
const data = z
  .record(z.string(), z.unknown())
  .describe("Return data as a JSON object using the field names shown by list_supported_forms. Unknown fields are rejected. Use fake values only: EINs start with 00 (e.g. 00-0000000), SSNs look like 000-00-0000.");

/** CL-198: extension forms must say plainly that nothing was filed and no extension was obtained. */
const EXTENSION_NOTICE = "Sandbox: nothing was filed with the IRS and no extension was obtained.";
const extNotice = (isExtension: boolean) => (isExtension ? { extensionNotice: EXTENSION_NOTICE } : {});
const MOCK_PREFIX = "Sandbox: test data only; nothing is sent to the IRS. ";

const json = (obj: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

/** Top-level field names of a zod object schema, with whether each is required. */
function fieldList(schema: unknown): { name: string; required: boolean }[] {
  const shape = (schema as { shape?: Record<string, { isOptional(): boolean }> }).shape ?? {};
  return Object.entries(shape).map(([name, f]) => ({ name, required: !f.isOptional() }));
}

const notChecked = (): XsdResult => ({ status: "not_available", errors: [], note: "XML not generated (return failed validation or business rules)" });

export interface ServerOptions {
  /** Hosted (public HTTP) mode: changes the instructions and the unknown-submission message. */
  hosted?: boolean;
}

const HOSTED_NOTE =
  " This is the public hosted sandbox: it accepts test identifiers only (EINs starting 00, SSNs starting 000) and refuses real-looking SSNs, EINs and bank numbers. Request contents are not logged. Each session has its own temporary server memory for submissions. A session is dropped after 30 idle minutes, and a submission may be gone on a later call. The acknowledgement outcome is still returned from the submission ID; if get_acknowledgement says the ID was not issued or was changed, use the exact submission ID that mock_submit_return returned.";

export function createServer(mef: MockMef = new MockMef(), opts: ServerOptions = {}): McpServer {
  const unknownId = (id: string) =>
    opts.hosted
      ? `Unknown submissionId ${id}. This ID was not issued by mock_submit_return, or it was changed. The hosted sandbox keeps submissions per session, only briefly in memory. Your client must send back the session ID it was given, and a session is dropped after 30 idle minutes. Call mock_submit_return again, or run the sandbox locally (npx -y mcp-efile-mock) for a stable session.`
      : `Unknown submissionId ${id}`;
  const server = new McpServer(
    { name: "mcp-efile-mock", version: "0.2.1" },
    {
      instructions:
        "Sandbox e-File server for IRS employment-tax and extension forms. Test data only; nothing is sent to the IRS: use fake identifiers (EINs starting 00, SSNs like 000-00-0000). Typical flow: list_supported_forms -> validate_return -> build_return_xml -> mock_submit_return -> get_acknowledgement. Never present its results as an actual IRS filing, acceptance or rejection." + (opts.hosted ? HOSTED_NOTE : ""),
    },
  );

  server.registerTool(
    "list_supported_forms",
    {
      title: "List supported forms",
      annotations: {
        title: "List supported forms",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
MOCK_PREFIX +
        "List the form types this sandbox can validate, build and submit, with each form's top-level input fields (name and whether required), the optional `header` block fields, and which forms are planned or not available. Call this first. Read-only; no side effects.",
      inputSchema: {},
    },
    async () =>
      json({
        notice: MOCK_NOTICE,
        forms: [
          ...Object.values(FORMS)
            .filter((f) => FORM_IDS.includes(f.id))
            .map((f) => ({ formType: f.id, title: f.title, period: f.period, status: "available in the sandbox", description: f.description, fields: fieldList(f.schema) })),
          ...PLANNED_FORMS,
          ...UNAVAILABLE_FORMS.map((formType) => ({ formType, status: "not available in this sandbox", note: "Not modeled in this version of the sandbox; intentionally not exposed" })),
        ],
        filerNote: "941, 941-X and 944 `filer` takes ein, businessName and optionally tradeName and address {line1, city, state (2 letters), zip (5 digits)}; the address is written to the illustrative ReturnHeader Filer USAddress. Other filer keys are ignored with a FILER-IGNORED warning.",
        headerFields: fieldList(headerSchema),
        headerNote: "Optional `header` in the return data: Software ID, ETIN, test indicator, signature option, ERO and signer. Without it the sandbox treats the return as a default test transmission. Test EINs must begin 00.",
      }),
  );

  server.registerTool(
    "validate_return",
    {
      title: "Validate return",
      annotations: {
        title: "Validate return",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
MOCK_PREFIX +
        "Check return JSON without submitting anything: input shape, line math recomputed from the inputs, deposit/liability checks, header and EIN rules. Returns `valid`, `errors` and `warnings` (each with a code, a JSON path, a message and a `basis`), `computed` totals, and `xsd` status. Read-only; stores nothing.",
      inputSchema: { formType, data },
    },
    async ({ formType: ft, data: d }) => {
      const validation = validateReturn(ft, d);
      const { xml } = validation.valid ? buildReturnXml(ft, d) : { xml: null };
      const xsd = xml ? await validateAgainstXsd(ft, xml) : notChecked();
      // XSD errors are real schema errors: surface them in errors and flip validity.
      const errors = [...validation.errors, ...xsd.errors.map((e) => ({ code: "XSD", path: e.line ? `xml:line ${e.line}` : "xml", message: e.message, basis: "IRS XSD" }))];
      return json({ notice: MOCK_NOTICE, ...extNotice(EXTENSION_FORMS.has(ft)), formType: ft, ...validation, valid: validation.valid && xsd.status !== "invalid", errors, xsd });
    },
  );

  server.registerTool(
    "build_return_xml",
    {
      title: "Build return XML",
      annotations: {
        title: "Build return XML",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
MOCK_PREFIX +
        "Validate the return and convert it to illustrative MeF-style XML. The XML uses hand-modeled element names, not the IRS schema. `xsd.status` is 'valid' or 'invalid' only if IRS XSDs are installed locally; 'not_available' means the XML was NOT schema-validated. Returns xml: null with the validation result if the input is invalid. Read-only.",
      inputSchema: { formType, data },
    },
    async ({ formType: ft, data: d }) => {
      const { xml, validation } = buildReturnXml(ft, d);
      if (xml === null) return json({ notice: MOCK_NOTICE, ...extNotice(EXTENSION_FORMS.has(ft)), xml: null, validation }, true);
      return json({ notice: MOCK_NOTICE, ...extNotice(EXTENSION_FORMS.has(ft)), xml, validation, xsd: await validateAgainstXsd(ft, xml) });
    },
  );

  server.registerTool(
    "mock_submit_return",
    {
      title: "Submit return (sandbox)",
      annotations: {
        title: "Submit return (sandbox)",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      description:
MOCK_PREFIX +
        "Submit a return to the in-memory sandbox MeF (the submitted return never leaves this process and is not persisted after exit). Returns a 20-character submission ID (13 digits + 7 lowercase letters or digits, as in MeF), a message ID and an illustrative transmission container shape (header, manifest, zip entry list). Input that fails shape validation is not submitted; business-rule failures are submitted and come back Rejected. Then call get_acknowledgement with the submission ID. Submitting the same accepted return twice is rejected as a duplicate.",
      inputSchema: {
        formType,
        data,
        forceReject: z.boolean().optional().describe("Test hook: force a rejection (code X0000-005-01) even if the return is valid"),
      },
    },
    async ({ formType: ft, data: d, forceReject }) => {
      const form = getForm(ft);
      const { xml, validation } = buildReturnXml(ft, d);
      if (!form || xml === null) {
        return json({ notice: MOCK_NOTICE, ...extNotice(EXTENSION_FORMS.has(ft)), submitted: false, reason: "Return failed schema validation; nothing transmitted", validation }, true);
      }
      const parsed = form.schema.parse(d);
      const res = mef.submit({
        formType: ft,
        ...form.identity(parsed),
        xml,
        validationErrors: validation.errors,
        validationWarnings: validation.warnings,
        forceReject,
        header: (parsed as { header?: Header }).header,
      });
      return json({ notice: MOCK_NOTICE, ...extNotice(EXTENSION_FORMS.has(ft)), submitted: true, ...res, next: "Call get_acknowledgement with this submissionId" });
    },
  );

  server.registerTool(
    "get_acknowledgement",
    {
      title: "Get acknowledgement",
      annotations: {
        title: "Get acknowledgement",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      description:
MOCK_PREFIX +
        "Fetch the sandbox result for a submission ID from mock_submit_return. `kind` is 'StatusRecord' while status is Processing (not proof of acceptance) and 'Acknowledgement' once status is Accepted or Rejected; rejected results list errors with codes and basis. Use format 'xml' for the illustrative acknowledgement XML shape. The final outcome is recoverable from the ID itself, so it works across server instances; a rejection rebuilt this way omits the rule codes (re-run validate_return). In this sandbox the result is normally final on the first call; a Processing status appears only if the server is configured with polling delays, in which case repeat the call.",
      inputSchema: {
        submissionId: z.string().regex(/^\d{13}[0-9a-z]{7}$/, "20-character submission ID from mock_submit_return"),
        format: z.enum(["json", "xml"]).default("json").describe("json (default) or xml for the illustrative acknowledgement XML"),
      },
    },
    async ({ submissionId, format }) => {
      if (format === "xml") {
        const xml = mef.getAcknowledgementXml(submissionId);
        if (!xml) return json({ notice: MOCK_NOTICE, error: unknownId(submissionId) }, true);
        return json({ notice: MOCK_NOTICE, ...extNotice(mef.isExtensionSubmission(submissionId)), xml });
      }
      const ack = mef.getAcknowledgement(submissionId);
      if (!ack) return json({ notice: MOCK_NOTICE, error: unknownId(submissionId) }, true);
      return json({ notice: MOCK_NOTICE, ...extNotice(mef.isExtensionSubmission(submissionId)), ...ack });
    },
  );

  return server;
}
