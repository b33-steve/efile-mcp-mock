# README text for counsel review

Test data only; nothing is sent to the IRS.

This file lists every user-facing sentence in `README.md`, one per line, in reading order, grouped by the README heading it sits under. Code blocks are listed at the end because they hold commands and settings, not prose. The sentence text matches the README. If the README changes, regenerate this file. A test checks that no README sentence is missing here.

The prompt files and `EXPECTED.md` are not listed here. One sentence from the hosted sandbox page, `public/index.html`, is listed in its own section at the end, because it uses the same wording as the repository `README.md`.

## Practitioner Agent Toolkit

1. (heading) Practitioner Agent Toolkit
2. Test data only; nothing is sent to the IRS.
3. This kit lets you practice e-file work with an AI assistant.
4. It has a made-up client book for a made-up CPA practice.
5. You connect your assistant to the sandbox, give it the book, and watch it validate returns, mock-submit them and read the acknowledgements.
6. Some returns are built to be rejected, so you can see how your assistant handles errors.

## What is in the kit

7. (heading) What is in the kit
8. `data/` holds the client book.
9. Clients and filings come as JSON and CSV.
10. There are also corrected returns, a few special test cases, and a note about the practice.
11. `prompts/` holds copy-paste prompts for Claude Code, Claude Desktop and Codex.
12. Each prompt names the data file it uses.
13. `EXPECTED.md` lists what the sandbox should answer for every return.
14. Read it after your first run, not before.

## 5-minute start

15. (heading) 5-minute start

## 1. Connect

16. (heading) 1. Connect
17. The sandbox covers Forms 941, 941-X, 944, 4868 and 7004.
18. Running it on your own machine gives the most stable session.
19. You need Node 22 or later.
20. In Claude Code:
21. In Codex:
22. For Claude Desktop and other MCP clients, add this server to the client's MCP settings:
23. You can also use the hosted copy at `https://mcp.efile.technology/mcp` with any client that supports Streamable HTTP.
24. It works for the whole book.
25. In Claude Code:
26. Each hosted session has its own temporary memory.
27. Other people running the book at the same time do not affect your results.
28. A session is dropped after it has been idle for a while, and a submission may be gone on a later call.
29. For a stable session, run the sandbox locally.

## 2. Load the book

30. (heading) 2. Load the book
31. Unzip the kit and open your assistant in that folder.
32. In Claude Desktop, attach the files from `data/` to the chat instead.
33. The prompt files say which file each prompt needs.

## 3. Run the first prompt

34. (heading) 3. Run the first prompt
35. Open the prompt file for your assistant in `prompts/`.
36. Run prompt 1 to see the book.
37. Then run prompt 2 to validate and mock-submit the quarter 3 Form 941 returns.
38. Your assistant should show you a table and wait for your OK before it submits anything.
39. Some of these returns should come back rejected.
40. That is the point.

## 4. Check the result

41. (heading) 4. Check the result
42. Open `EXPECTED.md`.
43. Compare each outcome and rule code with what your assistant reported.
44. Prompt 10 asks your assistant to do the comparison.

## What the sandbox does

45. (heading) What the sandbox does
46. It checks return data against illustrative rules and recomputes the line math.
47. It builds illustrative return XML.
48. It takes a mock submission and returns a mock acknowledgement.
49. It tells you what failed, with a rule code and a plain-English message.

## What the sandbox does not do

50. (heading) What the sandbox does not do
51. It does not send anything to the IRS.
52. Nothing is filed, extended or paid.
53. Every Form 4868 result carries the sandbox's notice that nothing was filed with the IRS and no extension was obtained.
54. An extension is time to file, not time to pay.
55. It is not the efile.technology API.
56. Its rule codes are mostly illustrative.
57. Each result says which basis a code has.
58. Its XML is not checked against the IRS schema.
59. An accepted result here does not mean the IRS would accept a return.
60. It gives no tax or legal advice.
61. Treat every figure and every message as an illustration.

## Rules for the data

62. (heading) Rules for the data
63. Use test data only.
64. Never put a real taxpayer's information or a real client's return into a prompt or a data file.
65. Every business EIN in the book begins with `00`.
66. Every SSN begins with `000-00`.
67. Every row in the book is marked `"synthetic": true`.
68. If you change the data, keep made-up names and the same ID patterns.
69. The hosted copy refuses requests that contain real-looking identifiers.

## Good to know

70. (heading) Good to know
71. Send only the `data` object of a filing to the sandbox.
72. The other fields are labels for you.
73. The sandbox rejects a second submission of a return it already accepted in the same session.
74. That is a duplicate check.
75. To run the book again, start a new session or a fresh local server.
76. Your client must keep the session ID that the hosted copy gives it.
77. Most MCP clients do this.
78. If your assistant reports an unknown submission, start a new session and run the step again.
79. Individual extensions carry a warning code `MOCK-W02`.
80. The sandbox advises one test SSN, and the book uses a different one for each person.
81. The warning is expected.
82. Do not tell your assistant what is wrong with a return.
83. Let it find out, then compare with `EXPECTED.md`.

## Checking the kit

84. (heading) Checking the kit
85. The public repository for the sandbox includes a test that runs every scenario in this book and compares the answers with `EXPECTED.md`.
86. Run it from the repository root with `npx vitest run toolkit`.

## Commands and settings shown in README code blocks

These are not prose. They are listed so counsel can see everything the README shows a reader.

Under "1. Connect" (bash):

```bash
claude mcp add efile-sandbox -- npx -y mcp-efile-mock
```

Under "1. Connect" (bash):

```bash
codex mcp add efile-sandbox -- npx -y mcp-efile-mock
```

Under "1. Connect" (json):

```json
{ "command": "npx", "args": ["-y", "mcp-efile-mock"] }
```

Under "1. Connect" (bash):

```bash
claude mcp add --transport http efile-sandbox https://mcp.efile.technology/mcp
```

## Hosted sandbox page (public/index.html)

This sentence replaces the earlier one about submissions being kept only in temporary server memory. It sits in the page's second bullet, after "Request contents are not logged." and before "For a stable session, run it locally."

- Each MCP session has its own temporary server memory for submissions, dropped after 30 idle minutes, and a submission may be gone on a later call.
