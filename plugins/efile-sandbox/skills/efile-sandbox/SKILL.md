---
name: efile-sandbox
description: Use when someone wants to practice or prototype an e-file workflow for Forms 941, 941-X, 944 or 7004 with test data, using the efile.technology sandbox server (mcp-efile-mock). Sandbox only; nothing is sent to the IRS.
---

# efile sandbox

**Sandbox: test data only; nothing is sent to the IRS.** It cannot file, extend or pay anything.

## Rules

- Use fake identifiers only: an EIN beginning `00` (for example `00-0000000`), SSN `000-00-0000`, routing number `000000000`.
- If the person gives you a real-looking identifier, a real client's return or their documents, do not pass any of it to a tool, even edited or with names removed. Ask for made-up test values.
- Say "the sandbox accepted" or "the sandbox rejected". Never say a return was filed, or that the IRS accepted or rejected it.
- Most rule codes are illustrative (each result states its `basis`). The XML is not IRS schema-valid unless `xsd.status` is `valid`.
- No tax advice. Send judgments about amounts, eligibility, penalties or elections to a qualified person.

## Setup

If the sandbox tools are not available, add the server (needs Node 22 or later):

```bash
claude mcp add efile-sandbox -- npx -y mcp-efile-mock@0.2.0
```

## Workflow

1. `list_supported_forms`: read the input fields for the form.
2. `validate_return` with `formType` and `data`. Show the errors, warnings and computed totals.
3. If it is not valid, fix the source data with the person. Do not change a figure only to make an error go away.
4. Show the person a summary and ask them to confirm.
5. `mock_submit_return` once. Keep the `submissionId`.
6. `get_acknowledgement` with that `submissionId` and report the status and any errors as returned.

## Sample Form 941 (all fake)

```json
{
  "filer": { "ein": "00-0000000", "businessName": "Test Co Mock" },
  "taxYear": 2025,
  "quarter": 1,
  "numberOfEmployees": 5,
  "wages": 100000,
  "fitWithheld": 10000,
  "ssWages": 100000,
  "medicareWages": 100000,
  "totalDeposits": 25300,
  "depositSchedule": "monthly",
  "monthlyLiability": { "month1": 8433.33, "month2": 8433.33, "month3": 8433.34 }
}
```

## Sample Form 7004 (all fake)

```json
{
  "filer": { "ein": "00-0000000", "businessName": "Test Co Mock", "address": { "line1": "1 Mock St", "city": "Nowhere", "state": "ZZ", "zip": "00000" } },
  "returnType": "1120",
  "taxYear": 2026,
  "taxPeriodEnd": "2026-12-31",
  "tentativeTotalTax": 10000,
  "totalPayments": 10000
}
```

## Practice rejections

| Try this | Code the sandbox returns |
|---|---|
| Change `monthlyLiability.month1` to `1` | `F941-032` |
| Submit the same accepted return twice | `R0000-902-01` |
| Pass `forceReject: true` to `mock_submit_return` | `X0000-005-01` |
| Use EIN `99-9999999` | `R0000-504-01` and `R0000-148` |

## Building your own integration

This sandbox shows the shape of an e-file workflow. It is not the efile.technology API. API docs: https://efile.technology/docs
