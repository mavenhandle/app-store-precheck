# State of mobile app preflight 2027

30 open-source mobile apps, checked for App Store and Google Play submission risks with
[`app-store-precheck`](../../README.md), then every finding checked by hand.

This is a study of the scanner as much as of the apps. Scanner findings are **risks, not
rejections**: nobody here submitted anything to Apple or Google, and an app that ships today
can carry a finding that review never acts on. Repositories are anonymised (ids like `expo-03`).
There is no leaderboard, and none is planned.

- Sample: 5 each of Expo, React Native (bare), Capacitor/Cordova, Flutter, native iOS, native
  Android. Picked by a fixed rule before any scan (see [methodology.md](methodology.md)).
- Scanner: v1.8.1 at commit `0c2109e`. Repositories pinned to the commit recorded on 2026-12-30.
- Data: [results.json](results.json). Rerun: [reproduce.mjs](reproduce.mjs) (clones and scans,
  never runs project code).

## Headline numbers

| | |
|---|---|
| Repositories scanned | 30 |
| Repositories where the scanner found an app | 28 (2 Expo monorepos were missed, see below) |
| Findings (excluding the dated App Store Connect age-rating reminder) | 143 |
| Confirmed by hand | 18 (13%) |
| Conditional (real configuration, a risk only in some contexts) | 66 (46%) |
| **False positives** | **57 (40%)** |
| Inconclusive | 2 |
| Repositories with at least one confirmed finding | 10 of 30 |
| Repositories with at least one confirmed or conditional finding | 24 of 30 |

By severity:

| Severity | Findings | Confirmed | Conditional | False positive | Inconclusive |
|---|---|---|---|---|---|
| blocker | 28 | 13 | 3 | 12 | 0 |
| warning | 103 | 0 | 62 | 39 | 2 |
| info | 12 | 5 | 1 | 6 | 0 |

The 40% false-positive rate is the honest figure for the scanner as released. It is not
spread evenly: four checks produced most of it (below).

## What was confirmed

All 13 confirmed blocker-severity findings come from two rules:

- **Privacy manifest (required-reason APIs): 12 findings in 7 repositories.** The app's own
  native code (Swift, a local Expo module, a local Flutter plugin) uses `UserDefaults`, file
  timestamps, `systemUptime` or disk-space APIs, and either no `PrivacyInfo.xcprivacy` exists
  or the one that exists does not declare the category. Apple's documentation says such
  uploads are not accepted. **But several of these are long-published App Store apps whose
  repositories contain no privacy manifest at all**, which suggests that for an app's own code
  the requirement is enforced as a warning email (ITMS-91053) rather than a refused upload.
  We did not upload anything to test this. We report the configuration as
  confirmed and the "blocker" severity as probably overstated.
- **Google Play target API: 1 repository** targets API 35; Google Play requires 36 for new apps and
  updates (requirement as verified on 2026-11-30).

Confirmed info-level findings (5): export-compliance key not set in the release plist (2),
iPad orientations relying on the deprecated `UIRequiresFullScreen` (1), an ATS key that has no
effect (1), committed App Store provisioning profiles, which are not secrets (1).

No committed signing key or other secret was confirmed. The one "Apple private key" the
scanner reported was an empty placeholder file.

## Per check

Eligible = repositories where the scanner found an app the check applies to (iOS checks: 23,
Android checks: 23, any app: 28, managed Expo: 3, Capacitor/Cordova as detected: 4).

| Check | Eligible repos | Findings | Repos flagged | Confirmed | Conditional | False positive | Inconclusive |
|---|---|---|---|---|---|---|---|
| `privacy-manifest-missing` | 23 | 16 | 10 | 9 | 4 | 3 | 0 |
| `privacy-manifest-undeclared-api` | 23 | 3 | 1 | 3 | 0 | 0 | 0 |
| `android-target-api` | 23 | 3 | 3 | 1 | 1 | 1 | 0 |
| `ats-arbitrary-loads` | 23 | 24 | 10 | 1 | 22 | 1 | 0 |
| `play-restricted-permission` | 23 | 24 | 14 | 0 | 24 | 0 | 0 |
| `unused-usage-description` | 23 | 27 | 9 | 0 | 9 | 17 | 1 |
| `missing-usage-description` | 23 | 11 | 4 | 0 | 1 | 10 | 0 |
| `export-compliance-key-missing` | 23 | 7 | 6 | 2 | 0 | 5 | 0 |
| `dev-host-in-shipped-code` | 28 | 12 | 11 | 0 | 0 | 11 | 1 |
| `signing-material-committed` | 28 | 5 | 5 | 1 | 1 | 3 | 0 |
| `default-usage-description` | 3 | 4 | 1 | 0 | 0 | 4 | 0 |
| `privacy-manifest-expo` | 3 | 1 | 1 | 0 | 0 | 1 | 0 |
| `remote-content-loader` | 4 | 1 | 1 | 0 | 1 | 0 | 0 |
| `android-exported-missing` | 23 | 1 | 1 | 0 | 1 | 0 | 0 |
| `ipad-orientations` | 23 | 1 | 1 | 1 | 0 | 0 | 0 |
| `third-party-login-without-alternative` | 23 | 1 | 1 | 0 | 0 | 1 | 0 |
| `tracking-sdk-without-att` | 23 | 1 | 1 | 0 | 1 | 0 | 0 |
| `subscription-terms-missing` | 23 | 1 | 1 | 0 | 1 | 0 | 0 |

