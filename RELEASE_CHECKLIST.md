# Release checklist

Maintainer checklist for publishing `mcp-efile-mock`. Nothing here is automated.

## 1. Package metadata

- [ ] `package.json` has `repository`, `homepage`, `bugs` and `mcpName` set.
- [ ] `mcpName` matches the `name` in `server.json` exactly (MCP registry rule).
- [ ] `"private": true` is removed only at publish time (it guards against accidental publishes). Update the README note about it afterwards.
- [ ] `version` is correct. The npm package name is free (`npm view mcp-efile-mock` returns 404 before the first publish).

## 2. Pre-release scan

Run from the repo root after the final edits.

- [ ] `npm ci && npm run build && npm test` all pass.
- [ ] `npm audit` reports 0 high or critical findings.
- [ ] `npm pack --dry-run` lists no `schemas/`, `.env`, or `node_modules/`.
- [ ] `git ls-files | grep -E 'schemas/|\.env|\.pem|\.key|\.p12|\.pfx|\.tgz|node_modules|^dist/'` returns nothing.
- [ ] No absolute local paths: `git grep -nE '/Users/|/home/'` returns nothing.
- [ ] EIN/SSN-like values outside `toolkit/` are obvious fakes only (review each match): `git grep -nE '(^|[^0-9])([0-9]{2}-[0-9]{7}|[0-9]{3}-[0-9]{2}-[0-9]{4})([^0-9]|$)' -- . ':(exclude)toolkit'`.
- [ ] Under `toolkit/` only the synthetic patterns appear (EINs starting 00, SSNs 000-00). This prints nothing when they are the only ones: `git grep -hoE '[0-9]+-[0-9]+(-[0-9]+)?' -- toolkit | grep -E '^([0-9]{2}-[0-9]{7}|[0-9]{3}-[0-9]{2}-[0-9]{4})$' | grep -vE '^(00-[0-9]{7}|000-00-[0-9]{4})$'`.
- [ ] No credentials in the tree or history.
- [ ] `git log --format='%an <%ae>' | sort -u` shows the intended public identity.
- [ ] No real IRS schema or publication text is copied into `src/` or `test/`.
- [ ] README and SECURITY.md still say: mock, not IRS-approved, test data only.

## 3. Publish

- [ ] `npm login` with a 2FA-enabled account, then `npm publish --access public`.
- [ ] `npm view mcp-efile-mock version mcpName` shows the expected values.

## 4. MCP registry

- [ ] Write `server.json` (`name`, `description`, `repository`, `version`, npm `packages` entry, stdio transport). Check the schema URL that the current `mcp-publisher` release expects.
- [ ] `mcp-publisher login github`, then `mcp-publisher publish`.
- [ ] `server.json` version equals the npm version.

## 5. Repository

- [ ] GitHub topics: `mcp`, `mcp-server`, `model-context-protocol`, `typescript`, `tax`.
- [ ] Tag the release: `git tag v<VERSION>` and push tags.
