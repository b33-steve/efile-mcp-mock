# Security policy

**This is a mock server.** It does not file with the IRS, does not connect to any IRS system, and is for test data only. The local npm package makes no network calls at runtime. Neither copy stores anything on disk. On the hosted sandbox, request contents are not logged. We count anonymous usage (which tool, a known AI client name, form type and error type) to improve the sandbox; the counts include no IP addresses or request contents.

## Reporting a vulnerability

Email **hello@efile.technology** with the subject "mcp-efile-mock security". Please include the version, steps to reproduce, and the impact you expect. We will acknowledge reports on a best-effort basis; this is a small project with no bug bounty or guaranteed response time.

Please do not open a public issue for a suspected vulnerability until we have had a chance to respond.

## What not to send

- **No real taxpayer data.** Never include real EINs, SSNs, bank account numbers, names or addresses in a report, issue, or pull request. Use obviously fake values (EINs starting `00`, SSNs like `000-00-0000`).
- **No credentials.** Never send IRS credentials, e-Services material, X.509 certificates, or schema packages obtained through the IRS Secure Object Repository.

## Scope

In scope: the code in this repository (for example, path handling when loading local schema files, unsafe input handling in the MCP tools, dependency problems that affect this server).

Out of scope: the accuracy of tax rules or IRS rule codes (they are illustrative; see the README), and anything about the real IRS e-file systems.

## Not for production use

Do not use this software to prepare, validate or transmit real returns. It is not IRS-approved and its output is not schema-valid IRS XML.
