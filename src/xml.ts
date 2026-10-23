/**
 * Tiny XML writer. Output built with it is ILLUSTRATIVE ONLY and NOT valid
 * against any IRS MeF schema.
 */
export type XNode = [tag: string, value: string | number | XNode[]];

export const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function render(nodes: XNode[], indent = 0): string {
  const pad = "  ".repeat(indent);
  return nodes
    .map(([tag, value]) =>
      Array.isArray(value)
        ? `${pad}<${tag}>\n${render(value, indent + 1)}\n${pad}</${tag}>`
        : `${pad}<${tag}>${esc(String(value))}</${tag}>`,
    )
    .join("\n");
}

export const NS = "urn:terragroupe:mock-efile:illustrative";

export function wrapReturn(formType: string, header: XNode[], body: XNode[], timestamp: string): string {
  const doc = render([["ReturnHeader", [["ReturnTs", timestamp], ["ReturnType", formType], ...header]]]);
  const data = render([["ReturnData", body]]);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- ILLUSTRATIVE, NOT SCHEMA-VALID. Mock output; element names modeled by hand. Treat as unvalidated unless the response xsd.status is "valid".`,
    `     Not an IRS MeF document. Do not transmit to the IRS. -->`,
    `<Return xmlns="${NS}" returnVersion="mock-0.2">`,
    doc.split("\n").map((l) => "  " + l).join("\n"),
    data.split("\n").map((l) => "  " + l).join("\n"),
    `</Return>`,
    ``,
  ].join("\n");
}