Never triggered (all eligible as above): `privacy-manifest-invalid-reason`,
`privacy-manifest-tracking-domains`, `external-payments-without-iap`, `iap-without-restore`,
`android-debuggable-release`, `account-deletion-missing`. A check that never fires on 30
maintained, shipped apps is not evidence that it works; it is evidence that these apps do not
have that problem, or that the check cannot see it.

Two "conditional" groups deserve a plain reading:

- **`play-restricted-permission` (14 repositories)**: every one is a real permission in the
  shipped manifest (foreground-service types, media access, `QUERY_ALL_PACKAGES`, background
  location, Health Connect, full-screen intents). Each needs a Play Console declaration. These
  apps are on Play, so they have presumably filed it. For a new app it is a real checklist item.
- **`ats-arbitrary-loads` (10 repositories)**: mostly clients of self-hosted servers (media,
  chat, home automation), browsers and VPNs, where accepting any host is the point.

## Per framework

| Framework | Repos | Repos with an app found | Apps found | Findings | Confirmed | Conditional | False positive | Repos with a confirmed finding |
|---|---|---|---|---|---|---|---|---|
| Expo | 5 | 3 | 3 | 16 | 3 | 5 | 8 | 1 |
| React Native (bare) | 5 | 5 | 5 | 22 | 1 | 14 | 6 | 1 |
| Capacitor / Cordova | 5 | 5 | 6 | 13 | 2 | 7 | 4 | 2 |
| Flutter | 5 | 5 | 17 | 36 | 8 | 17 | 11 | 3 |
| Native iOS | 5 | 5 | 8 | 44 | 4 | 14 | 25 | 3 |
| Native Android | 5 | 5 | 5 | 12 | 0 | 9 | 3 | 0 |

Five repositories per framework is too few to compare frameworks. The table shows where the
scanner struggles (native iOS: large Xcode projects and plists not named `Info.plist`), not
which framework produces better apps. Monorepos count once per repository; one Flutter
repository holds 12 apps and packages, which inflates that row.

## False positives (and what we changed)

Each item has a minimal reproduction as a test in
`plugins/mavenhandle/skills/app-store-precheck/test/precheck.test.mjs` (the "study FP" tests),
which fails on v1.8.1 and passes after the fix (commit `42e0ac9`).

1. **Plists not named `Info.plist`.** Apps whose target plist is `App-Info.plist` (set by
   `INFOPLIST_FILE`) got "missing purpose string" blockers for keys they declare, and the
   scanner read a test-baseline plist inside `.xcodeproj` instead. Fixed: plists named by
   `INFOPLIST_FILE` are read; plists inside `.xcodeproj` are not; local/debug variants
   (`*Local-Info.plist`, `*Dev-Info.plist`) are skipped.
2. **Large Xcode projects.** A `project.pbxproj` over 1 MB was not read at all, so its build
   settings were invisible. Fixed: the cap for `.pbxproj` is 16 MB.
3. **Other platforms' folders.** A Flutter app's `macos/` and `linux/` code counted as iOS
   evidence (a privacy-manifest blocker from a Linux `stat()` call), and its macOS plist got
   an ATS warning. Fixed.
4. **Test code.** Test targets named `AppTests`/`AppUnitTests`/`app-tests`, `__e2e__`,
   `testing` modules and files named `test.ts` were read as shipped code (dev-host warnings,
   a location blocker from a mock, a test keystore). Fixed.
5. **SwiftUI previews and build tooling.** LAN addresses in `#Preview` blocks and in
   `gulpfile.js` were reported as development hosts. Fixed.
6. **Dynamic Expo config.** Purpose strings, `usesNonExemptEncryption` and
   `privacyManifests` set in `app.config.js` were reported missing. The file is still never
   run; its text is now searched for the key or option name. Fixed.
