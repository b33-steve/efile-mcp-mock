# Release checklist: mcp-efile-mock 0.2.0

For Steve. This folder is a release-prep copy of `/Users/clawd/Developer/mcp-efile/server/`. Nothing has been pushed, published, or registered anywhere.

## Verification already done in this copy

- `npm ci`: OK (lockfile honored).
- `npm run build`: OK.
- `npm test` (build + vitest): 11 files, 98 tests, all passing, with no `schemas/` folder present.
- `npm pack --dry-run`: 61 files, about 78 kB packed. No `test/`, no `schemas/`, no `.env`, no `node_modules/`.
- Scans: no `/Users/` or other personal paths in the copy. Every EIN-like and SSN-like value is an obvious fake (`00-0000000`, `00-3000001`, `11-1111111`, `99-9999999`, `000-00-0000`, `111-11-1111`).
- `npm audit`: 0 vulnerabilities in production dependencies. 3 findings (2 critical, 1 moderate) are in dev-only tooling (`tinypool`, `@vitest/mocker`, via vitest 3.2.4). Not force-fixed here. Revisit before release.

## What was excluded and why

- `schemas/`: IRS downloads with unverified redistribution terms. Excluded entirely.
- `.env`: local secrets. Excluded.
- `node_modules/`, `dist/`: build output and dependencies. Regenerate with `npm ci && npm run build`.
- `test/` is copied (it is in the repo) but not shipped to npm, since `.npmignore` lists it.
- Repo-level files outside `server/` (ARCHITECTURE.md, BUSINESS_PLAN.md, drafts/, legal/, research/, IRS_ONBOARDING_TIMELINE.md, the marketing and validation docs, `.DS_Store`) are not included.
- No source or test changes were needed. `src/xsd.ts` already reports `not_available` when no XSD package is present, and no test reads from `schemas/`. The `test/f4868-7004.test.ts` due-date test uses hard-coded expected values and only mentions `schemas/` in its name.

## Open items before publishing (not changed in the copy)

- `README.md` line 85 describes a `schemas/` folder that is not in this copy. Reword or delete it.
- Comments in `src/` (`rules.ts`, `header.ts`, `f7004.ts`, `transmission.ts`, `types.ts`) cite `server/schemas/` documents. These are prose only, but they point at files that will not ship. Decide whether to keep the citations.
- `.gitignore` and `.npmignore` mention `schemas/` on purpose. Keep them.
- Confirm the `LICENSE` copyright holder and `package.json` author ("Terragroupe, LLC") are the intended names.
- Confirm `hello@efile.technology` in `SECURITY.md` is monitored.

## 1. Create the GitHub repository

The MCP registry namespace is tied to the GitHub account that owns the repo. With GitHub auth, the namespace is `io.github.<owner>/...`. The `<owner>` must be the exact GitHub user or org name (case-sensitive as shown on GitHub).

- Choose the owner: `<owner>` = ____________________
- Create the repo `https://github.com/<owner>/mcp-efile-mock` (public, no README, no license, since the copy already has them).
- Example (run yourself, not run by Claude): `gh repo create <owner>/mcp-efile-mock --public --source . --remote origin`
- Push the local commit: `git push -u origin main`

## 2. Set package.json fields

Edit `package.json` in this copy (not in the source tree):

```json
"repository": {
  "type": "git",
  "url": "git+https://github.com/<owner>/mcp-efile-mock.git"
},
"homepage": "https://github.com/<owner>/mcp-efile-mock#readme",
"bugs": { "url": "https://github.com/<owner>/mcp-efile-mock/issues" },
"mcpName": "io.github.<owner>/mcp-efile-mock"
```

- Remove the line `"private": true`. It is there on purpose so an accidental publish fails. Remove it only at release time.
- Bump `version` if this is not 0.2.0 for the first public release.
- Also update the README's "private" note (line 85) once the flag is gone.
- Check the name is free: `npm view mcp-efile-mock` should return a 404 before publishing.

## 3. Publish to npm

