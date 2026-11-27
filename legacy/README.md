# 🗄️ Legacy prototype — frozen reference, do not edit

This folder holds the **original application exactly as the gym owner built it**: one `index.html`
(1,095 lines) that uses React 18 from a CDN, compiles JSX in the browser with Babel Standalone, styles with
Tailwind from a CDN, and stores data in **Google Sheets through a Google Apps Script web app**.

| | |
|---|---|
| Frozen at tag | `v0-legacy` (commit `5953cdf`) |
| File | `legacy/index.html` — byte-identical to `v0-legacy:index.html` (`git hash-object` = `51b649e`) |
| Status | **Reference only.** Not built, not served, not tested, not deployed |
| Replaced by | the v1 application (`server/` + `web/`, Phase 1 onwards) |

## Why it is kept

It is the record of the owner's original workflow and vocabulary — Member ID as the spoken handle, the
green/orange/red gate card, the two-input renewal, calendar-month expiry. [`../docs/PROJECT-ANALYSIS.md`](<../docs/PROJECT-ANALYSIS.md>)
reverse-engineers it line by line; [`../docs/WORKFLOWS.md`](<../docs/WORKFLOWS.md>) carries the workflows forward.

## ⚠️ Do not run this against production

This page posts to a **live** Apps Script endpoint belonging to the gym, and it has **no authentication**. Opening
it can read and overwrite the owner's real membership data. Per project rule, the production Google Sheet and its
Apps Script endpoint are never called without explicit written approval.

If you must inspect it, read the file. Do not open it in a browser that can reach the internet.

## Do not modify

* The file contents are frozen. Any improvement belongs in the v1 codebase.
* History is preserved through `git mv` (the rename keeps the original blob) and the `v0-legacy` tag.
* If you need the original single-file layout for comparison:
  `git show v0-legacy:index.html > /tmp/original.html`