7. **Flutter package names.** `file_picker`, `image_picker` and friends did not match
   evidence patterns written for npm names (`file-picker`). Fixed.
8. **New Speech API.** `import Speech` / `SpeechTranscriber` did not count as speech use. Fixed.
9. **Empty placeholder files.** A 0-byte `.p8` was reported as a committed Apple private key.
   Fixed.

Re-scanning the same 30 clones after the fixes: **123 findings, 31 false positives (25%)**.
The fixes removed 28 false positives and no confirmed or conditional finding; reading the
correct plists (and re-reading a few rules) produced 8 findings the old version did not report
in that form (5 conditional, 1 confirmed, 2 false positive). Because the fixes were designed on this sample, 25% is an optimistic,
in-sample figure. It needs a fresh sample to mean anything.

**Not fixed** (each needs more than a clear-cut correction, or is a judgement call):

- **Web content capabilities.** In Capacitor apps and browsers, web pages use the camera,
  microphone and location through WKWebView (`<input type="file" accept="image/*">`,
  `getUserMedia`, geolocation). The scanner calls those purpose strings unused.
- **Dependencies it does not follow.** Flutter `path:` packages, Swift packages outside the
  app folder, and the Calls plugin of a chat app: real use, reported as unused.
- **Development addresses that are intentional**: an app's own embedded web server, a VPN's
  local proxy, a regtest network URL, `new URL(x, "http://localhost")` as a parsing base,
  placeholder hint text. After the fixes, `dev-host-in-shipped-code` still produced no
  confirmed finding in this sample.
- **Attribution.** Some findings name an extension's plist or privacy manifest (a widget, a
  TV top-shelf extension) instead of the app's.
- **A shared debug keystore under another name than `debug.keystore`** is reported as signing
  material.

**Fixed after this study** (later releases; the numbers above are from v1.8.1 and were not
re-run):

- v1.8.2: Expo apps configured only by `app.config.*`, a Capacitor app in a folder named
  `ios/`, and Expo `android.permissions` next to a module manifest (the three misses below).
- v1.8.3: `NSAllowsArbitraryLoads` set in `app.config.*` is reported.
- v1.8.4: Flutter `camera` with `enableAudio: false` no longer needs a microphone string;
  sample and demo apps next to a real app are skipped, with a note; Google Sign-In used only
  for Google API access no longer counts as a login. The two privacy-manifest checks are now
  warnings, because most of their hits here could not be confirmed.

## Misses found in spot checks

We read 8 repositories by hand looking for problems the scanner should have reported: 2
where it reported nothing at all, and 6 where we looked at checks that had stayed silent.

- **2 Expo apps not found at all.** In a monorepo, an Expo app configured only by
  `app.config.ts`/`app.config.js` (no `app.json` with an `expo` key) is not discovered, so
  nothing in it was checked. Both set `NSAllowsArbitraryLoads` (would be conditional).
- **A Capacitor app in a folder named `ios/`** was detected as a native app, so the
  web-wrapper checks were skipped. Its config sets `server.url` from an environment variable
  (the same conditional pattern the scanner flags elsewhere).
- **Expo `android.permissions` ignored** when any module in the app has its own
  `AndroidManifest.xml`: a restricted foreground-service permission was left out of the list
  (the check still fired for another one).
- **Large `.pbxproj` files unread** (2 repositories) hid build-setting plist keys and iPad
  orientations. Fixed (item 2 above).
- **An NFC plugin with no NFC purpose string**: inconclusive, the scanner has no NFC rule and
  we could not tell whether NFC is used on iOS.
- No miss found in 3 of the 8 (a native iOS app, a bare React Native app, a native Android app).

## Limitations

- 30 repositories, 5 per framework, all open source, mostly large and actively maintained.
  Closed-source apps built with no-code tools or AI builders, the scanner's main users, look
  different; this sample says little about them.
- Selection favours popular repositories (stars) and, for 27 of 30, repositories that link a
  store page. Three Capacitor/Cordova slots were filled without a store link because only two
  candidates had one.
- One person validated the findings, by reading files. There was no second reviewer and no
  build or submission. "Confirmed" means the configuration is what the scanner said and an
  Apple or Google document says it is required; it does not mean review would reject it.
- Only what is in the repository was assessed. CI-generated files, App Store Connect and Play
  Console settings (declarations, export compliance answered in the console, EULA fields),
  store listings, privacy labels and the Data safety form were not.
- The age-rating reminder (`asc-age-rating-questions`) is excluded from all counts: it is a
  dated reminder shown for every iOS app.
- The post-fix false-positive rate is measured on the same sample the fixes were designed on.
