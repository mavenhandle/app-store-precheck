# Rules reference

Every check the scanner runs, the severity it reports and the Apple or Google source
it is based on. Severities are explained in the [README](../README.md#what-blocker-warning-and-info-mean).
A finding is a risk to look at, not a prediction of what App Review or Google Play will decide.

| Check | Severity | Based on |
|---|---|---|
| `missing-usage-description`: a dependency (expo-camera, expo-image-picker, expo-location, expo-av, expo-audio, expo-contacts, react-native-vision-camera, @capacitor/camera, @capacitor/geolocation, Flutter image_picker, camera, geolocator), a biometrics library (expo-local-authentication, react-native-biometrics, react-native-touch-id, capacitor-native-biometric, @aparajita/capacitor-biometric-auth, Flutter local_auth), a tracking-permission library or your own Swift/Objective-C needs an Info.plist purpose string that is not declared | blocker (warning for a managed Expo app with an `app.config.js`/`.ts`, which is not read and may set it) | Apple Info.plist key reference, ITMS-90683 |
| `default-usage-description`: an Expo config plugin will write its generic "Allow $(PRODUCT_NAME) to access your camera" text | warning | Apple 5.1.1(ii), Expo permissions guide |
| `unused-usage-description`: a purpose string with no matching library or API (heuristic; react-native-keychain and expo-secure-store count for Face ID) | warning | Apple 5.1.1(iii), 2.5.19 |
| `remote-content-loader`: Capacitor `server.url` or Cordova `<content src>` points at a website, so the app shows a hosted site instead of its bundled files. This is a high rejection risk, not an automatic rejection: an app that is mostly a website can fail 4.2 (minimum functionality), and content that is not in the reviewed binary can fail 2.5.19 (functionality App Review cannot see) | blocker when the URL is written out; warning when Capacitor `server.url` comes from an expression that may be empty in release builds | Apple 2.5.19, 4.2 |
| `ats-arbitrary-loads`: `NSAllowsArbitraryLoads` is on, in an Info.plist, `app.json` or (read as text, when Expo generates the iOS project) `app.config.*` | blocker next to a remote loader, else warning; info when a more specific ATS key makes iOS ignore it | Apple ATS docs |
| `privacy-manifest-missing`: no `PrivacyInfo.xcprivacy` in a native iOS project | warning (a blocker until 1.8.4) | Apple required reason API |
| `privacy-manifest-undeclared-api`: your native code uses a required-reason API that the privacy manifest does not declare | warning (a blocker until 1.8.4) | Apple required reason API |
| `privacy-manifest-expo`: managed Expo app, a dependency uses a required-reason API, no `ios.privacyManifests` | warning before SDK 51, else info | Apple, Expo privacy guide |
| `android-exported-missing`: an activity, service or receiver in `src/main/AndroidManifest.xml` has an `<intent-filter>` and no `android:exported` | blocker (warning while targetSdk < 31) | [Android 12 behavior changes](https://developer.android.com/about/versions/12/behavior-changes-12#exported) |
| `android-target-api`: `targetSdk` below what Google Play requires (36) | blocker | Google Play target API level |
| `play-restricted-permission`: the app manifest or Expo `android.permissions` asks for SMS / Call Log, `MANAGE_EXTERNAL_STORAGE`, `QUERY_ALL_PACKAGES`, `REQUEST_INSTALL_PACKAGES`, `ACCESS_BACKGROUND_LOCATION`, `USE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `FOREGROUND_SERVICE_*`, `READ_MEDIA_IMAGES`/`VIDEO`, Health Connect (`android.permission.health.*`) or declares an `AccessibilityService`; names the Play Console declaration you will need (`tools:node="remove"` is respected) | warning | Google Play permission policies, Health apps declaration, AccessibilityService policy |
| `third-party-login-without-alternative`: Google Sign-In, Facebook Login (when `LoginManager`/`LoginButton` is used) or an expo-auth-session Google/Facebook provider, and no Sign in with Apple (library, entitlement or `ASAuthorizationAppleIDProvider`). 4.8 asks for an equivalent login option, and Sign in with Apple is one way to meet it; the rule also does not apply to apps that only use your own account system, require an existing education or enterprise account, use a government ID, are a client for that specific service, or are an alternative marketplace. The finding lists these exceptions; the scanner cannot tell whether one applies, and it only recognises Sign in with Apple as the equivalent option | warning | Apple 4.8 |
| `external-payments-without-iap`: Stripe, PayPal, Braintree or Razorpay client SDK and no in-app purchase library or StoreKit code. A payment SDK alone is not a 3.1.1 violation: physical goods and real-world services must not use in-app purchase (3.1.3(e)), and US storefront apps may link out to other payment methods. The warning asks you to confirm nothing digital is sold in the app | warning | Apple 3.1.1, 3.1.3(e) |
| `ipad-orientations`: the iOS target includes iPad, its iPad orientations leave some out and `UIRequiresFullScreen` is not set | warning (info when it relies on that deprecated key) | Apple TN3192, ITMS-90474 |
| `signing-material-committed`: a release keystore, `.p12`, `.p8`, `key.properties` or gradle signing passwords, or a Google service account key is in the project (read from `.git/index`; the standard `debug.keystore` and `google-services.json` / `GoogleService-Info.plist` never count, and no value is printed) | warning when committed to git; info when they are only provisioning profiles, or when there is no git index to confirm they are committed | Android app signing, Flutter docs |
| `tracking-sdk-without-att`: an ads or attribution SDK and no `NSUserTrackingUsageDescription` (these SDKs work without ATT, so this only matters if you track) | info | Apple 5.1.2(i) |
| `account-deletion-missing`: the app's code creates accounts (Firebase `createUserWithEmailAndPassword`, Supabase `auth.signUp`, Clerk `signUp.create`, Amplify `signUp({...})` and similar calls) and nothing in the code looks like a way to delete one (`deleteUser(`, `user.delete(`, "delete account" text and similar). Heuristic: a deletion flow under another name, or one that lives only on a server or website, is not seen; signing in alone does not count as account creation | warning | Apple 5.1.1(v), Google Play account deletion |
| `dev-host-in-shipped-code`: `localhost`, `127.0.0.1`, `10.0.2.2`, a `192.168.x.x` address or an ngrok host in app code, not behind `__DEV__` / `kDebugMode` / `#if DEBUG` (build configs, scripts and tests are skipped) | warning | Apple 2.1 |
| `privacy-manifest-invalid-reason`: a declared required-reason category has no reason code, or a code that is not one of Apple's for that category (also checks Expo `ios.privacyManifests`) | warning | Apple required reason API, ITMS-91053 |
| `android-debuggable-release`: `android:debuggable="true"` in the main manifest, or `debuggable true` in the release build type | blocker | Android release preparation |
| `iap-without-restore`: an in-app purchase library or StoreKit code and no restore call | warning | Apple 3.1.1 |
| `subscription-terms-missing`: a subscription library or subscription API and no Terms of Use / EULA link in the app code | warning | Apple 3.1.2 |
| `privacy-manifest-tracking-domains`: `NSPrivacyTracking` is true with no tracking domains | info | Apple privacy manifest |
| `export-compliance-key-missing`, `asc-age-rating-questions` | info | Apple docs and developer news |
| `store-metadata-length`: a store listing field kept as fastlane metadata (`fastlane/metadata/<locale>/*.txt` for the App Store, `fastlane/metadata/android/<locale>/*.txt` for Google Play) is over its limit: App Store name 2–30 characters, subtitle 30, keywords 100 bytes, promotional text 170, description and What's New 4,000, App Review notes 4,000 bytes; Play app name 30, short description 80, full description 4,000 | blocker | [App Store Connect Help](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information), [Play Console Help](https://support.google.com/googleplay/android-developer/answer/9859152) |
| `store-metadata-other-platform`: App Store listing text (not the review notes) names Android, Google Play, Play Store, Galaxy Store or AppGallery | warning | Apple 2.3.10 |
| `store-metadata-kids-terms`: App Store listing text says "for kids" or "for children"; reserved for the Kids Category, which the scanner cannot see, so it is a question for you | warning | Apple 2.3.8 |
| `store-metadata-price-or-ranking`: a price or discount in the App Store name or subtitle; or "#1", "best", "popular", "Editor's choice", a price or a discount in the Google Play title | warning | Apple 2.3.7, [Google Play Metadata policy](https://support.google.com/googleplay/android-developer/answer/9898842) |
| `store-metadata-keywords`: App Store keywords with entries of two characters or fewer | warning | App Store Connect Help |
| `store-metadata-format`: HTML tags in the App Store description; an emoji or ALL CAPS in the Google Play title | warning | App Store Connect Help, Google Play Metadata policy |

The text inside each finding (its What, Why and Fix lines) is written by the scanner and
cites the guideline or policy it comes from. Where that text and this table differ in tone,
this table is the more careful statement: the scanner sees files, not the decision a
reviewer makes.

## How projects are read

Expo apps are read the way prebuild writes them: a key set in `ios.infoPlist` or in a
config plugin option (for example `["expo-camera", { "cameraPermission": "..." }]`)
counts, and a module whose plugin adds a default string gets a warning, not a blocker.
The checks are file-based and conservative, and `app.config.js` is never run. No project
code is executed.

Server workspaces, tests (`test`, `__tests__`, `*.test.*`, `*.spec.*`), `e2e`,
`fixtures`, `mocks`, `seed`, `stories`, `benchmark` and `example` folders are never
checked and never count as evidence that the app uses something. Neither are Xcode test
targets, `test.ts` files, gulpfiles, SwiftUI `#Preview` / `PreviewProvider` blocks, or a
Flutter app's `macos/` and `linux/` folders when the question is what the iOS app does.

Info.plist files are found by name and also by the `INFOPLIST_FILE` each target sets (for
example `App-Info.plist`); plists stored inside an `.xcodeproj` are not read as the app's.
Keys set in `app.config.js` / `app.config.ts` are read as text (the file is never run), so
a usage string defined there counts.

The Flutter `camera` plugin needs `NSMicrophoneUsageDescription` because a
`CameraController` records sound by default. When the Dart code builds at least one
`CameraController` and every one of them passes `enableAudio: false` (comments ignored),
the microphone string is not required for it; any controller left at the default or set to
`true` keeps the requirement.

Google Sign-In (`google_sign_in`, `@react-native-google-signin/google-signin`) does not count
as a login for the Sign in with Apple check when it is only used to authorise Google API
calls: the code asks for a Google API scope beyond identity (for example
`DriveApi.driveAppdataScope` or a `https://www.googleapis.com/auth/calendar` scope URL), and
nothing hands the Google identity to an account system (no `idToken`, `serverAuthCode`,
`serverClientId` / `webClientId`, `GoogleAuthProvider`, `signInWithCredential`,
`signInWithIdToken`, Google sign-in button or FlutterFire UI Google provider). If any of
those appear, it is treated as a login as before.

Expo `android.permissions` in `app.json` count alongside the permissions in manifests a
local module or library ships (`modules/*/android/src/main/AndroidManifest.xml`), because
prebuild merges both. When the app's own `android/app/src/main/AndroidManifest.xml` is
committed, that manifest is what the build uses, so `app.json` permissions are not added
on top of it.

## Monorepos

Run it at the repository root and it finds every mobile app under it (for example
`apps/mobile`, `packages/app`, `mobile/`) by its `app.json`, `app.config.*`,
`capacitor.config.*`, `pubspec.yaml`, `config.xml`, `.xcodeproj` or `android/` project,
checks each one on its own, prints a one-line summary per app and labels each finding with
its path:

Sample and demo apps are not what ships: a found app whose folder (or a folder above it)
is named `sample`, `samples`, `demo`, `demos`, or a name such as `SampleBrowser`, `DemoApp`,
`demo-app`, `CameraExample` or `plugin-demo` is skipped when a real app is found in the
same run, and a note lists the skipped folders. A sample inside the real app's folder is
left out of that app's files too. When only sample apps are found (a repository of samples),
they are all checked. `example` and `examples` folders are never read at all, as above.

An Expo app with only `app.config.js` / `app.config.ts` (no `app.json`) is found when its
`package.json` depends on `expo` or the config file names Expo's config type
(`ExpoConfig`, `expo/config`); an `app.config.ts` of another framework, such as Angular's,
is not an app. A Capacitor project is found by its `capacitor.config.*` even when its own
folder is named `ios/` or `android/`; only the copies `npx cap sync` writes into
`ios/App/App/` and `android/app/src/main/assets/` are ignored, so the native Xcode project
inside a Capacitor app is never reported as a separate native app.

```
App Store / Google Play pre-check  ./my-monorepo
Found 1 app:
  apps/mobile  React Native (ios, android): 1 blocker, 4 warnings, 0 info

== apps/mobile ==

BLOCKER  android-exported-missing  apps/mobile/android/app/src/main/AndroidManifest.xml:19
...
```
