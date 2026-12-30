# Methodology

## Dates and versions

- Sample drawn, repositories pinned and scanned: 2026-12-30.
- Scanner: `@mavenhandle/app-store-precheck` v1.8.1, commit `0c2109e`, run as
  `node precheck.mjs <repository root> --json` (default options). Monorepo roots were scanned
  as they are; the scanner finds the apps inside.
- Re-scan after the false-positive fixes: commit `42e0ac9`, same clones.
- Rule dates inside the scanner: Google Play target API 36 for new apps and updates (verified
  2026-11-30); Apple required-reason codes verified 2026-12-08. The age-rating reminder is
  excluded from all counts.

## Selection rule (fixed before any scan)

1. **Candidates.** A list of 65 well-known open-source mobile applications, 10 to 13 per
   framework, written down before any repository metadata was fetched: real, end-user apps
   (no templates, SDKs, UI kits, tutorials, examples or abandoned experiments), from GitHub
   topic searches and well-known open-source app lists.
2. **Eligible** if, by the GitHub API on 2026-12-30:
   - not archived and not a fork;
   - the latest commit on the default branch is on or after 2025-12-30 (maintained in the
     last 12 months);
   - the README links `apps.apple.com`, `itunes.apple.com`, `testflight.apple.com` or
     `play.google.com` (shipped to a store);
   - the git tree at that commit holds an app of the declared framework:
     - **Expo**: `expo` dependency and an Expo app config (`app.json` with an `expo` key or
       `app.config.*`), with no committed `ios/` Xcode project at the app root;
     - **React Native (bare)**: `react-native` app with committed `ios/*.xcodeproj` and an
       `android/` Gradle project at the app root;
     - **Capacitor/Cordova**: `capacitor.config.*` or a Cordova `config.xml`;
     - **Flutter**: `pubspec.yaml` with `flutter` and `ios/`/`android/` folders;
     - **Native iOS**: an Xcode iOS project with no cross-platform framework;
     - **Native Android**: a Gradle Android app with no cross-platform framework.

   The store-link test is a text match on the README. The framework test was run on the
   git tree of each pick (and of the next candidates where a pick was in doubt).
3. **Pick**: per framework, the 5 eligible candidates with the most stars. If fewer than 5
   have a store link, fill the remaining slots with the highest-starred candidates that meet
   every other rule. This happened once: only 2 Capacitor/Cordova candidates linked a store,
   so 3 were taken without a store link (all three publish mobile apps; their READMEs do not
   link the store pages).
4. The commit SHA of each pick was recorded with the rule before cloning. No repository was
   replaced after scanning, whatever its results.

Ids (`expo-01` and so on) are assigned per framework in the order of the SHA-256 of the
repository name, so they do not follow stars or results.

The list of candidates, the picks and their SHAs are kept privately so that no repository is
named in a public "findings" document. `reproduce.mjs` takes that list as input; we can share
it with researchers who want to audit the sample.

## Fetching and scanning safely

`reproduce.mjs` (zero dependencies, Node 18+, `git`):

- fetches each repository at exactly the recorded commit, depth 1, into its own folder;
- turns off git hooks, LFS smudge filters, fsmonitor, submodule recursion and the `file://`
  protocol for that git process;
- never runs anything from the repository: no package install, no CocoaPods, Gradle, Flutter
  or Xcode, no scripts, no build. The only program that touches the files is the scanner, which
  reads them;
- writes the scanner's JSON per repository and deletes the clones unless `--keep` is given.

## Validation

Every finding was opened in the clone and classified by hand:

| Class | Meaning |
|---|---|
| **confirmed** | The configuration is as reported, and an Apple or Google document says it is required or the rule says it is wrong. An established configuration issue. |
| **conditional** | Real configuration, but a risk only in some contexts: a Play Console declaration the publisher may already have filed, `NSAllowsArbitraryLoads` in a client for self-hosted servers, a purpose string that looks unused but is harmless, a sub-project that may not be published. |
| **false positive** | The scanner was wrong: the key is declared in a plist it did not read, the evidence is a test or another platform, the capability is used in a way it does not see, the file is an empty placeholder, the app is a sample. |
| **inconclusive** | Could not be settled from the repository alone. |

Per check, a repository is **eligible** when the scanner detected an app that the check
applies to: iOS checks need an app with an iOS target (23 repositories), Android checks an
Android target (23), Expo-managed checks a managed Expo app (3), web-wrapper checks a detected
Capacitor/Cordova app (4), the rest any detected app (28). The 2 repositories in which the
scanner found no app are eligible for nothing; they are counted as misses instead.

**Misses.** 8 repositories were also read by hand for problems the scanner should have
reported: the 2 where it found nothing, and 6 where we looked at checks that had stayed silent
(purpose strings against dependencies, privacy manifests, target API, Play permissions and
app discovery). This estimates misses; it does not measure recall.

## What was not assessed

- Anything outside the repository: App Store Connect and Play Console state (export
  compliance answered in the console, Play declarations, EULA fields, review notes), privacy
  nutrition labels and the Data safety form, store listings and screenshots.
- Generated files: Expo prebuild output, CocoaPods and Gradle merged manifests, privacy
  manifests copied in at build time, anything produced by CI.
- Behaviour at run time and third-party SDK behaviour.
- Whether App Review or Play review would act on any finding. Nothing was built or submitted.

## Reproducing

```sh
# sample.json: [{ "id": "expo-01", "url": "https://github.com/<owner>/<repo>", "sha": "<40 hex>" }, ...]
node research/mobile-preflight-2027/reproduce.mjs --list sample.json \
  --work /tmp/preflight-repos --out /tmp/preflight-raw
```

To reproduce the post-fix numbers, run it from commit `42e0ac9` or later. Validation
classes are not produced by the script; they are in `results.json`.

## results.json

- `repositories`: id, framework, whether the README links a store, whether an iOS/Android app
  was detected.
- `totals`, `per_check`, `per_framework`: the counts in the README.
- `findings`: one row per finding of the v1.8.1 scan: repository id, framework, check id,
  severity, validation class.
- `after_fixes`: the same for the re-scan at `42e0ac9`, plus what the fixes removed.
