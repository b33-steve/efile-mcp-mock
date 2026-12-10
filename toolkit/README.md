# Practitioner Agent Toolkit

Test data only; nothing is sent to the IRS.

This kit lets you practice e-file work with an AI assistant. It has a made-up client book for a made-up CPA practice. You connect your assistant to the sandbox, give it the book, and watch it validate returns, mock-submit them and read the acknowledgements. Some returns are built to be rejected, so you can see how your assistant handles errors.

## What is in the kit

- `data/` holds the client book. Clients and filings come as JSON and CSV. There are also corrected returns, a few special test cases, and a note about the practice.
- `prompts/` holds copy-paste prompts for Claude Code, Claude Desktop and Codex. Each prompt names the data file it uses.
- `EXPECTED.md` lists what the sandbox should answer for every return. Read it after your first run, not before.

## 5-minute start

### 1. Connect

The sandbox covers Forms 941, 941-X, 944, 4868 and 7004.

Running it on your own machine gives the most stable session. You need Node 22 or later. In Claude Code:

```bash
claude mcp add efile-sandbox -- npx -y mcp-efile-mock
```

In Codex:

```bash
codex mcp add efile-sandbox -- npx -y mcp-efile-mock
```

For Claude Desktop and other MCP clients, add this server to the client's MCP settings:

```json
{ "command": "npx", "args": ["-y", "mcp-efile-mock"] }
```

You can also use the hosted copy at `https://mcp.efile.technology/mcp` with any client that supports Streamable HTTP. It works for the whole book. In Claude Code:

```bash
claude mcp add --transport http efile-sandbox https://mcp.efile.technology/mcp
```

Each hosted session has its own temporary memory. Other people running the book at the same time do not affect your results. A session is dropped after it has been idle for a while, and a submission may be gone on a later call. For a stable session, run the sandbox locally.

### 2. Load the book

Unzip the kit and open your assistant in that folder. In Claude Desktop, attach the files from `data/` to the chat instead. The prompt files say which file each prompt needs.

### 3. Run the first prompt

Open the prompt file for your assistant in `prompts/`. Run prompt 1 to see the book. Then run prompt 2 to validate and mock-submit the quarter 3 Form 941 returns.

Your assistant should show you a table and wait for your OK before it submits anything. Some of these returns should come back rejected. That is the point.

### 4. Check the result

Open `EXPECTED.md`. Compare each outcome and rule code with what your assistant reported. Prompt 10 asks your assistant to do the comparison.

## What the sandbox does

- It checks return data against illustrative rules and recomputes the line math.
- It builds illustrative return XML.
- It takes a mock submission and returns a mock acknowledgement.
- It tells you what failed, with a rule code and a plain-English message.

## What the sandbox does not do

- It does not send anything to the IRS. Nothing is filed, extended or paid.
- Every Form 4868 result carries the sandbox's notice that nothing was filed with the IRS and no extension was obtained. An extension is time to file, not time to pay.
- It is not the efile.technology API.
- Its rule codes are mostly illustrative. Each result says which basis a code has.
- Its XML is not checked against the IRS schema.
- An accepted result here does not mean the IRS would accept a return.
- It gives no tax or legal advice. Treat every figure and every message as an illustration.

## Rules for the data

- Use test data only. Never put a real taxpayer's information or a real client's return into a prompt or a data file.
- Every business EIN in the book begins with `00`. Every SSN begins with `000-00`.
- Every row in the book is marked `"synthetic": true`.
- If you change the data, keep made-up names and the same ID patterns.
- The hosted copy refuses requests that contain real-looking identifiers.

## Good to know

- Send only the `data` object of a filing to the sandbox. The other fields are labels for you.
- The sandbox rejects a second submission of a return it already accepted in the same session. That is a duplicate check. To run the book again, start a new session or a fresh local server.
- Your client must keep the session ID that the hosted copy gives it. Most MCP clients do this. If your assistant reports an unknown submission, start a new session and run the step again.
- Individual extensions carry a warning code `MOCK-W02`. The sandbox advises one test SSN, and the book uses a different one for each person. The warning is expected.
- Do not tell your assistant what is wrong with a return. Let it find out, then compare with `EXPECTED.md`.

## Checking the kit

The public repository for the sandbox includes a test that runs every scenario in this book and compares the answers with `EXPECTED.md`. Run it from the repository root with `npx vitest run toolkit`.
