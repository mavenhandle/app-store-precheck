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
      - uses: mavenhandle/app-store-precheck@v1.8.1
        with:
          path: .            # the app folder, or a monorepo root
          fail-on: blocker   # blocker, warning or never
```

Pin to a release tag as above. For a stricter pin, use the full commit SHA of that release
instead of the tag (`uses: mavenhandle/app-store-precheck@<40-character SHA>`), so the code
that runs cannot change under you.

Outputs: `blockers` and `warnings` (counts), for example
`${{ steps.<step id>.outputs.blockers }}`.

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
