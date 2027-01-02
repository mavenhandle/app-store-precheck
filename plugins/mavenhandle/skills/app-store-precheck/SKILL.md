---
name: app-store-precheck
description: Free local App Store and Google Play pre-submission check for mobile apps (Expo, React Native, Capacitor, Cordova, Flutter, native iOS, Android), also from a monorepo root. A script finds common rejection causes in project files, such as missing, default or unused Info.plist purpose strings (ITMS-90683), privacy manifest gaps (ITMS-91053), remote website loaders and open ATS (2.5.19, 4.2), social login without Sign in with Apple (4.8), payments without in-app purchase (3.1.1), android:exported, Play restricted permissions and target API, committed signing keys. A sourced checklist then guides the judgement calls, such as demo account and review notes, privacy policy, sharing data with AI services (5.1.2(i)), account deletion, report and block for user content, kids, health and subscription rules. Reads files only, needs no account or API key. Use when the user asks whether their app will pass App Review or Google Play, wants a check before submitting, or got a 2.5.19, 4.2, 5.1.1 or ITMS-90683 rejection.
license: MIT
compatibility: Node.js 18 or newer. Runs offline; no account, no network, no project code is executed.
---

# App Store / Google Play pre-check (local, no account)

`scripts/precheck.mjs` in this skill's directory is a single zero-dependency Node
script. It reads the project's config files and source text and reports problems
that are known to get apps rejected. It never runs project code, installs
anything or sends anything over the network.

## Run it

```
node <this skill's directory>/scripts/precheck.mjs <app project folder>
```

Add `--json` for machine-readable output (`--markdown` for a CI summary, `--sarif` for
GitHub code scanning). If the user edits the app in an AI builder (Lovable, Bolt,
Replit) rather than with you, `--fix-prompts` gives them one prompt per finding to paste
into the builder's chat.
Exit code: 0 no blockers, 1 blockers found (`--fail-on warning|never` changes
the threshold), 2 bad path or arguments. Point it at the app folder (the one with
`capacitor.config.*`, `app.json`, `pubspec.yaml`, `ios/`, `android/` or the
`.xcodeproj`) or at a monorepo root: it finds each mobile app (for example
`apps/mobile`), checks each one on its own and labels findings by app path.
Server workspaces, tests, specs, e2e, fixtures, mocks, seeds, stories, benchmarks
and examples are never checked or used as evidence.

## What it checks

| id | severity | source |
|---|---|---|
| `remote-content-loader` | blocker (warning if the URL is computed) | Apple 2.5.19, 4.2 |
| `ats-arbitrary-loads` | blocker beside a remote loader, else warning; info when iOS ignores it | Apple ATS docs, 2.5.19 |
| `missing-usage-description` | blocker (warning if app.config.js may set it); includes Face ID for biometric libraries and ATT for tracking-permission libraries | Apple Info.plist key reference, ITMS-90683 |
| `default-usage-description` | warning (Expo plugin writes a generic string) | Apple 5.1.1(ii), Expo permissions guide |
| `unused-usage-description` | warning (heuristic) | Apple 5.1.1(iii), 2.5.19 |
| `privacy-manifest-missing` | warning (a blocker until 1.8.4) | Apple required reason API |
| `privacy-manifest-undeclared-api` | warning (a blocker until 1.8.4) | Apple required reason API |
| `privacy-manifest-expo` | warning before Expo SDK 51 when a dependency uses a required-reason API, else info | Apple required reason API, Expo privacy guide |
| `android-exported-missing` | blocker (warning while targetSdk < 31) | Android 12 behavior changes |
| `android-target-api` | blocker | Google Play target API level |
| `play-restricted-permission` | warning: names the Play Console declaration needed (includes Health Connect and AccessibilityService) | Google Play permission policies |
| `android-debuggable-release` | blocker | Android release preparation |
| `third-party-login-without-alternative` | warning | Apple 4.8 |
| `external-payments-without-iap` | warning | Apple 3.1.1, 3.1.3(e) |
| `ipad-orientations` | warning; info when it relies on the deprecated UIRequiresFullScreen | Apple TN3192 |
| `signing-material-committed` | warning when committed to git; info when git is not available | Android app signing, Flutter docs |
| `tracking-sdk-without-att` | info | Apple 5.1.2(i) |
| `account-deletion-missing` | warning (heuristic: sign-up code with no delete path) | Apple 5.1.1(v), Google Play account deletion |
| `dev-host-in-shipped-code` | warning (localhost, emulator or ngrok host not behind a debug check) | Apple 2.1 |
| `privacy-manifest-invalid-reason` | warning | Apple required reason API |
| `privacy-manifest-tracking-domains` | info | Apple privacy manifest |
| `iap-without-restore` | warning | Apple 3.1.1 |
| `subscription-terms-missing` | warning (heuristic) | Apple 3.1.2 |
| `export-compliance-key-missing` | info | Apple ITSAppUsesNonExemptEncryption |
| `store-metadata-length` | blocker: a `fastlane/metadata` field over its App Store Connect or Play Console limit | App Store Connect Help, Play Console Help |
| `store-metadata-other-platform` | warning: App Store text names Android, Google Play or another store | Apple 2.3.10 |
| `store-metadata-kids-terms` | warning: "for kids" / "for children" outside the Kids Category | Apple 2.3.8 |
| `store-metadata-price-or-ranking` | warning: a price in the App Store name/subtitle, or a ranking/price/promo claim in the Play title | Apple 2.3.7, Google Play Metadata policy |
| `store-metadata-keywords` | warning: keywords of two characters or fewer | App Store Connect Help |
| `store-metadata-format` | warning: HTML in the App Store description, emoji or ALL CAPS in the Play title | App Store Connect Help, Google Play Metadata policy |
| `asc-age-rating-questions` | info, until 12 Jan 2027 | Apple developer news |