- `npm login` (use an account with 2FA enabled).
- Re-run the pre-release scan (section 6) after the `package.json` edits.
- `npm publish --access public` (the package is unscoped, so `--access public` is optional but harmless).
- Verify: `npm view mcp-efile-mock version mcpName`. The `mcpName` must show `io.github.<owner>/mcp-efile-mock`. The registry checks it against `server.json`.

## 4. Draft server.json (placeholders)

Save as `server.json` at the repo root. Field names follow the MCP server.json format used by `mcp-publisher`. Confirm against the schema URL that the current `mcp-publisher` release expects before publishing, since the schema version changes.

```json
{
  "$schema": "https://static.modelcontextprotocol.io/schemas/<SCHEMA_VERSION>/server.schema.json",
  "name": "io.github.<owner>/mcp-efile-mock",
  "description": "Mock MCP server for IRS e-File (MeF) employment-tax and extension forms. Test data only; does not file with the IRS.",
  "repository": {
    "url": "https://github.com/<owner>/mcp-efile-mock",
    "source": "github"
  },
  "version": "<VERSION>",
  "packages": [
    {
      "registryType": "npm",
      "identifier": "mcp-efile-mock",
      "version": "<VERSION>",
      "transport": { "type": "stdio" }
    }
  ]
}
```

Publish steps (run yourself, after the npm publish in section 3):

- Install `mcp-publisher` per the current MCP registry docs.
- `mcp-publisher login github` (authenticates as the owner; the namespace must match).
- `mcp-publisher publish` from the directory that holds `server.json`.

Keep `name`, `mcpName` and the npm package name identical, and keep `version` in `server.json` equal to the npm version.

## 5. Repository topics

Add these topics on GitHub (Settings, About, Topics):

`mcp`, `mcp-server`, `model-context-protocol`, `typescript`, `tax`

Optional extras that match the package keywords: `claude`, `irs`, `e-file`, `mock`.

## 6. Pre-release scan list

Run each one from the repo root, after the final edits:

- [ ] `npm ci && npm run build && npm test` all pass.
- [ ] `npm pack --dry-run` lists no `schemas/`, no `test/` (unless intended), no `.env`, no `node_modules/`.
- [ ] `git ls-files | grep -E 'schemas/|\.env|\.pem|\.key|\.p12|\.pfx|\.tgz|node_modules|^dist/'` returns nothing.
- [ ] `grep -rnE '/Users/|/home/' . --exclude-dir=node_modules --exclude-dir=dist` returns nothing.
- [ ] EIN and SSN check: `grep -rnE '\b[0-9]{2}-[0-9]{7}\b|\b[0-9]{3}-[0-9]{2}-[0-9]{4}\b' . --exclude-dir=node_modules --exclude-dir=dist` returns only obvious fakes (`00-`, `11-1111111`, `99-9999999`, `000-00-0000`, `111-11-1111`).
- [ ] Secret scan: `grep -rniE 'api[_-]?key|secret|password|BEGIN [A-Z ]*PRIVATE' . --exclude-dir=node_modules --exclude-dir=dist --exclude=package-lock.json` returns nothing.
- [ ] `git log --format='%an <%ae>' | sort -u` shows the identity you want public (the commit in this copy uses whatever git identity was configured on the machine). Fix with `git rebase` or a fresh history if it is wrong.
- [ ] Confirm no real IRS schema or Pub text is copied into `src/` or `test/` (the schema files are excluded, but check comments and fixtures too).
- [ ] `npm audit --omit=dev` reports 0. Review the dev-only findings (`tinypool`, `@vitest/mocker`) and decide whether to upgrade vitest.
- [ ] README and SECURITY.md disclaimers still say mock / not IRS-approved / test data only.
- [ ] `package.json`: `private` removed, `repository`, `mcpName`, `homepage`, `bugs` filled in, `version` correct.
- [ ] `server.json` placeholders all replaced; `version` matches npm.
- [ ] `npm view mcp-efile-mock` returns a 404 before the first publish, and the published version matches the tag.
- [ ] Tag the release: `git tag v<VERSION>` and push tags.

## Git state in this copy

- Branch `main`, one commit: "Initial commit: mock MCP e-File server (not for real filing)".
- No remote is configured. Add one only when the GitHub repo exists (section 1).
