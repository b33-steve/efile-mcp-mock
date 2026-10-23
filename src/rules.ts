/**
 * Rule-code provenance. Every rule code this mock emits is ILLUSTRATIVE unless it is listed here.
 * Codes listed here appear (code and gist of the text) in an IRS document stored in server/schemas/
 * (Pub 4164). Even for these, the mock's wording and applicability are paraphrased, and the real
 * rule behavior lives in the IRS business-rule files that ship only with the SOR schema packages.
 */
export const SOURCED_RULES: Record<string, string> = {
  "R0000-183-01": "Pub 4164 (schemas/pub4164): SignatureOptionCd present => '8453-EMP Signature Document' attachment required (940, 941, 941-X, 943, 943-X, 944, 945, 945-X)",
  "R0000-185": "Pub 4164 (schemas/pub4164): Practitioner PIN in the Return Header must not be all zeros (94x family)",
  "R0000-904-03": "Pub 4164 (schemas/pub4164): Software ID in the Return Header must have passed testing for the form family and TaxYr",
  "X0000-010": "Pub 4164 (schemas/pub4164) s.1.5.6: every SubmissionID in the transmission manifest needs a matching zip entry in the attachment",
};

export type RuleBasis = "illustrative" | string;

export const basisOf = (code: string): RuleBasis => SOURCED_RULES[code] ?? "illustrative";
