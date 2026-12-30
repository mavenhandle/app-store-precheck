# Contributing

Thanks for helping. The most useful contributions are reports of false positives and missed
problems, each with a minimal reproduction, and fixes that come with a test.

## Run the tests

Node 18 or newer, no install step (the scanner has no dependencies):

```
npm test
```

This runs `plugins/mavenhandle/skills/app-store-precheck/test/precheck.test.mjs` against the
fixtures in `test/fixtures/`. CI runs the same file on Node 18, 20 and 22, plus the GitHub
Action on a fixture. To try the scanner on a project:

```
node plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs path/to/app
```

## Add or change a rule

The whole scanner is one file, `plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs`.
Each check is a block in `checkApp()` that starts with a `// --- rule: ...` comment and reports
through `add({ id, severity, file, what, why, fix, guideline, ref })`.

1. **Write the failing test first.** Use the `project({ 'path/file': 'contents' })` helper in
   the test file for a throwaway tree, or add a folder under `test/fixtures/` when several
   tests share it. Assert the finding ids, and also add a case that must *not* fire (the
   look-alike that is fine). Most false positives come from the missing negative case.
2. **Write the rule.** `what` says what was found in the files, `why` cites the Apple or
   Google document, `fix` says what to change. `ref` links the source.
3. **Document it.** Add a row to `docs/rules.md` with the severity and its source.
4. Run `npm test`.

Ground rules for the scanner:

- **No dependencies.** It ships as one file that `npx` or `curl` fetches.
- **Never run project code** (`app.config.js` is read as text) and **never use the network**.
- **Read-only.** It reports; it does not edit the project.

## Severity changes need evidence

Do not raise or lower a check's severity without evidence, and say what it is in the PR:

- an Apple or Google document that states the requirement (link and quote), or
- a rejection or upload error you received (redact app names and ids), or
- a reproduction showing the check fires where it should not, or stays silent where it should
  fire.

"It feels too strict" is a good reason to open an issue, not to change a severity. The
[study in `research/mobile-preflight-2027/`](research/mobile-preflight-2027/README.md) is an
example: it found the privacy-manifest blocker is probably overstated for an app's own code,
and the severity stays until there is evidence either way.

## Reports

- [False positive](https://github.com/mavenhandle/app-store-precheck/issues/new?template=false_positive.yml):
  the scanner reported something that is not a problem.
- [Missed issue](https://github.com/mavenhandle/app-store-precheck/issues/new?template=missed_issue.yml):
  a rejection or problem it should have caught.

Please do not paste private code, keys, or app names you are not allowed to share. A few
made-up lines that reproduce the finding are better than a real file.

## Pull requests

Keep a PR to one change. Include the test that failed before your fix. By contributing you
agree your work is licensed under the MIT license in [LICENSE](LICENSE).
