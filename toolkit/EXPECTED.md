# Expected sandbox results

Test data only; nothing is sent to the IRS.

This file lists what the sandbox answers for each scenario in the client book. The outcomes are the sandbox's. They are not IRS results. Most rule codes are illustrative. The sandbox labels each code with its basis, and nearly all say "illustrative".

Do not share this file with your assistant before it has run a prompt. Let it find the problems first, then compare.

## How the results were produced

- The sandbox session was new. No earlier submissions were in memory.
- The filings in `data/filings.json` were validated, submitted once and acknowledged, in file order.
- The special cases, then the corrections, were run after the book in the same session.
- The sandbox rejects a second submission of a return it already accepted in the same session. If you run the book twice in one session, the second run shows duplicate rejections. Start a new session or a fresh local server to repeat a run.
- Every Form 4868 result carries the sandbox's notice that nothing was filed with the IRS and no extension was obtained, even when the return is accepted or not submitted. The Notice column repeats it, with the reminder that an extension is time to file, not time to pay.
- Warnings do not stop a return from being accepted. They are listed so you can check that your assistant reports them.
- A warning on the same return can differ between `validate_return` and the acknowledgement. The acknowledgement lists all of them.

## The client book

| ID | Client | Form | Outcome | Reject codes | Warning codes | Notice |
|---|---|---|---|---|---|---|
| S01 | Example Bakery LLC | 941 (Q3) | Accepted | none | F941-012-RND | none |
| S02 | Sample Plumbing Inc | 941 (Q3) | Accepted | none | none | none |
| S03 | Sample Plumbing Inc | 7004 | Accepted | none | none | none |
| S04 | Demo Dental Group PC | 941 (Q3) | Rejected | F941-033 | none | none |
| S05 | Demo Dental Group PC | 7004 | Rejected | F7004-009 | none | none |
| S06 | Practice Landscaping LLC | 941 (Q3) | Rejected | F941-032 | none | none |
| S07 | Practice Landscaping LLC | 7004 | Accepted | none | none | none |
| S08 | Mock Marketing Studio LLC | 941 (Q3) | Rejected | F941-017 | none | none |
| S09 | Example Florist LLC | 944 | Accepted | none | none | none |
| S10 | Sample Auto Repair LLC | 941 (Q2) | Accepted | none | none | none |
| S11 | Sample Auto Repair LLC | 941-X (Q2) | Accepted | none | F941X-W10 | none |
| S12 | Demo Consulting Group LLC | 944 | Rejected | F944-051 | none | none |
| S13 | Mock Marketing Studio LLC | 941-X (Q2) | Rejected | F941X-002 | F941X-W10, R941X-W01 | none |
| S14 | Alex Example | 4868 | Accepted | none | MOCK-W02 | Nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay. |
| S15 | Jamie Sample and Casey Sample | 4868 | Accepted | none | MOCK-W02 | Nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay. |
| S16 | Taylor Demo | 4868 | Rejected | F4868-003 | MOCK-W02 | Nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay. |

### Why each return is rejected

- S04: A semiweekly depositor must give the Schedule B total or the daily detail. The return has neither. Ask the client for the daily liability sheet.
- S05: The return pays by bank debit but carries no ACH debit agreement indicator or ERO PIN signature option. Ask the client to confirm the debit.
- S06: The three monthly liabilities do not add up to line 12. Month 2 has two digits swapped. Check the payroll report.
- S08: The workpaper's stated line 12 total is higher than the sandbox's own calculation by 270.00. The sandbox recomputes line 12 from the wages and compares. A difference of more than 1.00 is an error. Check the workpaper.
- S12: The intake flag says the IRS did not tell this client to file the annual return. The sandbox treats that as an error. A person should check whether the client was notified. Fixing this may need a different form, not a data change.
- S13: The sandbox's claim rule is for overreported tax. This correction raises tax. The correction file uses the adjustment process.
- S16: An amount is paid with the extension but no payment method is on the return. Ask the client how the payment was made.

### Why some accepted returns carry warnings

- S01 `F941-012-RND`: The stated Medicare tax figure is 0.40 off the sandbox's calculation. A difference of 1.00 or less is a warning.
- S11 `F941X-W10`: The correction adds tax, so additional tax is due with the adjustment.
- S13 `R941X-W01`: The sandbox has no accepted original quarter 2 Form 941 for this client.
- S14, S15, S16 `MOCK-W02`: The sandbox advises one specific test SSN. The book uses a different test SSN for each person so that no two extensions look like duplicates. The warning is expected.

## Special test cases

These come from `data/mock-hooks.json`. Run them after the book.

| ID | Client | Form | Outcome | Reject codes | Warning codes | Notice |
|---|---|---|---|---|---|---|
| H01 | Example Bakery LLC | 941 (Q3) | Rejected | R0000-902-01 | F941-012-RND | none |
| H02 | Example Bakery LLC | 941 (Q2) | Rejected | X0000-005-01 | none | none |
| H03 | Alex Example | 4868 | Not submitted | SCHEMA | none | Nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay. |
| H04 | Example Florist LLC | 944 | Rejected | R0000-183-01 | none | none |

- H01: The same Q3 return as S01, sent again after S01 was accepted. The sandbox rejects it as a duplicate.
- H02: A valid return sent with the `forceReject` test hook. The rejection comes from the hook, not from the data.
- H03: The test SSN has the wrong shape (one digit is missing). The data fails shape checks, so the sandbox does not take the submission. `get_acknowledgement` has nothing to return.
- H04: A signature option is set but no signature document is attached. This is one of the few codes the sandbox labels with a source document in its basis. Treat it as a teaching example.

## Corrections

These come from `data/corrections.json`. Run them after the book. Each fixes a rejected return from the book. S12 has no correction because it needs a different form.

| ID | Client | Form | Outcome | Reject codes | Warning codes | Notice |
|---|---|---|---|---|---|---|
| S04-fix | Demo Dental Group PC | 941 (Q3) | Accepted | none | none | none |
| S05-fix | Demo Dental Group PC | 7004 | Accepted | none | none | none |
| S06-fix | Practice Landscaping LLC | 941 (Q3) | Accepted | none | none | none |
| S08-fix | Mock Marketing Studio LLC | 941 (Q3) | Accepted | none | none | none |
| S13-fix | Mock Marketing Studio LLC | 941-X (Q2) | Accepted | none | F941X-W10, R941X-W01 | none |
| S16-fix | Taylor Demo | 4868 | Accepted | none | MOCK-W02 | Nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay. |

## Totals for the book

- Quarter 3 Form 941 returns (S01, S02, S04, S06, S08): 2 accepted, 3 rejected.
- Extensions (S03, S05, S07, S14, S15, S16): 4 accepted, 2 rejected.
- All 16 scenarios: 9 accepted, 7 rejected.
