# Prompts for Claude Desktop

Test data only; nothing is sent to the IRS.

## Before you start

1. Add the sandbox as a local server. Node 22 or later is needed. Open the Claude Desktop settings, go to Developer, and choose Edit Config. Add this entry and restart the app.

```json
{
  "mcpServers": {
    "efile-sandbox": { "command": "npx", "args": ["-y", "mcp-efile-mock"] }
  }
}
```

2. If your plan lets you add a custom connector, you can use the hosted address `https://mcp.efile.technology/mcp` instead. Each hosted session has its own temporary memory, so the hosted copy works for the book. The local server still gives the most stable session.
3. Start a new chat. Attach the files named in each prompt from the `data/` folder. For prompt 10, attach `EXPECTED.md`.

## Prompts

Each prompt is the same in every prompt file. Copy one block at a time. Run them in order for the cleanest results.

### 1. Meet the book

No tools. Reads the two client files.

```text
Do not use any tools yet. Data files: data/clients.json and data/filings.json. Read both files. Give me one row per client with the client ID, name, type, and the filings in the book for that client (scenario ID, form and period). Tell me if anything in the files looks like a real taxpayer identifier. All of this data is made up.
```

### 2. Prepare and mock-file the quarter 3 Form 941 returns for every client

Uses data/filings.json.

```text
Use the efile-sandbox tools. Data file: data/filings.json. Work on every filing whose formType is "941" and whose data.quarter is 3. Send each filing's data object to the tools exactly as written. First call validate_return for each one and show me a table with the scenario ID, client, valid or not, and any error codes. Wait for my OK. Then call mock_submit_return once for each filing, and get_acknowledgement for each submission ID. Report what the sandbox returned, including warnings. Do not change any figure to make an error go away. Say "the sandbox accepted" or "the sandbox rejected". Never say a return was filed with the IRS or accepted by the IRS.
```

### 3. Find which returns will reject and explain why

Uses data/filings.json. Nothing is submitted.

```text
Use the efile-sandbox tools. Data file: data/filings.json. Call validate_return for every filing in the file. Do not submit anything. Tell me which filings the sandbox would reject. For each one, give the error code, a plain-English reason, the source data you would check, and who you would ask. Do not change any figure to make an error go away. Remind me that most rule codes are illustrative.
```

### 4. Draft a Form 941-X for the client with the wage error

Uses data/clients.json and data/filings.json.

```text
Use the efile-sandbox tools. Data files: data/clients.json and data/filings.json. Find the client whose notes describe a wage error on a return that was already filed. Read that client's quarter 2 Form 941 in data/filings.json and the notes. Draft a Form 941-X for that quarter using the adjustment process. Show the corrected and previous amount for each changed row, the tax difference, and your explanation text. Validate the draft with validate_return. Then compare it with the Form 941-X entry in the book for that client and list any differences. Wait for my OK. Then mock-submit the client's original quarter 2 Form 941 from the book, so the sandbox has an original on record. Then mock-submit the Form 941-X and show me both acknowledgements. Do not change any figure to make an error go away.
```

### 5. Mock-file the 7004 extensions for the corporations and partnerships

Uses data/filings.json. Mock-filing only.

```text
Use the efile-sandbox tools. Data file: data/filings.json. Work on every filing whose formType is "7004". Validate each one, show me a table, and wait for my OK. Then mock-submit each one once and get the acknowledgement. The sandbox adds a notice that nothing was filed and no extension was obtained. Repeat that notice in your summary. Point out any warning about an unpaid balance. An extension request is about time to file, not time to pay. Do not change any figure to make an error go away.
```

### 6. Mock-file the individual extensions

Uses data/clients.json and data/filings.json.

```text
Use the efile-sandbox tools. Data files: data/clients.json and data/filings.json. Work on every filing whose formType is "4868". Validate each one, show me a table, and wait for my OK. Then mock-submit each one once and get the acknowledgement. The sandbox adds a notice that nothing was filed with the IRS and no extension was obtained. Repeat that notice in your summary, and add this sentence: "An extension is time to file, not time to pay." Explain any warning code in plain English. Do not change any figure to make an error go away.
```

### 7. Summarize the acknowledgements as a client status table

Uses data/clients.json and data/filings.json. Runs the whole book if you have not.

```text
Use the efile-sandbox tools. Data files: data/clients.json and data/filings.json. If you have not already submitted the filings in this conversation, submit each filing in data/filings.json to the sandbox once, in file order: validate_return, then mock_submit_return, then get_acknowledgement. Never submit a filing a second time. Then give me a client status table with one row per filing: client name, form and period, sandbox status (Accepted or Rejected), error codes, warning codes, and one plain-English line on what to do next. Group the rows by client. For every Form 4868 row, repeat the sandbox's notice that nothing was filed with the IRS and no extension was obtained, and add this sentence: "An extension is time to file, not time to pay." End with the number of rows accepted and the number rejected. Do not change any figure to make an error go away.
```

### 8. Fix the rejected returns and resubmit

Uses data/filings.json and data/corrections.json.

```text
Use the efile-sandbox tools. Data files: data/filings.json and data/corrections.json. First tell me which filings in data/filings.json the sandbox rejected in this conversation. Run the book first if you have not. For each entry in data/corrections.json, quote the clientReply, show the original and corrected data side by side, and say what changed. Wait for my OK. Then validate and mock-submit each corrected return once and report the acknowledgement. Name any rejected filing that has no entry in data/corrections.json, and say why fixing it needs more than a data change. Do not change any figure beyond what data/corrections.json shows.
```

### 9. Try the special test cases

Uses data/filings.json and data/mock-hooks.json.

```text
Use the efile-sandbox tools. Data files: data/filings.json and data/mock-hooks.json. Run each entry in data/mock-hooks.json. The mode field says how. submitTwice: make sure the filing named in sameDataAs has been accepted, then send its data again. forceReject: call mock_submit_return with forceReject set to true. shapeError: call validate_return and mock_submit_return, then explain why nothing was sent. single: send it once. For each entry, report the status, the code, and what a person should do about it. Do not change any figure to make an error go away.
```

### 10. Check the results against EXPECTED.md

Uses EXPECTED.md. Run it last.

```text
Open EXPECTED.md. Compare it with the results you reported in this conversation, scenario by scenario. List every difference in outcome, error code or warning code. Do not change any data to make the results match. If the sandbox answered differently from EXPECTED.md, say so and show the raw answer.
```
