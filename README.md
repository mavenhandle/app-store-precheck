# app-store-precheck

Find App Store and Google Play rejection risks before you submit.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
![Runs locally](https://img.shields.io/badge/runs-locally-informational)
[![Node 18+](https://img.shields.io/badge/node-%3E%3D18-informational)](package.json)
[![test](https://github.com/mavenhandle/app-store-precheck/actions/workflows/test.yml/badge.svg)](https://github.com/mavenhandle/app-store-precheck/actions/workflows/test.yml)

![The pre-check run on a Capacitor app that loads a website: 3 blockers, 4 warnings, 2 info](docs/demo/demo.gif)

## Quickstart

Node 18 or newer, from the folder that holds your app (or a monorepo root):

```
npx -y @mavenhandle/app-store-precheck .
```

(`npx github:mavenhandle/app-store-precheck .` runs the latest commit on `main` instead of the
npm release.)

Sample output, from the repo's own test fixture `test/fixtures/capacitor-bad` (a Capacitor
app that loads a website; path shortened, output trimmed where marked `...`):

```
App Store / Google Play pre-check  ./capacitor-bad
Detected: Capacitor (ios, android)

BLOCKER  remote-content-loader  capacitor.config.json
  What: server.url is set to https://wrapper-demo.example.com, so the app opens that website instead of the web files bundled inside it.
  Why:  Apple rejects apps that load a hosted website as their content: it is a repackaged website (guideline 4.2) and, found by binary analysis, a feature App Review cannot see in the bundle (2.5.19, Oct 2026 rejections also cited 5.6). [Apple 2.5.19, 4.2]
  Fix:  Remove server.url (keep it only in a local live-reload config that is never committed), build the web app into webDir, then run `npx cap sync`.
  More: https://mavenhandle.com/blog/apple-2-5-19-ai-builder-wrapper-rejections?utm_source=precheck&utm_medium=cli&utm_content=remote-content-loader

BLOCKER  ats-arbitrary-loads  ios/App/App/Info.plist
  What: NSAppTransportSecurity.NSAllowsArbitraryLoads is true: App Transport Security accepts plain-HTTP connections to any host.
  ...
BLOCKER  android-target-api  android/variables.gradle
  What: targetSdk is 35; Google Play requires 36 for new apps and updates.
  ...
WARNING  unused-usage-description  ios/App/App/Info.plist
  What: NSCameraUsageDescription is declared, but no dependency or source file references the camera. (Heuristic: matched by library and API names.)
  ...
WARNING  privacy-manifest-missing  ios/App/App.xcodeproj
  What: No PrivacyInfo.xcprivacy in the project.
  ...
INFO     export-compliance-key-missing  ios/App/App/Info.plist
  ...
3 blockers, 4 warnings, 2 info. Ran locally on 8 files; nothing was uploaded.
Found this useful? Star it so other app developers find it: https://github.com/mavenhandle/app-store-precheck
Not checked here: App Store privacy labels and the Play Data safety form; screenshots and store listing text that is not in the repository; deeper code paths and third-party SDK behaviour. MavenHandle's full scan goes further: https://mavenhandle.com/?utm_source=precheck&utm_medium=cli
```

Supports Expo, React Native, Capacitor, Cordova, Flutter, native iOS and Android. No
account, no API key; the scanner reads files locally and uploads nothing (npx downloads
the script itself).

It is a preflight check, not an approval guarantee. It finds known causes of rejected
uploads and review rejections in your project files; App Review and Google Play make the
final decision.

## Pick your entry point

### Building with Expo, React Native or Flutter: CLI or CI

Run it from the command line as above, or download the single script and run it with Node:

```
curl -fsSLO https://raw.githubusercontent.com/mavenhandle/app-store-precheck/main/plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs
node precheck.mjs path/to/your-app            # --json, --markdown or --sarif for other formats
```

Point it at the folder that holds the app (the one with `app.json` or `app.config.*`,
`capacitor.config.*`, `pubspec.yaml`, `ios/`, `android/` or the `.xcodeproj`), or at the
root of a monorepo, where it finds and checks each app on its own.

The terminal report is coloured only on a terminal. Set `FORCE_COLOR=1` to keep colour when
the output is piped (a CI log, `| less -R`); `FORCE_COLOR=0` turns it off. `NO_COLOR` wins
over both. `--json`, `--markdown` and `--sarif` are never coloured.

Building in Lovable, Bolt, Replit or another AI app builder? `--fix-prompts` prints one
prompt per blocker and warning, written to paste into the builder's chat: the problem, why
it matters and what to change, asking the builder to change nothing else. Findings that
need your own decision (export compliance, a login or payment exception, a Play
declaration, committed keys) are listed apart instead of becoming a prompt.

In GitHub Actions:

```yaml
      - uses: actions/checkout@v4
      - uses: mavenhandle/app-store-precheck@v1.8.10
        with:
          path: .
          fail-on: blocker   # blocker, warning or never
```

The step writes the findings to the job summary and marks each blocker and warning on the file
it is about, so they show in a pull request's Files changed view (`annotations: false` turns
that off). With `sarif-file`, it also writes SARIF for GitHub code scanning, so findings
show under the Security tab. Code scanning upload, pinning to a commit SHA instead of the
tag, other CI systems, exit codes and the JSON format are in [docs/ci.md](docs/ci.md).

### Building with an AI coding agent: install the skill or MCP server

As a skill, so the agent runs the check, fixes what it finds and runs it again:

```
npx skills add mavenhandle/app-store-precheck --skill app-store-precheck
```

As a local stdio MCP server with two read-only tools, `precheck_app` (scan a folder) and
`list_checks` (every rule, its platform and its source):

```
claude mcp add precheck -- npx -y @mavenhandle/app-store-precheck --mcp
```

Codex and Cursor configuration, and running from a local copy of the script, are in
[docs/agents.md](docs/agents.md).

The MCP server is also listed on Glama, where you can browse its tool, see its quality score
and try it in the [MCP Inspector](https://glama.ai/mcp/inspector) before installing:

[![mavenhandle/app-store-precheck MCP server](https://glama.ai/mcp/servers/mavenhandle/app-store-precheck/badges/card.svg)](https://glama.ai/mcp/servers/mavenhandle/app-store-precheck)

## What blocker, warning and info mean

| Level | Meaning | Fails the run by default |
|---|---|---|
| `BLOCKER` | The files show a known cause of a refused upload or a common review rejection, for example a missing purpose string (ITMS-90683), a `targetSdk` below Play's minimum, or a hosted website loaded as the app. Fix it or be sure you know why it does not apply. | yes (exit code 1) |
| `WARNING` | A likely problem that depends on something the files cannot show: what you sell, whether an exception applies, whether a feature exists under another name. Read it and decide. | only with `--fail-on warning` |
| `INFO` | Worth knowing before you submit, often a step in App Store Connect rather than a code change. | never |

## What it checks

Purpose strings (ITMS-90683) and default or unused ones; the iOS privacy manifest and its
required-reason API entries (ITMS-91053); a remote website loaded as the app and open App
Transport Security (2.5.19, 4.2); social login without an equivalent login option (4.8);
a payment SDK without in-app purchase (3.1.1); in-app purchase without restore and
subscriptions without terms; account creation without account deletion (5.1.1(v));
development hosts in shipped code; iPad orientations; export compliance and age-rating
questions. On Android: components missing `android:exported`, the Play target API level,
restricted permissions that need a Play Console declaration, and debuggable release
builds. On both: signing keys committed to git, and store listing text kept as fastlane
metadata (`fastlane/metadata/`): fields over the App Store Connect or Play Console limit,
other platforms named in App Store text (2.3.10), "for kids" outside the Kids Category
(2.3.8), prices or ranking claims in the name or title (2.3.7, Play Metadata policy).

Every check, its severity rules and its Apple or Google source are in
[docs/rules.md](docs/rules.md); `npx -y @mavenhandle/app-store-precheck --list-checks` prints
the short list. Each finding in the output says what was found, why it
matters, how to fix it, and cites the guideline or policy.

## What it does not assess

Static analysis of project files cannot establish:

- what ends up in the final binary (build-time plugins, native code that SDKs add, what a
  CI build changes)
- what the app actually sells, and so whether in-app purchase rules apply
- regional and storefront exceptions (for example US link-out rules, EU alternative
  distribution)
- whether a guideline exception applies to your app (4.8 login exceptions, physical goods
  under 3.1.3(e))
- what the app does at run time, including what third-party SDKs collect or send
- App Store privacy labels, the Google Play Data safety form, screenshots, and any store
  listing text that lives only in App Store Connect or Play Console
- reviewer judgement: design, completeness, content and business model calls (4.0, 4.2,
  2.1 and similar)

A clean run means none of these checks found a problem, not that the app will be approved.

When it runs as an agent skill, the skill adds a
[judgement checklist](plugins/mavenhandle/skills/app-store-precheck/references/judgement-checklist.md)
for the agent to work through after the scan: demo accounts and review notes, the privacy
policy, personal data sent to AI services (5.1.2(i)), account deletion, report and block
tools for user content and AI output, and the kids, health, regulated-service, subscription,
thin-app and hidden-feature rules. Each item cites the Apple guideline or Google Play page it
comes from, with the date it was read. The agent answers each one from your code and your
answers; it is a guided review, not an automated check.

## Badge

If your project runs the pre-check (for example in CI), you can say so in its README:

[![pre-checked: app-store-precheck](https://img.shields.io/badge/pre--checked-app--store--precheck-informational)](https://github.com/mavenhandle/app-store-precheck)

```markdown
[![pre-checked: app-store-precheck](https://img.shields.io/badge/pre--checked-app--store--precheck-informational)](https://github.com/mavenhandle/app-store-precheck)
```

It says the check runs, not that the app passed review.

## Development

```
npm test
```

runs `node --test plugins/mavenhandle/skills/app-store-precheck/test/precheck.test.mjs`
against the fixtures in `test/fixtures/`. The scanner is one file,
`plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs`, with no
dependencies. To report a false positive or add a rule, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).

Maintained by MavenHandle. The scanner is MIT-licensed and needs no account. Optional
hosted services are separate: [free app audit](https://mavenhandle.com/free-app-audit?utm_source=github&utm_medium=readme&utm_campaign=agent-plugin&utm_content=need-more)
and the [hosted plugin for coding agents](docs/mavenhandle-integration.md).
