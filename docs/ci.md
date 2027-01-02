# Running the pre-check in CI

## GitHub Action

The action runs the same script. It writes the findings to the job summary and fails the
step on blockers by default:

```yaml
name: app-store-precheck
on: [push, pull_request]
jobs:
  precheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: mavenhandle/app-store-precheck@v1.8.10
        with:
          path: .            # the app folder, or a monorepo root
          fail-on: blocker   # blocker, warning or never
```

Pin to a release tag as above. For a stricter pin, use the full commit SHA of that release
instead of the tag (`uses: mavenhandle/app-store-precheck@<40-character SHA>`), so the code
that runs cannot change under you.

Annotations: each blocker is shown as an error and each warning as a warning on the file it
is about, in the run and in a pull request's Files changed view. Findings about something
outside the project (App Store Connect, Play Console) have no file and show on the run only.
GitHub shows at most 10 errors and 10 warnings per step; the job summary always has them all.
Set `annotations: false` to turn them off. Outside the Action, `--annotations` prints the
same lines.

Outputs: `blockers` and `warnings` (counts), for example
`${{ steps.<step id>.outputs.blockers }}`.

### Code scanning (SARIF)

Set `sarif-file` and upload it, and the findings appear under the repository's Security tab
as code scanning alerts, with their history across commits and on pull requests:

```yaml
name: app-store-precheck
on: [push, pull_request]
permissions:
  contents: read
  security-events: write   # needed by upload-sarif
jobs:
  precheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: mavenhandle/app-store-precheck@v1.8.10
        with:
          fail-on: never           # let code scanning report instead of failing the job
          sarif-file: precheck.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: precheck.sarif
          category: app-store-precheck
```

Code scanning is free on public repositories; private ones need GitHub Advanced Security
(GitHub Code Security). Blockers become errors, warnings become warnings and info becomes
notes. Code scanning needs a file to attach an alert to, so findings about App Store
Connect or Play Console are left out of the SARIF file and counted in
`runs[0].properties.findingsWithoutFile`; the job summary still lists them. Outside the
Action, `--sarif` prints the same file.

## Any other CI

The script needs Node 18 or newer and nothing else:

```
curl -fsSLO https://raw.githubusercontent.com/mavenhandle/app-store-precheck/main/plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs
node precheck.mjs path/to/your-app --markdown --fail-on blocker > precheck-report.md
```

Keep the Markdown as a build artifact or post it as a comment. To pin the script, replace
`main` in the URL with a release tag or commit SHA.

## Colour

Piped output, such as a CI log, is plain text. Set `FORCE_COLOR=1` (any value but `0`,
`false` or empty) for a coloured terminal report in a log that renders ANSI colours;
`NO_COLOR` (any non-empty value) always wins. `--json` and `--markdown` output is never
coloured.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | nothing at or above `--fail-on` (default `blocker`) |
| 1 | at least one finding at or above `--fail-on` |
| 2 | bad path or option |

`--fail-on warning` fails on blockers and warnings; `--fail-on never` always exits 0 for a
valid run. Info findings never fail a run.

## JSON output

With `--json` every finding has `id`, `severity`, `app` (its path, `.` for a single app),
`file`, `what`, `why`, `fix`, `guideline`, and where one exists a `line`, a `ref` (the Apple
or Google source) and a `learn_more` page. `summary` holds the `blockers`, `warnings`,
`info` and `filesScanned` counts, and `apps` lists each app found with its own summary.