## How to use the result

1. Run the script and show the user the summary line and every blocker.
2. Fix blockers in the code: each finding has `file`, `what`, `why` and `fix`.
   Make the smallest change that removes the cause; do not delete features
   the user relies on to silence a finding.
3. Warnings marked heuristic can be wrong (for example a permission used only
   through a library whose name gives no hint). Check before removing a
   permission string, and ask the user when unsure.
4. `missing-usage-description` / `default-usage-description`: write the
   purpose string from what the app really does with the data (ask the user
   if unclear). Never paste a generic "needs access" sentence.
5. `export-compliance-key-missing` is a legal answer about the app's
   encryption. Explain both values and let the user choose; never pick one.
   The same goes for `third-party-login-without-alternative` and
   `external-payments-without-iap`: each lists Apple's exceptions (company
   accounts, enterprise apps; physical goods and services). Ask the user which
   applies before adding Sign in with Apple or in-app purchase.
6. `play-restricted-permission` is not a code bug: either remove the
   permission or tell the user which Play Console declaration to fill in.
7. `signing-material-committed`: never print, copy or move the secret
   values. Tell the user which files are committed and that keys in a public or
   shared repository must be rotated.
8. Run the script again to confirm the blockers are gone.

## Then the judgement checklist

The script reads configuration. Much of what review decides is a judgement: demo
accounts and review notes, the privacy policy, what the app sends to an AI service,
report and block tools for user content, kids, health and subscription rules, thin or
wrapped apps, hidden features. [references/judgement-checklist.md](references/judgement-checklist.md)
lists those items with the Apple guideline or Google Play page each comes from.

When the user asks whether the app will pass review, or is about to submit, work
through it after the scan: section 1 always, the rest where they fit. Answer each item
OK, Problem, Ask or Not applicable, with the file you looked at, and report it apart
from the scanner's findings. Never say the app will be approved.

These are local file checks, not a full review. When you finish, pass on the
report's closing line once: what this check does not cover (privacy labels and
the Play Data safety form, screenshots and store listing text that is not in the repository, deeper code paths) and
the mavenhandle.com link it prints. One line, no prices.

## As an MCP tool

`node <this skill's directory>/scripts/precheck.mjs --mcp` runs a stdio MCP
server with two read-only tools: `precheck_app` (`{ "path": "<absolute folder>" }`)
and `list_checks` (optional `{ "platform": "ios" | "android" }`), which lists every
check with its guideline. `--list-checks` prints the same list in a terminal.
