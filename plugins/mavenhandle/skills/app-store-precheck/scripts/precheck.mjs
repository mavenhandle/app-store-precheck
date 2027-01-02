#!/usr/bin/env node
// App Store / Google Play rejection pre-check. MIT licensed, part of
// https://github.com/mavenhandle/app-store-precheck
//
// Zero dependencies, Node 18+. Reads files only: it never runs project code,
// never installs anything and never uses the network.
//
//   node precheck.mjs [projectDir] [--json|--markdown] [--fail-on blocker|warning|never]
//                                             one-shot report (exit 1 if blockers)
//   node precheck.mjs --mcp                   stdio MCP server, tools `precheck_app` and `list_checks`

import { readdirSync, readFileSync, statSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, resolve, basename, extname, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const VERSION = '1.8.10';
export const MORE_URL = 'https://mavenhandle.com';
// What these local file checks do not look at; said once, in the closing line.
export const NOT_COVERED = Object.freeze([
  'App Store privacy labels and the Play Data safety form',
  'screenshots and store listing text that is not in the repository',
  'deeper code paths and third-party SDK behaviour',
]);
const UTM_MEDIUMS = new Set(['cli', 'mcp', 'skill', 'action']);

/** Where the run came from, for the link's utm_medium. */
export function utmMedium({ mode = 'cli', env = {}, scriptPath = '' } = {}) {
  if (mode === 'mcp') return 'mcp';
  const forced = String(env.PRECHECK_UTM_MEDIUM || '').toLowerCase();
  if (UTM_MEDIUMS.has(forced)) return forced;
  // Run by a coding agent from an installed skill directory.
  const agent = env.CLAUDECODE || Object.keys(env).some((k) => k.startsWith('CODEX_'));
  if (agent && /[\\/]skills[\\/]app-store-precheck[\\/]/.test(scriptPath) && !/[\\/]node_modules[\\/]/.test(scriptPath)) return 'skill';
  return 'cli';
}

export function moreInfo(medium = 'cli') {
  const m = UTM_MEDIUMS.has(medium) ? medium : 'cli';
  return {
    url: `${MORE_URL}/?utm_source=precheck&utm_medium=${m}`,
    notCovered: [...NOT_COVERED],
  };
}

// Shown only in the terminal report a person reads, never to agents (MCP, --json) or in PR comments.
export const STAR_LINE = 'Found this useful? Star it so other app developers find it: https://github.com/mavenhandle/app-store-precheck';

export function closingLine(medium) {
  const more = moreInfo(medium);
  return `Not checked here: ${NOT_COVERED.join('; ')}. MavenHandle's full scan goes further: ${more.url}`;
}

// Public mavenhandle.com pages on a finding's topic (each checked to return
// 200 with real content on 2026-12-02). Add one only after checking it.
const LEARN_MORE = {
  'remote-content-loader': 'https://mavenhandle.com/blog/apple-2-5-19-ai-builder-wrapper-rejections',
  'ats-arbitrary-loads': 'https://mavenhandle.com/app-compliance/insecure-network-transport',
  'unused-usage-description': 'https://mavenhandle.com/app-compliance/ios-usage-description-strings',
  'missing-usage-description': 'https://mavenhandle.com/app-compliance/ios-usage-description-strings',
  'default-usage-description': 'https://mavenhandle.com/app-permission-clearance/camera-permission-usage-description-rejection',
  'privacy-manifest-missing': 'https://mavenhandle.com/app-compliance/ios-privacy-manifest-compliance',
  'privacy-manifest-undeclared-api': 'https://mavenhandle.com/app-permission-clearance/required-reason-api-privacy-manifest',
  'privacy-manifest-expo': 'https://mavenhandle.com/app-compliance/ios-privacy-manifest-compliance',
  'export-compliance-key-missing': 'https://mavenhandle.com/launch-readiness-audit/app-store-connect-export-compliance-audit',
  'android-target-api': 'https://mavenhandle.com/app-compliance/google-play-target-api-level',
  'asc-age-rating-questions': 'https://mavenhandle.com/app-publishing/app-store-age-rating-shared-location-dating',
  'android-exported-missing': 'https://mavenhandle.com/app-compliance/exported-components-android',
  'play-sms-call-log': 'https://mavenhandle.com/app-compliance/sms-and-call-log-permissions',
  'play-all-files': 'https://mavenhandle.com/app-compliance/all-files-access-policy',
  'play-background-location': 'https://mavenhandle.com/app-compliance/google-play-background-location-policy',
  'play-photo-video': 'https://mavenhandle.com/app-compliance/photo-and-media-permissions',
  'sign-in-with-apple': 'https://mavenhandle.com/app-compliance/sign-in-with-apple-requirement',
  'app-tracking-transparency': 'https://mavenhandle.com/app-compliance/app-tracking-transparency-compliance',
  'external-payments': 'https://mavenhandle.com/app-compliance/apple-iap-vs-external-payment',
  'signing': 'https://mavenhandle.com/code-signing/android-keystore-best-practices',
};
const learnMoreUrl = (topic, id, medium) => (LEARN_MORE[topic] ? `${LEARN_MORE[topic]}?utm_source=precheck&utm_medium=${medium}&utm_content=${id}` : undefined);

// ---------------------------------------------------------------------------
// Dated facts. Re-read the source before changing a value.
// ---------------------------------------------------------------------------
export const PLAY_TARGET_API = Object.freeze({
  // "New apps and app updates must target Android 16 (API level 36) or higher"
  // (phones/tablets; Wear OS and Automotive 35, TV and XR 34).
  minimum: 36,
  // "Existing apps must target Android 15 (API level 35) or higher to remain
  // available to new users on devices running Android OS higher than your
  // app's target API level."
  existingAppsMinimum: 35,
  verifiedOn: '2026-11-30',
  source: 'https://support.google.com/googleplay/android-developer/answer/11926878',
});

export const ASC_AGE_RATING = Object.freeze({
  // "All apps must have these declarations completed by January 12, 2027."
  due: '2027-01-12',
  verifiedOn: '2026-11-30',
  source: 'https://developer.apple.com/news/?id=yxkh08us',
});

const GUIDELINES_URL = 'https://developer.apple.com/app-store/review/guidelines/';
const ATS_DOC = 'https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowsarbitraryloads';
const RRA_DOC = 'https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api';
const ENC_DOC = 'https://developer.apple.com/documentation/bundleresources/information-property-list/itsappusesnonexemptencryption';
// Store listing text kept in the repository as fastlane metadata (deliver for the App
// Store, supply for Google Play; F-Droid uses the same Android layout). Limits read
// 2027-01-02 from App Store Connect Help (App information; Platform version information)
// and Play Console Help (Create and set up your app, answer 9859152; Metadata, 9898842).
const ASC_INFO_DOC = 'https://developer.apple.com/help/app-store-connect/reference/app-information/app-and-compliance-information';
const ASC_VERSION_DOC = 'https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information';
const PLAY_LISTING_DOC = 'https://support.google.com/googleplay/android-developer/answer/9859152';
const PLAY_METADATA_DOC = 'https://support.google.com/googleplay/android-developer/answer/9898842';
export const METADATA_LIMITS = Object.freeze({
  ios: Object.freeze({
    'name.txt': { label: 'App name', max: 30, min: 2, ref: ASC_INFO_DOC },
    'subtitle.txt': { label: 'Subtitle', max: 30, ref: ASC_INFO_DOC },
    'keywords.txt': { label: 'Keywords', max: 100, bytes: true, ref: ASC_VERSION_DOC },
    'promotional_text.txt': { label: 'Promotional text', max: 170, ref: ASC_VERSION_DOC },
    'description.txt': { label: 'Description', max: 4000, ref: ASC_VERSION_DOC },
    'release_notes.txt': { label: "What's New", max: 4000, ref: ASC_VERSION_DOC },
    'notes.txt': { label: 'App Review notes', max: 4000, bytes: true, ref: ASC_VERSION_DOC },
  }),
  android: Object.freeze({
    'title.txt': { label: 'App name', max: 30, ref: PLAY_LISTING_DOC },
    'short_description.txt': { label: 'Short description', max: 80, ref: PLAY_LISTING_DOC },
    'full_description.txt': { label: 'Full description', max: 4000, ref: PLAY_LISTING_DOC },
  }),
});
const IOS_METADATA_FILE = /(^|\/)fastlane\/metadata\/([^/]+)\/(name|subtitle|keywords|promotional_text|description|release_notes)\.txt$/;
const IOS_REVIEW_NOTES_FILE = /(^|\/)fastlane\/metadata\/review_information\/notes\.txt$/;
const IOS_NON_LOCALE_DIRS = new Set(['android', 'review_information', 'trade_representative_contact_information', 'app_clip_review_information']);
const ANDROID_METADATA_FILE = /(^|\/)fastlane\/metadata\/android\/([^/]+)\/(title|short_description|full_description)\.txt$/;
const OTHER_PLATFORM_TEXT = /\b(Android|Google Play|Play Store|Galaxy Store|AppGallery)\b/i;
const PLAY_TITLE_CLAIM = /#\s?1\b|\bno\.?\s?1\b|\bnumber one\b|\bbest\b|\bpopular\b|\bapp of the year\b|\bbest of play\b|\beditor'?s'? choice\b|\d+\s?%\s?off\b|[$€£¥₹]\s?\d|\bcash\s?back\b|\bfree for (?:a )?limited time\b/i;
const PRICE_TEXT = /[$€£¥₹]\s?\d|\b\d+(?:[.,]\d{1,2})?\s?(?:USD|EUR|GBP)\b|\b\d{1,3}\s?%\s?off\b/i;
const KIDS_TERMS = /\bfor (kids|children)\b/i;
const HTML_TAG = /<\/?(?:b|i|u|br|p|a|ul|ol|li|strong|em|h[1-6]|div|span)\b[^>]*>/i;
const EMOJI = /\p{Extended_Pictographic}/u;

// ---------------------------------------------------------------------------
// Walking the tree
// ---------------------------------------------------------------------------
const SKIP_DIRS = new Set([
  'node_modules', 'Pods', 'build', '.git', 'DerivedData', '.gradle', '.expo', '.dart_tool',
  'Carthage', '.next', '.nuxt', '.svelte-kit', 'dist', 'www', 'vendor', '.build', '.symlinks',
  'ephemeral', 'coverage', '.idea', '.vscode', '.cxx', 'intermediates', 'outputs',
]);
// Folders that hold tests, fixtures, demos or tooling, never the shipped app.
// Nothing in them counts as a finding or as evidence that a capability is used.
const NON_APP_DIRS = new Set([
  'tests', 'test', '__test__', '__tests__', 'mocks', '__mocks__', 'fixtures', '__fixtures__',
  'spec', 'specs', 'e2e', 'benchmark', 'benchmarks', 'bench', 'seed', 'seeds', 'stories', '__stories__',
  'storybook', 'example', 'examples', 'androidTest', 'testFixtures', 'integration_test', 'test_driver',
]);
// Xcode and SwiftPM test targets (AppTests, AppUITests, Tests), test-only modules, and e.g. focus-ios-tests.
const NON_APP_DIR = /^[\w-]*Tests$|^[\w-]+[-_]tests$|^__e2e__$|^testing$/;
const NON_APP_FILE = /\.(test|spec|stories|story|e2e|bench)\.[cm]?[jt]sx?$|_test\.dart$|^(test|spec)\.[cm]?[jt]sx?$/;
// Other platforms' folders in a cross-platform app; never part of the iOS build.
const OTHER_PLATFORM_DIR = /(^|\/)(macos|linux|windows|android)\//;
const MAX_ENTRIES = 60000;
const MAX_DEPTH = 16;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_PBXPROJ_BYTES = 16 * 1024 * 1024;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;

const NATIVE_IOS_EXT = new Set(['.swift', '.m', '.mm', '.h', '.c', '.cc', '.cpp']);
const SOURCE_EXT = new Set([...NATIVE_IOS_EXT, '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.dart', '.vue', '.svelte']);

function walk(root) {
  const files = [];
  const dirs = [];
  let entries = 0;
  let truncated = false;
  const visit = (dir, depth) => {
    if (depth > MAX_DEPTH || truncated) return;
    let list;
    try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (++entries > MAX_ENTRIES) { truncated = true; return; }
      if (d.isSymbolicLink()) continue;
      const full = join(dir, d.name);
      const rel = relative(root, full).split(sep).join('/');
      if (d.isDirectory()) {
        if (SKIP_DIRS.has(d.name) || NON_APP_DIRS.has(d.name) || NON_APP_DIR.test(d.name) || d.name.startsWith('.')) continue;
        // Capacitor copies the built web app into the native projects.
        if (d.name === 'public' && /(^|\/)(ios|android)\//.test(rel)) continue;
        if (d.name.endsWith('.xcodeproj') || d.name.endsWith('.xcworkspace')) dirs.push(rel);
        visit(full, depth + 1);
      } else if (d.isFile()) {
        if (NON_APP_FILE.test(d.name)) continue;
        files.push(rel);
      }
    }
  };
  visit(root, 0);
  return { files, dirs, truncated };
}

function readText(root, rel) {
  try {
    const full = join(root, rel);
    const st = lstatSync(full);
    // Large apps have multi-megabyte Xcode projects; they hold the build settings every iOS rule needs.
    if (!st.isFile() || st.size > (rel.endsWith('.pbxproj') ? MAX_PBXPROJ_BYTES : MAX_FILE_BYTES)) return null;
    return readFileSync(full, 'utf8');
  } catch { return null; }
}

function readJson(root, rel) {
  const t = readText(root, rel);
  if (t == null) return null;
  try { return JSON.parse(t); } catch { return null; }
}

// ---------------------------------------------------------------------------
// A small XML property-list reader (binary plists are skipped).
// ---------------------------------------------------------------------------
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export function parsePlist(xml) {
  if (typeof xml !== 'string' || xml.startsWith('bplist')) return null;
  const src = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
  const tokens = [];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z]+)\b[^>]*?(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) tokens.push({ t: 'text', v: m[1] });
    else if (m[3]) tokens.push({ t: m[2] ? 'close' : m[4] ? 'empty' : 'open', n: m[3] });
    else tokens.push({ t: 'text', v: decodeEntities(m[5]) });
  }
  let i = 0;
  const skipWs = () => { while (i < tokens.length && tokens[i].t === 'text' && !tokens[i].v.trim()) i++; };
  const textUntilClose = (name) => {
    let out = '';
    while (i < tokens.length && !(tokens[i].t === 'close' && tokens[i].n === name)) {
      if (tokens[i].t !== 'text') throw new Error(`unexpected <${tokens[i].n}> in <${name}>`);
      out += tokens[i++].v;
    }
    if (i >= tokens.length) throw new Error(`unclosed <${name}>`);
    i++;
    return out;
  };
  const value = () => {
    skipWs();
    const tok = tokens[i++];
    if (!tok) throw new Error('unexpected end');
    if (tok.t === 'empty') {
      if (tok.n === 'true') return true;
      if (tok.n === 'false') return false;
      if (tok.n === 'dict') return {};
      if (tok.n === 'array') return [];
      if (tok.n === 'string') return '';
      throw new Error(`unexpected <${tok.n}/>`);
    }
    if (tok.t !== 'open') throw new Error('expected a value');
    switch (tok.n) {
      case 'dict': {
        const obj = {};
        for (;;) {
          skipWs();
          const k = tokens[i];
          if (!k) throw new Error('unclosed <dict>');
          if (k.t === 'close' && k.n === 'dict') { i++; return obj; }
          if (k.t !== 'open' || k.n !== 'key') throw new Error('expected <key>');
          i++;
          const key = textUntilClose('key');
          obj[key] = value();
        }
      }
      case 'array': {
        const arr = [];
        for (;;) {
          skipWs();
          const k = tokens[i];
          if (!k) throw new Error('unclosed <array>');
          if (k.t === 'close' && k.n === 'array') { i++; return arr; }
          arr.push(value());
        }
      }
      case 'true': textUntilClose('true'); return true;
      case 'false': textUntilClose('false'); return false;
      case 'integer': return parseInt(textUntilClose('integer').trim(), 10);
      case 'real': return parseFloat(textUntilClose('real').trim());
      case 'string': case 'date': case 'data': return textUntilClose(tok.n);
      case 'plist': {
        const v = value();
        skipWs();
        return v;
      }
      default: throw new Error(`unknown <${tok.n}>`);
    }
  };
  try { return value(); } catch { return null; }
}

/** Major Expo SDK from a package.json range such as "~51.0.28", or null. */
export function expoSdkMajor(range) {
  const m = typeof range === 'string' ? /(\d+)\.\d+/.exec(range) || /^\D*(\d+)\D*$/.exec(range) : null;
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// JS/TS config reading without running it
// ---------------------------------------------------------------------------
export function stripJsComments(text) {
  let out = '';
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (q) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out;
}

/** The argument text of the call whose `(` is at `open`, or null when it does not close. */
function callArgsAt(text, open) {
  let depth = 0;
  let q = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

// Flutter `camera`: a CameraController records sound (and needs NSMicrophoneUsageDescription)
// unless it is built with `enableAudio: false` (the default is true). True only when the Dart
// code constructs at least one controller and every construction passes enableAudio: false.
export function cameraAudioOff(sources) {
  let seen = 0;
  for (const s of sources) {
    if (!s.file.endsWith('.dart') || !/\bCameraController\b/.test(s.text)) continue;
    const t = stripJsComments(s.text);
    for (const m of t.matchAll(/\bCameraController\s*\(/g)) {
      const args = callArgsAt(t, m.index + m[0].length - 1);
      if (args == null || !/\benableAudio\s*:\s*false\b/.test(args)) return false;
      seen++;
    }
  }
  return seen > 0;
}

function balancedObjectAt(text, open) {
  let depth = 0;
  let q = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/** The `server.url` a Capacitor config sets, as { url, literal }, or null. */
export function capacitorServerUrl(file, text) {
  if (typeof text !== 'string') return null;
  if (file.endsWith('.json')) {
    let j;
    try { j = JSON.parse(text); } catch { return null; }
    const u = j && j.server && typeof j.server === 'object' ? j.server.url : undefined;
    return typeof u === 'string' && u.trim() ? { url: u.trim(), literal: true } : null;
  }
  const src = stripJsComments(text);
  const re = /["']?\bserver["']?\s*:\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const body = balancedObjectAt(src, m.index + m[0].length - 1);
    if (body == null) continue;
    // Only keys at the top level of the server object.
    let flat = '';
    let depth = 0;
    for (const c of body) { if (c === '{' || c === '[' || c === '(') depth++; else if (c === '}' || c === ']' || c === ')') depth--; else if (depth === 0) flat += c; }
    const u = /(?:^|[,\s{])["']?url["']?\s*:\s*([^,\n}]+)/.exec(flat);
    if (!u) continue;
    const raw = u[1].trim();
    const lit = /^(["'`])(.*)\1$/.exec(raw);
    if (lit) return lit[2] ? { url: lit[2], literal: true } : null;
    if (raw === 'undefined' || raw === 'null' || raw === '') continue;
    return { url: raw, literal: false };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Evidence tables
// ---------------------------------------------------------------------------
// Usage-description key -> what in the dependency names or the source shows
// the capability is used. Unknown keys are never reported.
const USAGE_EVIDENCE = {
  NSCameraUsageDescription: {
    what: 'the camera',
    deps: /camera|barcode|scanner|\bqr|image[-_]?picker|vision|mlkit|document[-_]?scan|video/i,
    src: /\bAVCaptureDevice\b|\bAVCaptureSession\b|\bUIImagePickerController\b|\bVNDocumentCameraViewController\b|\bDataScannerViewController\b|getUserMedia|\bImagePicker\b|\bCameraController\b/,
  },
  NSMicrophoneUsageDescription: {
    what: 'the microphone',
    deps: /audio|microphone|voice|record|speech|webrtc|agora|twilio|video|camera|livekit|zoom/i,
    src: /\bAVAudioRecorder\b|\bAVAudioEngine\b|\bAVCaptureDevice\b|\bSFSpeechRecognizer\b|getUserMedia|\bAudioRecorder\b/,
  },
  NSPhotoLibraryUsageDescription: {
    what: 'the photo library',
    deps: /photo|image[-_]?picker|media|gallery|camera|file[-_]?picker|document[-_]?picker/i,
    src: /\bPHPhotoLibrary\b|\bPHAsset\b|\bPHPicker\w*|\bUIImagePickerController\b|\bImagePicker\b/,
  },
  NSPhotoLibraryAddUsageDescription: {
    what: 'saving to the photo library',
    deps: /photo|image[-_]?picker|media|gallery|camera|file[-_]?system|share|save/i,
    src: /UIImageWriteToSavedPhotosAlbum|UISaveVideoAtPathToSavedPhotosAlbum|\bPHPhotoLibrary\b|\bPHAssetCreationRequest\b|\bImageGallerySaver\b/,
  },
  NSLocationWhenInUseUsageDescription: { what: 'location', deps: /geolocation|location|maps?\b|mapbox|geofenc|places/i, src: /\bCLLocationManager\b|\bCoreLocation\b|\bMKMapView\b|navigator\.geolocation|\bGeolocator\b/ },
  NSLocationAlwaysAndWhenInUseUsageDescription: { what: 'location', deps: /geolocation|location|maps?\b|mapbox|geofenc|places/i, src: /\bCLLocationManager\b|\bCoreLocation\b|navigator\.geolocation|\bGeolocator\b/ },
  NSLocationAlwaysUsageDescription: { what: 'location', deps: /geolocation|location|maps?\b|mapbox|geofenc|places/i, src: /\bCLLocationManager\b|\bCoreLocation\b|navigator\.geolocation|\bGeolocator\b/ },
  NSContactsUsageDescription: { what: 'contacts', deps: /contact/i, src: /\bCNContactStore\b|\bCNContactPickerViewController\b|\bContactsUI\b/ },
  NSCalendarsUsageDescription: { what: 'the calendar', deps: /calendar/i, src: /\bEKEventStore\b/ },
  NSCalendarsFullAccessUsageDescription: { what: 'the calendar', deps: /calendar/i, src: /\bEKEventStore\b/ },
  NSCalendarsWriteOnlyAccessUsageDescription: { what: 'the calendar', deps: /calendar/i, src: /\bEKEventStore\b/ },
  NSRemindersUsageDescription: { what: 'reminders', deps: /reminder|calendar/i, src: /\bEKEventStore\b/ },
  NSRemindersFullAccessUsageDescription: { what: 'reminders', deps: /reminder|calendar/i, src: /\bEKEventStore\b/ },
  NSFaceIDUsageDescription: { what: 'Face ID', deps: /biometric|face[-_]?id|local[-_]?auth|fingerprint|keychain|secure[-_]?stor/i, src: /\bLAContext\b|\bLocalAuthentication\b/ },
  NSBluetoothAlwaysUsageDescription: { what: 'Bluetooth', deps: /bluetooth|\bble\b|[-_]ble\b|blue_?plus/i, src: /\bCBCentralManager\b|\bCBPeripheralManager\b|\bCoreBluetooth\b/ },
  NSBluetoothPeripheralUsageDescription: { what: 'Bluetooth', deps: /bluetooth|\bble\b|[-_]ble\b|blue_?plus/i, src: /\bCBCentralManager\b|\bCBPeripheralManager\b|\bCoreBluetooth\b/ },
  NSMotionUsageDescription: { what: 'motion data', deps: /motion|pedometer|sensors|health/i, src: /\bCMMotionManager\b|\bCMPedometer\b|\bCMMotionActivityManager\b|\bCoreMotion\b/ },
  NSSpeechRecognitionUsageDescription: { what: 'speech recognition', deps: /speech|voice/i, src: /\bSFSpeechRecognizer\b|\bimport\s+Speech\b|\bSpeechTranscriber\b|\bSpeechAnalyzer\b/ },
  NSHealthShareUsageDescription: { what: 'HealthKit', deps: /health/i, src: /\bHKHealthStore\b|\bHealthKit\b/ },
  NSHealthUpdateUsageDescription: { what: 'HealthKit', deps: /health/i, src: /\bHKHealthStore\b|\bHealthKit\b/ },
  NSUserTrackingUsageDescription: {
    what: 'App Tracking Transparency',
    deps: /tracking[-_]?transparency|app[-_]?tracking|admob|google[-_]?mobile[-_]?ads|facebook|fbsdk|appsflyer|adjust|branch|applovin|ironsource|unity[-_]?ads/i,
    src: /\bATTrackingManager\b|requestTrackingAuthorization|requestTrackingPermissions/,
  },
  NFCReaderUsageDescription: { what: 'NFC', deps: /nfc/i, src: /\bNFC\w*ReaderSession\b|\bCoreNFC\b/ },
};

// Required-reason API categories, detected in the project's own native code
// (Swift / Objective-C / C). Third-party pods ship their own manifests.
const RRA_EVIDENCE = {
  NSPrivacyAccessedAPICategoryUserDefaults: /\bUserDefaults\b|\bNSUserDefaults\b|@AppStorage\b/,
  NSPrivacyAccessedAPICategoryFileTimestamp: /\bNSFileCreationDate\b|\bNSFileModificationDate\b|\bcreationDateKey\b|\bcontentModificationDateKey\b|\bfileModificationDate\b|\bgetattrlist\s*\(|\b[fl]?stat\s*\(/,
  NSPrivacyAccessedAPICategorySystemBootTime: /\bsystemUptime\b|\bmach_absolute_time\s*\(/,
  NSPrivacyAccessedAPICategoryDiskSpace: /\bvolumeAvailableCapacity\w*Key\b|\bvolumeTotalCapacityKey\b|\bNSFileSystemFreeSize\b|\bNSFileSystemSize\b|\bsystemFreeSize\b|\bstatv?fs\s*\(/,
  NSPrivacyAccessedAPICategoryActiveKeyboards: /\bactiveInputModes\b/,
};
const shortCategory = (c) => c.replace('NSPrivacyAccessedAPICategory', '');

// Purpose strings a dependency needs. Only keys its own docs say are required
// (Expo: the key its config plugin writes; Capacitor/Flutter: the plugin README).
// Apple's key reference: "This key is required if your app uses APIs that
// access ..." Without it App Store Connect reports ITMS-90683 (Missing Purpose
// String) and the app fails or crashes when it asks for access.
const keyDoc = (k) => `https://developer.apple.com/documentation/bundleresources/information-property-list/${k.toLowerCase()}`;
const PURPOSE_DEPS = [
  // Expo modules (keys from each module's config plugin, read 2026-12-02).
  { dep: 'expo-camera', keys: ['NSCameraUsageDescription'], kind: 'expo' },
  { dep: 'expo-image-picker', keys: ['NSPhotoLibraryUsageDescription', 'NSCameraUsageDescription'], kind: 'expo' },
  { dep: 'expo-location', keys: ['NSLocationWhenInUseUsageDescription'], kind: 'expo' },
  { dep: 'expo-av', keys: ['NSMicrophoneUsageDescription'], kind: 'expo' },
  { dep: 'expo-audio', keys: ['NSMicrophoneUsageDescription'], kind: 'expo' },
  { dep: 'expo-contacts', keys: ['NSContactsUsageDescription'], kind: 'expo' },
  { dep: 'expo-media-library', keys: ['NSPhotoLibraryUsageDescription'], kind: 'expo' },
  { dep: 'expo-calendar', keys: ['NSCalendarsUsageDescription'], kind: 'expo' },
  { dep: 'expo-tracking-transparency', keys: ['NSUserTrackingUsageDescription'], kind: 'expo' },
  { dep: 'react-native-vision-camera', keys: ['NSCameraUsageDescription'], kind: 'expo' },
  // Capacitor plugin docs (capacitorjs.com/docs/apis/camera, /geolocation).
  { dep: '@capacitor/camera', keys: ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription'], kind: 'capacitor' },
  { dep: '@capacitor/geolocation', keys: ['NSLocationWhenInUseUsageDescription', 'NSLocationAlwaysAndWhenInUseUsageDescription'], kind: 'capacitor' },
  // Flutter plugin READMEs on pub.dev (microphone only when recording, so not required here).
  { dep: 'image_picker', keys: ['NSPhotoLibraryUsageDescription', 'NSCameraUsageDescription'], kind: 'flutter' },
  { dep: 'camera', keys: ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription'], kind: 'flutter' },
  { dep: 'geolocator', keys: ['NSLocationWhenInUseUsageDescription'], kind: 'flutter' },
  // Biometrics: each library's README (read 2026-12-02) says Face ID needs
  // NSFaceIDUsageDescription ("or Face ID will not work properly", "otherwise
  // your app may crash"). react-native-keychain and expo-secure-store only need
  // it when biometrics are switched on, so they count as evidence, not need.
  { dep: 'expo-local-authentication', keys: ['NSFaceIDUsageDescription'], kind: 'expo' },
  { dep: 'react-native-biometrics', keys: ['NSFaceIDUsageDescription'], kind: 'expo' },
  { dep: 'react-native-touch-id', keys: ['NSFaceIDUsageDescription'], kind: 'expo' },
  { dep: 'capacitor-native-biometric', keys: ['NSFaceIDUsageDescription'], kind: 'capacitor' },
  { dep: '@capgo/capacitor-native-biometric', keys: ['NSFaceIDUsageDescription'], kind: 'capacitor' },
  { dep: '@aparajita/capacitor-biometric-auth', keys: ['NSFaceIDUsageDescription'], kind: 'capacitor' },
  { dep: 'local_auth', keys: ['NSFaceIDUsageDescription'], kind: 'flutter' },
  // App Tracking Transparency wrappers: the README of each says to add the key.
  { dep: 'react-native-tracking-transparency', keys: ['NSUserTrackingUsageDescription'], kind: 'expo' },
  { dep: 'app_tracking_transparency', keys: ['NSUserTrackingUsageDescription'], kind: 'flutter' },
];

// Expo config plugins: the option that sets each key, the default text the
// plugin writes when neither the option nor ios.infoPlist sets it, and whether
// prebuild applies the plugin without it being listed in app.json `plugins`
// (@expo/prebuild-config legacyExpoPlugins / versioned plugins, applied when
// the package is installed). `false` as an option value removes the key.
const EXPO_PLUGINS = {
  'expo-camera': { auto: true, opts: { NSCameraUsageDescription: 'cameraPermission', NSMicrophoneUsageDescription: 'microphonePermission' }, defaults: { NSCameraUsageDescription: 'Allow $(PRODUCT_NAME) to access your camera', NSMicrophoneUsageDescription: 'Allow $(PRODUCT_NAME) to access your microphone' } },
  'expo-image-picker': { auto: true, opts: { NSPhotoLibraryUsageDescription: 'photosPermission', NSCameraUsageDescription: 'cameraPermission', NSMicrophoneUsageDescription: 'microphonePermission' }, defaults: { NSPhotoLibraryUsageDescription: 'Allow $(PRODUCT_NAME) to access your photos', NSCameraUsageDescription: 'Allow $(PRODUCT_NAME) to access your camera', NSMicrophoneUsageDescription: 'Allow $(PRODUCT_NAME) to access your microphone' } },
  'expo-location': { auto: true, opts: { NSLocationWhenInUseUsageDescription: 'locationWhenInUsePermission' }, defaults: { NSLocationWhenInUseUsageDescription: 'Allow $(PRODUCT_NAME) to access your location' } },
  'expo-av': { auto: true, opts: { NSMicrophoneUsageDescription: 'microphonePermission' }, defaults: { NSMicrophoneUsageDescription: 'Allow $(PRODUCT_NAME) to access your microphone' } },
  'expo-audio': { auto: false, opts: { NSMicrophoneUsageDescription: 'microphonePermission' }, defaults: { NSMicrophoneUsageDescription: 'Allow $(PRODUCT_NAME) to access your microphone' } },
  'expo-contacts': { auto: true, opts: { NSContactsUsageDescription: 'contactsPermission' }, defaults: { NSContactsUsageDescription: 'Allow $(PRODUCT_NAME) to access your contacts' } },
  'expo-media-library': { auto: true, opts: { NSPhotoLibraryUsageDescription: 'photosPermission' }, defaults: { NSPhotoLibraryUsageDescription: 'Allow $(PRODUCT_NAME) to access your photos' } },
  'expo-calendar': { auto: true, opts: { NSCalendarsUsageDescription: 'calendarPermission' }, defaults: { NSCalendarsUsageDescription: 'Allow $(PRODUCT_NAME) to access your calendars' } },
  'expo-tracking-transparency': { auto: false, opts: { NSUserTrackingUsageDescription: 'userTrackingPermission' }, defaults: { NSUserTrackingUsageDescription: 'Allow this app to collect app-related data that can be used for tracking you or your device.' } },
  // In @expo/prebuild-config's automatically applied plugin list.
  'expo-local-authentication': { auto: true, opts: { NSFaceIDUsageDescription: 'faceIDPermission' }, defaults: { NSFaceIDUsageDescription: 'Allow $(PRODUCT_NAME) to use Face ID' } },
  'react-native-vision-camera': { auto: false, opts: { NSCameraUsageDescription: 'cameraPermissionText' }, defaults: { NSCameraUsageDescription: 'Allow $(PRODUCT_NAME) to access your camera' } },
};
const EXPO_PERMISSIONS_DOC = 'https://docs.expo.dev/guides/permissions/';

// The app's own Swift / Objective-C asking for access.
const NATIVE_PURPOSE_EVIDENCE = {
  NSCameraUsageDescription: /AVCaptureDevice\s*\.\s*(?:requestAccess|authorizationStatus)\s*\(\s*for:\s*\.video\b|requestAccessForMediaType:\s*AVMediaTypeVideo\b/,
  NSMicrophoneUsageDescription: /\brequestRecordPermission\b|AVCaptureDevice\s*\.\s*requestAccess\s*\(\s*for:\s*\.audio\b|requestAccessForMediaType:\s*AVMediaTypeAudio\b/,
  NSLocationWhenInUseUsageDescription: /\brequestWhenInUseAuthorization\b/,
  NSLocationAlwaysAndWhenInUseUsageDescription: /\brequestAlwaysAuthorization\b/,
  NSContactsUsageDescription: /\bCNContactStore\b/,
  NSPhotoLibraryUsageDescription: /PHPhotoLibrary\s*\.\s*requestAuthorization\b|\[PHPhotoLibrary\s+requestAuthorization/,
  NSUserTrackingUsageDescription: /ATTrackingManager\s*\.\s*requestTrackingAuthorization\b|\[ATTrackingManager\s+requestTrackingAuthorization/,
  NSBluetoothAlwaysUsageDescription: /\bCBCentralManager\s*\(|\[\[CBCentralManager\s+alloc\]|\bCBPeripheralManager\s*\(/,
  NSFaceIDUsageDescription: /\.evaluatePolicy\s*\(\s*\.deviceOwnerAuthentication|evaluatePolicy:\s*LAPolicyDeviceOwnerAuthentication/,
};

// Libraries that use a required-reason API, from the PrivacyInfo.xcprivacy
// each one ships (read from the published package, 2026-12-02).
const RRA_DEPS = {
  '@react-native-async-storage/async-storage': ['NSPrivacyAccessedAPICategoryFileTimestamp'],
  'expo-file-system': ['NSPrivacyAccessedAPICategoryFileTimestamp', 'NSPrivacyAccessedAPICategoryDiskSpace'],
  'expo-media-library': ['NSPrivacyAccessedAPICategoryFileTimestamp'],
};
const EXPO_PRIVACY_DOC = 'https://docs.expo.dev/guides/apple-privacy/';

// Google Play restricted permissions that need a Play Console declaration
// (Play Console Help pages, read 2026-12-02).
const PLAY_RESTRICTED = [
  {
    match: (n) => ['READ_SMS', 'RECEIVE_SMS', 'SEND_SMS', 'WRITE_SMS', 'RECEIVE_MMS', 'RECEIVE_WAP_PUSH', 'READ_CALL_LOG', 'WRITE_CALL_LOG', 'PROCESS_OUTGOING_CALLS'].includes(n),
    form: 'the Permissions Declaration Form (SMS / Call Log)', policy: 'SMS and Call Log permissions', topic: 'play-sms-call-log',
    why: 'Google Play allows SMS and Call Log permissions only for an app\'s core function, mostly as the default SMS, phone or assistant handler: "you must declare any Call Log or SMS permissions directly through Google Play Console. Apps that fail to meet policy requirements or lack a Permissions Declaration Form may be removed from Google Play."',
    ref: 'https://support.google.com/googleplay/android-developer/answer/9047303',
  },
  {
    match: (n) => n === 'MANAGE_EXTERNAL_STORAGE',
    form: 'the Permissions Declaration Form (All files access)', policy: 'All files access', topic: 'play-all-files',
    why: 'Google Play allows All files access only when the app "cannot effectively make use of" scoped storage, and you "will be required to declare this ... using the Permissions Declaration Form in Play Console".',
    ref: 'https://support.google.com/googleplay/android-developer/answer/10467955',
  },
  {
    match: (n) => n === 'QUERY_ALL_PACKAGES',
    form: 'the Permissions Declaration Form (package visibility)', policy: 'QUERY_ALL_PACKAGES', topic: 'play-restricted',
    why: 'Google Play allows broad package visibility only for approved uses, and you "will be required to declare this ... using the Permissions Declaration Form in Play Console".',
    ref: 'https://support.google.com/googleplay/android-developer/answer/10158779',
  },
  {
    match: (n) => n === 'REQUEST_INSTALL_PACKAGES',
    form: 'the Permissions Declaration Form (REQUEST_INSTALL_PACKAGES)', policy: 'REQUEST_INSTALL_PACKAGES', topic: 'play-restricted',
    why: 'Google Play allows installing other packages only for approved core uses, and you "will be required to declare this ... using the Permissions Declaration Form in Play Console".',
    ref: 'https://support.google.com/googleplay/android-developer/answer/12085295',
  },
  {
    match: (n) => n === 'ACCESS_BACKGROUND_LOCATION',
    form: 'the location permissions declaration (with a video demonstration)', policy: 'background location', topic: 'play-background-location',
    why: 'Google Play reviews background location separately: it needs a Permissions Declaration Form, a video demonstration, a prominent in-app disclosure and a privacy policy, and is approved only for a core feature that clearly benefits the user.',
    ref: 'https://support.google.com/googleplay/android-developer/answer/9799150',
  },
  {
    match: (n) => n === 'USE_EXACT_ALARM',
    form: 'the exact alarm declaration', policy: 'Exact Alarm permission', topic: 'play-restricted',
    why: 'Google Play: "USE_EXACT_ALARM is a restricted permission and apps must only declare this permission if their core functionality supports the need for an exact alarm" (alarm, timer, calendar apps). Others should use SCHEDULE_EXACT_ALARM, which the user grants.',
    ref: 'https://support.google.com/googleplay/android-developer/answer/13161072',
  },
  {
    match: (n) => n === 'USE_FULL_SCREEN_INTENT',
    form: 'the full-screen intent declaration', policy: 'full-screen intent', topic: 'play-restricted',
    why: 'Google Play: "If you use the USE_FULL_SCREEN_INTENT permission, you are required to complete the Play Console declaration"; only calling and alarm apps get it by default on Android 14+.',
    ref: 'https://support.google.com/googleplay/android-developer/answer/13392821',
  },
  {
    match: (n) => /^FOREGROUND_SERVICE_[A-Z_]+$/.test(n),
    form: 'the foreground service declaration (App content page)', policy: 'foreground service types', topic: 'play-restricted',
    why: 'Google Play: when the app targets Android 14 or later "you\'ll need to declare any foreground service types that you use" in Play Console, with a description and a video for each.',
    ref: 'https://support.google.com/googleplay/android-developer/answer/13392821',
  },
  {
    match: (n) => /^health\.[A-Z_]+$/.test(n),
    form: 'the Health apps declaration (Health Connect data types)', policy: 'Health Connect permissions', topic: 'play-restricted',
    why: 'Google Play: an app that requests Health Connect permissions must complete the Health apps declaration in Play Console, say which data types it reads or writes and why, and request only the ones its core features use. Without it the release is rejected.',
    ref: 'https://support.google.com/googleplay/android-developer/answer/14738291',
  },
  {
    match: (n) => n === 'READ_MEDIA_IMAGES' || n === 'READ_MEDIA_VIDEO',
    form: 'the Photo and video permissions declaration', policy: 'Photo and Video Permissions', topic: 'play-photo-video',
    why: 'Google Play: apps targeting Android 13+ "may only request the READ_MEDIA_IMAGES and READ_MEDIA_VIDEO permissions if system pickers (like the Android Photo Picker) are not sufficient", and must "submit a Play Console declaration".',
    ref: 'https://support.google.com/googleplay/android-developer/answer/14115180',
  },
];

const IPAD_ORIENTATIONS = ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];

// Package names checked on npm / pub.dev, 2026-12-02. Only libraries whose
// sole job is the named thing; generic OAuth or multi-provider auth libraries
// (expo-auth-session, react-native-app-auth, Firebase Auth) are not listed.
const SIWA_DEPS = ['expo-apple-authentication', '@invertase/react-native-apple-authentication', 'react-native-apple-authentication', '@capacitor-community/apple-sign-in', 'sign_in_with_apple', 'the_apple_sign_in'];
const SOCIAL_LOGIN_DEPS = ['@react-native-google-signin/google-signin', 'google_sign_in', 'flutter_facebook_auth', '@codetrix-studio/capacitor-google-auth'];
// Google Sign-In used only to authorise Google API calls (Drive backup, Calendar sync) is not
// a login to the app. The signal, read from the code as text: it asks for a Google API scope
// beyond identity (openid, email, profile, userinfo.*), and nothing hands the Google identity
// to an account system (an ID token or server auth code, a Firebase/Supabase credential, or a
// prebuilt Google sign-in UI). Signing a user in to the app's own account needs that hand-off.
const GOOGLE_SIGNIN_DEPS = ['google_sign_in', '@react-native-google-signin/google-signin'];
const GOOGLE_API_SCOPE = /['"`]https:\/\/www\.googleapis\.com\/auth\/(?!userinfo\.|plus\.me\b|plus\.login\b)[\w.\/-]+['"`]|\b(Drive|Calendar|Sheets|Gmail|YouTube|PeopleService|Tasks|Docs)Api\.\w*[Ss]cope\b/;
const GOOGLE_IDENTITY_HANDOFF = /\bidToken\b|\bserverAuthCode\b|\bGoogleAuthProvider\b|\bsignInWithCredential\b|\bsignInWithIdToken\b|\bwebClientId\b|\bserverClientId\b|\bGoogleSigninButton\b|\bGoogleProvider\b/;
const GOOGLE_LOGIN_UI_DEPS = ['firebase_ui_oauth_google', 'flutterfire_ui', 'firebase_ui_auth'];
export function googleApiAccessOnly(sources, deps) {
  if (GOOGLE_LOGIN_UI_DEPS.some((d) => deps.has(d))) return false;
  let scope = false;
  for (const s of sources) {
    const t = stripJsComments(s.text);
    if (GOOGLE_IDENTITY_HANDOFF.test(t)) return false;
    if (GOOGLE_API_SCOPE.test(t)) scope = true;
  }
  return scope;
}
const TRACKING_SDKS = ['react-native-google-mobile-ads', 'google_mobile_ads', 'react-native-fbsdk-next', 'facebook_app_events', 'react-native-appsflyer', 'appsflyer_sdk', 'react-native-adjust'];
const PAYMENT_SDKS = ['@stripe/stripe-react-native', 'flutter_stripe', '@capacitor-community/stripe', 'react-native-razorpay', 'razorpay_flutter', 'react-native-paypal', 'react-native-braintree'];
// Account creation and deletion in app code (Firebase, Supabase, Amplify, Clerk, native).
const SIGNUP_EVIDENCE = /\bcreateUserWithEmailAndPassword\b|\bauth\.signUp\s*\(|\bsignUp\.create\s*\(|\bsignUp\s*\(\s*\{|\bcreateUser\(\s*email\s*:|\bAuth\.auth\(\)\.createUser\b|\bregisterWithEmail\w*\s*\(/;
const DELETE_EVIDENCE = /\bdeleteUser\s*\(|\bcurrentUser\s*[!?]?\s*\.delete\s*\(|\buser\s*[!?]?\s*\.delete\s*\(|\bdelete[_-]?(my[_-]?)?account|\bdelete\s+(my\s+|your\s+)?account\b|\bremove[_-]?account\b|\bclose[_-]?account\b|\baccount[_-]?deletion\b/i;
// Development-only addresses that must not ship.
const DEV_HOST = /\bhttps?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2|192\.168\.\d{1,3}\.\d{1,3}|[a-z0-9-]+\.ngrok(?:-free)?\.(?:io|app|dev))(?::\d+)?/i;
const DEV_GUARD = /#Preview\b|\bPreviewProvider\b|__DEV__|kDebugMode|kReleaseMode|\bprocess\.env\.NODE_ENV\b|import\.meta\.env\.(DEV|MODE)|\bisDev\w*\b|\bisDebug\w*\b|BuildConfig\.DEBUG|#if\s+DEBUG|\bdevelopment\b/;
// Inside a SwiftUI #Preview or PreviewProvider block (Xcode canvas only, never on a device).
const inSwiftPreview = (lines, i) => {
  for (let j = i; j >= Math.max(0, i - 40); j--) {
    if (/^\s*#Preview\b|\bPreviewProvider\b/.test(lines[j])) return true;
    if (j < i && /^\}/.test(lines[j])) return false;
  }
  return false;
};
const DEV_HOST_SKIP_FILE = /(^|\/)(scripts|server|backend|supabase|functions|tools|\.storybook)\/|(^|\/)[^/]*\.config\.[cm]?[jt]s$|(^|\/)setupProxy\.[jt]s$|(^|\/)[Gg](ulp|runt)file\.[cm]?[jt]s$/;
// In-app purchase restore and subscription terms.
const RESTORE_EVIDENCE = /\brestore\w*\s*\(|\bAppStore\.sync\s*\(|\bgetAvailablePurchases\s*\(|\brestoreCompletedTransactions\b|restore purchases?/i;
const SUBSCRIPTION_DEPS = ['react-native-purchases', 'purchases_flutter', '@revenuecat/purchases-capacitor'];
const SUBSCRIPTION_EVIDENCE = /\brequestSubscription\s*\(|\bgetSubscriptions\s*\(|\bfetchSubscriptions\s*\(|\bsubscriptionPeriod\b|\bProduct\.SubscriptionInfo\b|\bsubscriptionGroupID\b/;
const TERMS_EVIDENCE = /terms\s+(of\s+)?(use|service)|\bEULA\b|stdeula|terms[_-]?of[_-]?(use|service)|termsOf(Use|Service)|\/terms\b/i;
// Apple's reason codes per required-reason category (Describing use of required reason API).
const RRA_REASONS_VERIFIED = '2026-12-08';
const RRA_REASONS = {
  NSPrivacyAccessedAPICategoryFileTimestamp: ['DDA9.1', 'C617.1', '3B52.1', '0A2A.1'],
  NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1', '8FFB.1', '3D61.1'],
  NSPrivacyAccessedAPICategoryDiskSpace: ['85F4.1', 'E174.1', '7D9E.1', 'B728.1'],
  NSPrivacyAccessedAPICategoryActiveKeyboards: ['3EC4.1', '54BD.1'],
  NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1', '1C8F.1', 'C56D.1', 'AC6B.1'],
};
const IAP_DEPS = ['react-native-iap', 'expo-iap', 'react-native-purchases', 'purchases_flutter', 'in_app_purchase', '@revenuecat/purchases-capacitor', 'cordova-plugin-purchase', 'expo-in-app-purchases'];

/** XML comments replaced by spaces, so offsets and line numbers still match. */
const blankXmlComments = (t) => t.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
const xmlAttr = (tag, name) => { const m = new RegExp(`(?:^|\\s)${name.replace(':', '\\:')}\\s*=\\s*"([^"]*)"`).exec(tag); return m ? m[1] : undefined; };
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------
const SEVERITY_ORDER = { blocker: 0, warning: 1, info: 2 };

// ---------------------------------------------------------------------------
// Git: which files are committed (read from .git/index, never by running git)
// ---------------------------------------------------------------------------
/** Paths in a git index file (versions 2-4, SHA-1), or null if unreadable. */
export function parseGitIndex(buf) {
  try {
    if (!buf || buf.length < 12 || buf.toString('latin1', 0, 4) !== 'DIRC') return null;
    const ver = buf.readUInt32BE(4);
    const n = buf.readUInt32BE(8);
    if (ver < 2 || ver > 4) return null;
    const paths = [];
    let off = 12;
    let prev = '';
    for (let i = 0; i < n; i++) {
      const start = off;
      off += 40 + 20; // stat data, object id
      const flags = buf.readUInt16BE(off);
      off += 2;
      if (ver >= 3 && (flags & 0x4000)) off += 2;
      if (ver === 4) {
        let c = buf[off++];
        let strip = c & 127;
        while (c & 128) { c = buf[off++]; strip = ((strip + 1) << 7) | (c & 127); }
        const nul = buf.indexOf(0, off);
        if (nul < 0) return null;
        const path = prev.slice(0, prev.length - strip) + buf.toString('utf8', off, nul);
        off = nul + 1;
        paths.push(path);
        prev = path;
      } else {
        const nul = buf.indexOf(0, off);
        if (nul < 0) return null;
        paths.push(buf.toString('utf8', off, nul));
        off = start + (((off - start) + (nul - off) + 8) & ~7);
      }
      if (off > buf.length) return null;
    }
    return paths;
  } catch { return null; }
}

/** { top, tracked } for the git work tree that holds `dir`, or null. */
function gitTracked(dir) {
  let d;
  try { d = realpathSync(dir); } catch { return null; }
  for (let hops = 0; hops < 64; hops++) {
    const dot = join(d, '.git');
    let gitDir = null;
    try {
      const st = statSync(dot);
      if (st.isDirectory()) gitDir = dot;
      else if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
        if (m) gitDir = resolve(d, m[1].trim());
      }
    } catch { /* not here */ }
    if (gitDir) {
      let buf = null;
      try { buf = readFileSync(join(gitDir, 'index')); } catch { return null; }
      const paths = parseGitIndex(buf);
      return paths ? { top: d, tracked: new Set(paths) } : null;
    }
    const up = resolve(d, '..');
    if (up === d) return null;
    d = up;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Finding the mobile apps under a folder (a monorepo root holds several)
// ---------------------------------------------------------------------------
const MOBILE_JS_DEPS = ['expo', 'react-native', '@capacitor/core', 'cordova-android', 'cordova-ios'];
const EXPO_CONFIG_TEXT = /\bExpoConfig\b|['"]expo\/config['"]|['"]@expo\/config(-types)?['"]/;
// `npx cap sync` copies capacitor.config.json into the native projects; those copies are
// not a project of their own. A capacitor.config.* anywhere else is, even in a folder
// named ios/ or android/.
const isCapacitorConfigCopy = (f) => /(^|\/)(ios\/App\/App|android\/app\/src\/main\/assets)\/capacitor\.config\.json$/.test(f);
const depsOf = (pkg, dev = true) => ({ ...(pkg && pkg.dependencies), ...(pkg && pkg.optionalDependencies), ...(dev && pkg && pkg.devDependencies) });

/** Folders (relative, '' = the root itself) that hold a mobile app project. */
export function discoverApps(root, files, dirs, { keepNested = false } = {}) {
  const fileSet = new Set(files);
  const candidates = new Set();
  const parent = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const at = (d, name) => (d ? `${d}/${name}` : name);
  for (const f of files) {
    const name = basename(f);
    const d = parent(f);
    if (/^capacitor\.config\.(json|ts|js)$/.test(name) && !isCapacitorConfigCopy(f)) candidates.add(d);
    else if (/^app\.config\.(js|ts|mjs|cjs)$/.test(name)) {
      // Expo configured only by app.config.* (no app.json): the app's own package.json
      // must depend on expo, or the file must name Expo's config type. Angular also
      // has an app.config.ts, so the file name alone is not evidence.
      if ('expo' in depsOf(readJson(root, at(d, 'package.json'))) || EXPO_CONFIG_TEXT.test(stripJsComments(readText(root, f) || ''))) candidates.add(d);
    } else if (name === 'app.json') {
      const j = readJson(root, f);
      if (j && typeof j.expo === 'object' && j.expo) candidates.add(d);
    } else if (name === 'pubspec.yaml') {
      const t = readText(root, f) || '';
      if (/^\s*flutter\s*:/m.test(t) && (fileSet.has(at(d, 'lib/main.dart')) || dirs.some((x) => x.startsWith(at(d, 'ios/')) || x.startsWith(at(d, 'android/'))) || files.some((x) => x.startsWith(at(d, 'android/'))))) candidates.add(d);
    } else if (name === 'config.xml' && /<widget\b/.test(readText(root, f) || '')) candidates.add(d);
    else if (name === 'package.json') {
      const deps = depsOf(readJson(root, f));
      if (MOBILE_JS_DEPS.some((k) => k in deps) && (dirs.some((x) => x.startsWith(at(d, 'ios/')) && x.endsWith('.xcodeproj')) || files.some((x) => x.startsWith(at(d, 'android/')) && /\.gradle(\.kts)?$/.test(x)))) candidates.add(d);
    } else if (/^build\.gradle(\.kts)?$/.test(name) && /(^|\/)app$/.test(d) && files.some((x) => parent(x) === parent(d) && /^settings\.gradle(\.kts)?$/.test(basename(x)))) {
      candidates.add(parent(d) === '' ? '' : parent(d)); // native Android: <proj>/settings.gradle + <proj>/app/build.gradle
    }
  }
  for (const x of dirs) {
    if (!x.endsWith('.xcodeproj')) continue;
    // Native iOS; a macOS-only project is not a mobile app.
    const pbx = readText(root, `${x}/project.pbxproj`) || '';
    if (/SDKROOT = macosx;/.test(pbx) && !/SDKROOT = (iphoneos|"?iphoneos)/.test(pbx)) continue;
    candidates.add(parent(x));
  }
  return keepNested ? [...candidates].sort() : outermost([...candidates]);
}

// An app's own ios/ and android/ folders are part of it, not separate apps.
function outermost(candidates) {
  const sorted = [...candidates].sort((a, b) => a.length - b.length);
  const apps = [];
  for (const c of sorted) if (!apps.some((a) => a === '' || c === a || c.startsWith(`${a}/`))) apps.push(c);
  return apps.sort();
}

// Sample and demo apps: a folder named sample(s)/demo(s)/example(s), or a name such as
// SampleBrowser, DemoApp, demo-app, CameraExample, plugin-demo. (example/ and examples/ are never
// walked at all.)
const SAMPLE_CAMEL = /^(Example|Sample|Demo)s?(?=[A-Z0-9_-])|[a-z0-9](Example|Sample|Demo)s?(App)?$/;
const isSampleSegment = (s) => /^(examples?|samples?|demos?)([-_]|$)/i.test(s) || SAMPLE_CAMEL.test(s) || /[-_](example|sample|demo)s?([-_]app)?$/i.test(s);
export const isSampleApp = (rel) => !!rel && rel.split('/').some(isSampleSegment);

/**
 * Which discovered apps to check. Sample and demo apps are skipped when a real app is
 * found next to them (they are not what ships); when they are all there is, the repository
 * is a sample collection and they are checked.
 */
export function selectApps(root, files, dirs) {
  const all = discoverApps(root, files, dirs, { keepNested: true });
  const real = all.filter((a) => !isSampleApp(a));
  if (!real.length) return { apps: outermost(all), skipped: [] };
  const apps = outermost(real);
  const skipped = outermost(all.filter(isSampleApp));
  return { apps, skipped };
}

/** The files of one app, relative to it, without nested workspaces that are not part of it. */
function appView(tree, app, root, skipped = []) {
  const pre = app ? `${app}/` : '';
  // A skipped sample app inside this app's folder is not part of it.
  const samples = skipped.filter((s) => !app || s.startsWith(pre)).map((s) => `${app ? s.slice(pre.length) : s}/`);
  const files = app ? tree.files.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length)) : tree.files.slice();
  const dirs = app ? tree.dirs.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length)) : tree.dirs.slice();
  // A nested package (its own package.json, outside ios/ and android/) is a
  // separate workspace, such as a server, unless it carries native code for the app.
  const fileSet = new Set(files);
  const foreign = [];
  for (const f of files) {
    if (basename(f) !== 'package.json' || !f.includes('/')) continue;
    const d = f.slice(0, f.lastIndexOf('/'));
    if (/(^|\/)(ios|android)(\/|$)/.test(d)) continue;
    if (fileSet.has(`${d}/expo-module.config.json`) || files.some((x) => x.startsWith(`${d}/ios/`) || x.startsWith(`${d}/android/`))) continue;
    foreign.push(`${d}/`);
  }
  const keep = (f) => !foreign.some((d) => f.startsWith(d)) && !samples.some((d) => f.startsWith(d));
  return { files: files.filter(keep), dirs: dirs.filter(keep), excluded: foreign.map((d) => d.slice(0, -1)) };
}

export function runPrecheck(dir, { now = new Date(), medium = 'cli' } = {}) {
  const root = resolve(dir || '.');
  const st = (() => { try { return statSync(root); } catch { return null; } })();
  if (!st || !st.isDirectory()) throw new Error(`Not a directory: ${root}`);

  const tree = walk(root);
  const git = gitTracked(root);
  let realRoot = root;
  try { realRoot = realpathSync(root); } catch { /* keep */ }
  // Local workspace packages by name, so an app's `workspace:` dependencies count as evidence.
  const workspaces = new Map();
  for (const f of tree.files) {
    if (basename(f) !== 'package.json') continue;
    const j = readJson(root, f);
    if (j && typeof j.name === 'string') workspaces.set(j.name, j);
  }
  const { apps, skipped } = selectApps(root, tree.files, tree.dirs);
  const multi = apps.length > 1 || (apps.length === 1 && apps[0] !== '');
  const notes = [];
  const results = [];
  for (const app of apps.length ? apps : ['']) {
    const view = appView(tree, app, root, skipped);
    const appRoot = app ? join(root, app) : root;
    const isTracked = git
      ? (rel) => git.tracked.has(relative(git.top, join(realRoot, app, rel)).split(sep).join('/'))
      : null;
    const r = checkApp(appRoot, view, { now, isTracked, workspaces });
    const prefix = app ? `${app}/` : '';
    for (const f of r.findings) {
      f.app = app || '.';
      if (prefix && !f.file.startsWith('(')) f.file = prefix + f.file;
    }
    results.push({ path: app || '.', ...r });
  }
  if (multi && apps.length > 1) notes.push(`Found ${apps.length} mobile apps; each was checked on its own.`);
  if (skipped.length) notes.push(`Skipped ${skipped.length === 1 ? 'a sample or demo app' : `${skipped.length} sample or demo apps`} (${skipped.join(', ')}): not the app that ships. Point the check at ${skipped.length === 1 ? 'that folder' : 'one of them'} to check it.`);
  if (tree.truncated) notes.push(`Stopped after ${MAX_ENTRIES} files; point the check at the app folder for a complete result.`);
  const findings = results.flatMap((r) => r.findings);
  for (const r of results) for (const n of r.notes) notes.push(multi ? `${r.path}: ${n}` : n);
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  for (const f of findings) {
    const u = learnMoreUrl(f.topic || f.id, f.id, medium);
    if (u) f.learn_more = u;
    delete f.topic;
  }
  const count = (list, s) => list.filter((f) => f.severity === s).length;
  const union = (k) => [...new Set(results.flatMap((r) => r[k]))];
  return {
    tool: 'mavenhandle-app-store-precheck',
    version: VERSION,
    root,
    projectTypes: union('projectTypes'),
    platforms: ['ios', 'android'].filter((p) => union('platforms').includes(p)),
    webWrapper: results.some((r) => r.webWrapper),
    summary: { blockers: count(findings, 'blocker'), warnings: count(findings, 'warning'), info: count(findings, 'info'), filesScanned: tree.files.length },
    apps: results.map((r) => ({
      path: r.path, projectTypes: r.projectTypes, platforms: r.platforms,
      summary: { blockers: count(r.findings, 'blocker'), warnings: count(r.findings, 'warning'), info: count(r.findings, 'info') },
    })),
    findings,
    notes,
    more: moreInfo(medium),
  };
}

function checkApp(root, view, { now, isTracked, workspaces }) {
  const { files, dirs } = view;
  const fileSet = new Set(files);
  const has = (rel) => fileSet.has(rel);
  const byName = (name) => files.filter((f) => basename(f) === name);
  const findings = [];
  const notes = [];
  const add = (f) => findings.push(f);

  // --- dependencies (names only) -------------------------------------------
  // depNames: everything the project lists, for "is this capability used" evidence.
  // runtimeDeps: what ships in the app (no devDependencies), for rules that
  // fire because a library is present.
  const depNames = new Set();
  const runtimeDeps = new Set();
  const rootPkg = readJson(root, 'package.json') || {};
  const rootDeps = depsOf(rootPkg);
  for (const n of Object.keys(depsOf(rootPkg, false))) runtimeDeps.add(n);
  for (const f of byName('package.json')) {
    const j = readJson(root, f);
    if (!j) continue;
    for (const n of Object.keys(depsOf(j))) depNames.add(n);
    if (f !== 'package.json' && !/(^|\/)(ios|android)\//.test(f)) for (const n of Object.keys(depsOf(j, false))) runtimeDeps.add(n);
  }
  // Local workspace packages the app depends on (one level of `workspace:` links).
  for (const n of Object.keys(rootDeps)) {
    const w = workspaces && workspaces.get(n);
    if (w && w !== rootPkg) for (const d of Object.keys(depsOf(w))) depNames.add(d);
  }
  for (const f of byName('pubspec.yaml')) {
    const t = readText(root, f) || '';
    let section = '';
    for (const line of t.split(/\r?\n/)) {
      const top = /^([a-z_]+)\s*:/.exec(line);
      if (top) { section = top[1]; continue; }
      const m = /^\s{2}([a-z0-9_]+)\s*:/.exec(line);
      if (!m) continue;
      depNames.add(m[1]);
      if (section === 'dependencies') runtimeDeps.add(m[1]);
    }
  }
  const both = (n) => { depNames.add(n); runtimeDeps.add(n); };
  for (const f of byName('Podfile')) for (const m of (readText(root, f) || '').matchAll(/^\s*pod\s+['"]([^'"]+)/gm)) both(m[1]);
  for (const f of files.filter((x) => x.endsWith('.pbxproj'))) for (const m of (readText(root, f) || '').matchAll(/repositoryURL\s*=\s*"?([^";]+)/g)) both(m[1]);
  for (const f of byName('Package.swift')) for (const m of (readText(root, f) || '').matchAll(/\.package\([^)]*url:\s*"([^"]+)"/g)) both(m[1]);
  const cordovaXml = has('config.xml') ? readText(root, 'config.xml') : null;
  if (cordovaXml) for (const m of cordovaXml.matchAll(/<plugin\s+name="([^"]+)"/g)) both(m[1]);

  // --- Expo config (static app.json only; app.config.js is never run) ------
  const appJson = readJson(root, 'app.json');
  const expo = appJson && typeof appJson.expo === 'object' ? appJson.expo : null;
  const expoPlugins = [];
  if (expo && Array.isArray(expo.plugins)) {
    for (const p of expo.plugins) {
      const name = typeof p === 'string' ? p : Array.isArray(p) && typeof p[0] === 'string' ? p[0] : null;
      if (name) { depNames.add(name); expoPlugins.push({ name, options: Array.isArray(p) ? p[1] : undefined }); }
    }
  }
  if (has('app.config.js') || has('app.config.ts')) notes.push(appJson ? 'app.config.js/ts was not evaluated (this tool never runs project code); only app.json was read.' : 'app.config.js/ts was not evaluated (this tool never runs project code); there is no app.json, so only the keys it names were read.');
  // Its text is still read: a key or option it names counts as set (the value is not interpreted).
  const dynText = ['app.config.js', 'app.config.ts', 'app.config.mjs', 'app.config.cjs'].filter(has).map((f) => stripJsComments(readText(root, f) || '')).join('\n');
  // Where an Expo finding points: app.json, or the app.config.* file when there is no app.json.
  const expoFile = appJson ? 'app.json' : (['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'].find(has) || 'app.json');
  const dynMentions = (word) => !!word && new RegExp(`\\b${word}\\b`).test(dynText);
  const depText = [...depNames].join(' ');

  // --- project type ---------------------------------------------------------
  const capConfigs = ['capacitor.config.json', 'capacitor.config.ts', 'capacitor.config.js'].filter(has);
  const isCapacitor = capConfigs.length > 0 || '@capacitor/core' in rootDeps;
  const isCordova = !!(cordovaXml && /<widget\b/.test(cordovaXml)) || 'cordova-ios' in rootDeps || 'cordova-android' in rootDeps;
  const isExpo = !!expo || 'expo' in rootDeps || EXPO_CONFIG_TEXT.test(dynText);
  const isReactNative = !isExpo && 'react-native' in rootDeps;
  const pubspec = has('pubspec.yaml') ? readText(root, 'pubspec.yaml') || '' : '';
  const isFlutter = /^\s*flutter\s*:/m.test(pubspec);
  const xcodeprojs = dirs.filter((d) => d.endsWith('.xcodeproj'));
  const hasNativeIos = xcodeprojs.length > 0;
  const gradleFiles = files.filter((f) => /(^|\/)[^/]*\.gradle(\.kts)?$/.test(f));
  const types = [];
  if (isCapacitor) types.push('Capacitor');
  if (isCordova) types.push('Cordova');
  if (isExpo) types.push('Expo');
  if (isReactNative) types.push('React Native');
  if (isFlutter) types.push('Flutter');
  if (!types.length && xcodeprojs.length) types.push('Native iOS (Xcode)');
  if (!types.length && gradleFiles.length) types.push('Native Android (Gradle)');
  // Info.plist files, plus the ones a target names with INFOPLIST_FILE (often App-Info.plist).
  // Not those inside .xcodeproj (test baselines) or another platform's folder (macos/).
  const namedPlists = new Set();
  for (const pbx of files.filter((x) => x.endsWith('.pbxproj'))) {
    const projDir = pbx.split('/').slice(0, -2).join('/');
    for (const m of (readText(root, pbx) || '').matchAll(/(?<![A-Z_])INFOPLIST_FILE\s*=\s*"?([^";\n]+?)"?\s*;/g)) {
      const rel = m[1].trim().replace(/^\$[({]SRCROOT[)}]\//, '');
      if (rel.includes('$')) continue;
      // A local or debug-only variant (AppDev-Info.plist, Local-Info.plist) never reaches review.
      if (/(Local|Debug|Dev|Development)-Info\.plist$/i.test(rel)) continue;
      namedPlists.add(projDir ? `${projDir}/${rel}` : rel);
    }
  }
  const plistFiles = files.filter((f) => (basename(f) === 'Info.plist' || namedPlists.has(f))
    && !/(^|\/)[^/]*Tests?\//.test(f) && !/\.(xcodeproj|xcworkspace)\//.test(f) && !/(^|\/)macos\//.test(f));
  const ios = xcodeprojs.length > 0 || plistFiles.length > 0 || isExpo || '@capacitor/ios' in rootDeps || 'cordova-ios' in rootDeps;
  const android = gradleFiles.length > 0 || isExpo || '@capacitor/android' in rootDeps || 'cordova-android' in rootDeps;
  const webWrapper = isCapacitor || isCordova;

  // --- Info.plist keys (files, pbxproj build settings, Expo infoPlist) -------
  const plists = [];
  for (const f of plistFiles) {
    const v = parsePlist(readText(root, f) || '');
    if (v && typeof v === 'object' && !Array.isArray(v)) plists.push({ file: f, dict: v });
  }
  for (const f of files.filter((x) => x.endsWith('.pbxproj'))) {
    const t = readText(root, f) || '';
    const dict = {};
    for (const m of t.matchAll(/INFOPLIST_KEY_(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))\s*;/g)) dict[m[1]] = m[2] ?? m[3];
    if (Object.keys(dict).length) plists.push({ file: f, dict, buildSettings: true });
  }
  if (expo && expo.ios && typeof expo.ios.infoPlist === 'object' && expo.ios.infoPlist) plists.push({ file: 'app.json', dict: expo.ios.infoPlist, expo: true });

  // --- source evidence, read once ------------------------------------------
  const sourceFiles = files.filter((f) => SOURCE_EXT.has(extname(f)) && !f.endsWith('.min.js'));
  const sources = [];
  let budget = MAX_SOURCE_BYTES;
  for (const f of sourceFiles) {
    if (budget <= 0) { notes.push('Source reading stopped at the size cap; usage checks may be incomplete.'); break; }
    const t = readText(root, f);
    if (t == null) continue;
    budget -= t.length;
    sources.push({ file: f, text: t, native: NATIVE_IOS_EXT.has(extname(f)) && !OTHER_PLATFORM_DIR.test(f) });
  }
  const sourceMatches = (re, nativeOnly = false) => sources.find((s) => (!nativeOnly || s.native) && re.test(s.text));

  // --- rule: remote content loader -----------------------------------------
  const capFiles = [...capConfigs, ...files.filter((f) => /(^|\/)(ios|android)\/.*capacitor\.config\.json$/.test(f))];
  let remoteLoader = false;
  for (const f of capFiles) {
    const r = capacitorServerUrl(f, readText(root, f));
    if (!r) continue;
    remoteLoader = remoteLoader || r.literal;
    add({
      id: 'remote-content-loader',
      severity: r.literal ? 'blocker' : 'warning',
      file: f,
      what: r.literal
        ? `server.url is set to ${r.url.slice(0, 120)}, so the app opens that website instead of the web files bundled inside it.`
        : `server.url is set from an expression (${r.url.slice(0, 80)}). If it has a value in release builds, the app opens a website instead of its bundled files.`,
      why: 'Apple rejects apps that load a hosted website as their content: it is a repackaged website (guideline 4.2) and, found by binary analysis, a feature App Review cannot see in the bundle (2.5.19, Oct 2026 rejections also cited 5.6).',
      fix: 'Remove server.url (keep it only in a local live-reload config that is never committed), build the web app into webDir, then run `npx cap sync`.',
      guideline: 'Apple 2.5.19, 4.2',
    });
  }
  if (cordovaXml) {
    const m = /<content\s+src="(https?:\/\/[^"]+)"/i.exec(cordovaXml);
    if (m) {
      remoteLoader = true;
      add({
        id: 'remote-content-loader', severity: 'blocker', file: 'config.xml',
        what: `<content src> points at ${m[1].slice(0, 120)}, so the app opens a website instead of its bundled www files.`,
        why: 'Apple rejects apps that load a hosted website as their content: a repackaged website (guideline 4.2), and a feature not present in the reviewed bundle (2.5.19).',
        fix: 'Set <content src="index.html" /> and ship the built web app in www/.',
        guideline: 'Apple 2.5.19, 4.2',
      });
    }
  }

  // --- rule: App Transport Security open to every host ----------------------
  for (const p of plists) {
    const ats = p.dict.NSAppTransportSecurity;
    if (!ats || typeof ats !== 'object' || ats.NSAllowsArbitraryLoads !== true) continue;
    const overriding = ['NSAllowsArbitraryLoadsForMedia', 'NSAllowsArbitraryLoadsInWebContent', 'NSAllowsLocalNetworking'].filter((k) => k in ats);
    const where = p.expo ? 'expo.ios.infoPlist.NSAppTransportSecurity' : 'NSAppTransportSecurity';
    if (overriding.length) {
      add({
        id: 'ats-arbitrary-loads', severity: 'info', file: p.file,
        what: `${where}.NSAllowsArbitraryLoads is true, but ${overriding.join(', ')} is also present, so iOS 10+ ignores it.`,
        why: 'It has no effect at run time, but it still reads as "accept any connection" to anyone inspecting the binary.',
        fix: 'Remove NSAllowsArbitraryLoads.',
        guideline: 'Apple ATS docs',
        ref: ATS_DOC,
      });
      continue;
    }
    add({
      id: 'ats-arbitrary-loads', severity: remoteLoader ? 'blocker' : 'warning', file: p.file,
      what: `${where}.NSAllowsArbitraryLoads is true: App Transport Security accepts plain-HTTP connections to any host.`,
      why: remoteLoader
        ? 'Together with the remote content loader above this is the webview-wrapper pattern Apple rejected by binary analysis in 2026 (2.5.19, with 5.6). Apple also requires a written justification at review for this key.'
        : "Apple's documentation says you must supply a justification during App Store review if you set this key to YES.",
      fix: 'Remove the key. If one API host still needs HTTP, add only that host under NSExceptionDomains.',
      guideline: remoteLoader ? 'Apple 2.5.19; ATS docs' : 'Apple ATS docs',
      ref: ATS_DOC,
    });
  }
  // The same key set in app.config.* (never executed, so read as text). Only when Expo
  // generates the iOS project: a committed native project is what iOS reads, and a plist
  // that already carries the key was reported above.
  const atsKey = (k) => new RegExp(`\\b${k}['"]?\\s*:\\s*true\\b`);
  const dynFile = ['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'].find(has);
  const plistHasAts = plists.some((p) => p.dict.NSAppTransportSecurity && p.dict.NSAppTransportSecurity.NSAllowsArbitraryLoads === true);
  if (dynFile && isExpo && !hasNativeIos && !plistHasAts && atsKey('NSAllowsArbitraryLoads').test(dynText)) {
    const overriding = ['NSAllowsArbitraryLoadsForMedia', 'NSAllowsArbitraryLoadsInWebContent', 'NSAllowsLocalNetworking'].filter((k) => atsKey(k).test(dynText));
    const heuristic = '(Heuristic: read from the text of the config file; this tool never runs project code.)';
    if (overriding.length) {
      add({
        id: 'ats-arbitrary-loads', severity: 'info', file: dynFile,
        what: `NSAllowsArbitraryLoads: true is set in ${dynFile}, but ${overriding.join(', ')} is also set, so iOS 10+ ignores it. ${heuristic}`,
        why: 'It has no effect at run time, but it still reads as "accept any connection" to anyone inspecting the binary.',
        fix: 'Remove NSAllowsArbitraryLoads.',
        guideline: 'Apple ATS docs',
        ref: ATS_DOC,
      });
    } else {
      add({
        id: 'ats-arbitrary-loads', severity: remoteLoader ? 'blocker' : 'warning', file: dynFile,
        what: `NSAllowsArbitraryLoads: true is set in ${dynFile}: App Transport Security accepts plain-HTTP connections to any host. ${heuristic}`,
        why: remoteLoader
          ? 'Together with the remote content loader above this is the webview-wrapper pattern Apple rejected by binary analysis in 2026 (2.5.19, with 5.6). Apple also requires a written justification at review for this key.'
          : "Apple's documentation says you must supply a justification during App Store review if you set this key to YES.",
        fix: 'Remove the key from ios.infoPlist.NSAppTransportSecurity. If one API host still needs HTTP, add only that host under NSExceptionDomains.',
        guideline: remoteLoader ? 'Apple 2.5.19; ATS docs' : 'Apple ATS docs',
        ref: ATS_DOC,
      });
    }
  }

  // --- rule: usage descriptions with no matching capability -----------------
  const seenKeys = new Set();
  for (const p of plists) {
    for (const key of Object.keys(p.dict)) {
      const ev = USAGE_EVIDENCE[key];
      if (!ev || seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (ev.deps.test(depText) || sourceMatches(ev.src)) continue;
      add({
        id: 'unused-usage-description', severity: 'warning', file: p.file,
        what: `${key} is declared, but no dependency or source file references ${ev.what}. (Heuristic: matched by library and API names.)`,
        why: 'Permission strings for capabilities the app does not use are a common wrapper-template leftover. Apple asks apps to request only data relevant to their core function (5.1.1(iii)) and flags capability declarations that do not match the app (2.5.19 binary-analysis rejections).',
        fix: `Remove ${key} if the app never uses ${ev.what}; if it does, make sure the string says exactly why.`,
        guideline: 'Apple 5.1.1(iii), 2.5.19',
      });
    }
  }

  // --- rule: purpose strings a dependency or the app's own code needs ------
  // Declared = a non-empty string in any Info.plist, pbxproj INFOPLIST_KEY_,
  // expo.ios.infoPlist, or an Expo config plugin's option for that key.
  const declaredKeys = new Set();
  for (const p of plists) for (const [k, v] of Object.entries(p.dict)) if (typeof v === 'string' && v.trim()) declaredKeys.add(k);
  const pluginOpt = (dep, key) => {
    const meta = EXPO_PLUGINS[dep];
    const entry = expoPlugins.find((x) => x.name === dep);
    if (!meta || !entry || !entry.options || typeof entry.options !== 'object') return undefined;
    return entry.options[meta.opts[key]];
  };
  for (const [dep, meta] of Object.entries(EXPO_PLUGINS)) {
    for (const key of Object.keys(meta.opts)) {
      const v = pluginOpt(dep, key);
      if (typeof v === 'string' && v.trim()) declaredKeys.add(key);
    }
  }
  // Which file iOS really reads: a committed native project wins over app.json.
  const managedExpo = isExpo && !hasNativeIos;
  const nativePlistSource = plists.some((p) => !p.expo);
  const dynamicExpoConfig = has('app.config.js') || has('app.config.ts');
  const needed = new Map(); // key -> [{ dep } | { file }]
  const need = (key, why) => { if (!needed.has(key)) needed.set(key, []); needed.get(key).push(why); };
  for (const r of PURPOSE_DEPS) {
    if (!depNames.has(r.dep)) continue;
    if (r.kind === 'capacitor' && !isCapacitor) continue;
    if (r.kind === 'flutter' && !isFlutter) continue;
    if (r.kind === 'expo' && !(isExpo || isReactNative)) continue;
    for (const key of r.keys) {
      if (r.dep === 'camera' && key === 'NSMicrophoneUsageDescription' && cameraAudioOff(sources)) continue;
      need(key, { dep: r.dep, kind: r.kind });
    }
  }
  if (hasNativeIos) {
    for (const [key, re] of Object.entries(NATIVE_PURPOSE_EVIDENCE)) {
      const hit = sourceMatches(re, true);
      if (hit) need(key, { file: hit.file });
    }
  }
  const defaultsByDep = new Map(); // dep -> [{ key, text }]
  for (const [key, sources] of needed) {
    if (declaredKeys.has(key)) continue;
    const deps = sources.filter((x) => x.dep);
    if (managedExpo && (dynMentions(key) || deps.some((x) => EXPO_PLUGINS[x.dep] && dynMentions(EXPO_PLUGINS[x.dep].opts[key])))) continue;
    if (managedExpo) {
      // Expo writes Info.plist at prebuild; a config plugin may fill the gap.
      if (deps.some((x) => pluginOpt(x.dep, key) === false)) continue; // removed on purpose
      const filler = deps.find((x) => EXPO_PLUGINS[x.dep] && (EXPO_PLUGINS[x.dep].auto || expoPlugins.some((e) => e.name === x.dep)));
      if (filler) {
        if (!defaultsByDep.has(filler.dep)) defaultsByDep.set(filler.dep, []);
        defaultsByDep.get(filler.dep).push({ key, text: EXPO_PLUGINS[filler.dep].defaults[key] });
        continue;
      }
    } else if (!nativePlistSource) {
      continue; // no iOS project to read yet (for example before `npx cap add ios`)
    }
    const by = sources.map((x) => x.dep || x.file);
    const unsure = managedExpo && dynamicExpoConfig;
    const optHint = deps.map((x) => EXPO_PLUGINS[x.dep] && EXPO_PLUGINS[x.dep].opts[key] ? `["${x.dep}", { "${EXPO_PLUGINS[x.dep].opts[key]}": "..." }]` : null).find(Boolean);
    add({
      id: 'missing-usage-description', severity: unsure ? 'warning' : 'blocker',
      file: managedExpo ? expoFile : (plists.find((p) => !p.expo && !p.buildSettings) || plists.find((p) => !p.expo) || { file: 'Info.plist' }).file,
      what: `${by.join(', ')} ${by.length === 1 ? 'needs' : 'need'} ${key}, but no ${managedExpo ? 'app.json setting (ios.infoPlist or a config plugin option)' : 'Info.plist'} declares it.${unsure ? ' (app.config.js/ts was not read and may set it.)' : ''}`,
      why: key === 'NSFaceIDUsageDescription'
        ? 'Apple: "This key is required if your app uses APIs that access Face ID", and (LocalAuthentication) "Otherwise, authorization requests may fail." The library\'s own README says the same; App Review sees a Face ID login that does not work.'
        : key === 'NSUserTrackingUsageDescription'
          ? 'Apple: "This key is required. Your app crashes if it attempts to use the AppTrackingTransparency framework without including the key."'
          : `Apple: "This key is required if your app uses APIs that access" the protected resource. App Store Connect reports ITMS-90683 (Missing Purpose String in Info.plist) for the build, and the app fails or crashes when it asks for access.`,
      fix: managedExpo
        ? `Add it in app.json: ${optHint ? `the plugin entry ${optHint} or ` : ''}expo.ios.infoPlist.${key}, with a sentence saying what the app does with it. Then rebuild.`
        : `Add <key>${key}</key> with a string that says what the app does with it to the app target's Info.plist${isCapacitor ? ' (ios/App/App/Info.plist), then `npx cap sync`' : isFlutter ? ' (ios/Runner/Info.plist)' : ''}.`,
      guideline: 'Apple ITMS-90683; Info.plist key reference',
      ref: keyDoc(key),
    });
  }
  for (const [dep, items] of defaultsByDep) {
    const meta = EXPO_PLUGINS[dep];
    const keys = items.map((i) => i.key);
    const extraMic = dep === 'expo-camera' && !declaredKeys.has('NSMicrophoneUsageDescription') && pluginOpt(dep, 'NSMicrophoneUsageDescription') !== false && !keys.includes('NSMicrophoneUsageDescription');
    const opts = keys.map((k) => `"${meta.opts[k]}": "<what the app does with it>"`).join(', ');
    add({
      id: 'default-usage-description', severity: 'warning', file: 'app.json',
      what: `${dep} is installed and app.json does not set ${keys.join(', ')}, so at prebuild its config plugin${meta.auto ? ' (applied automatically)' : ''} writes the generic default: ${items.map((i) => `"${i.text}"`).join('; ')}.`,
      why: 'The upload is accepted, but Apple asks that purpose strings "clearly and completely describe your use of the data" (5.1.1(ii)), and Expo\'s docs say the default messages "will most likely need to be tailored" for the app to be accepted.',
      fix: `In app.json plugins: ["${dep}", { ${opts} }].${extraMic ? ' expo-camera also writes a default microphone string; if the app never records video with sound, add "microphonePermission": false.' : ''}`,
      guideline: 'Apple 5.1.1(ii); Expo permissions',
      ref: EXPO_PERMISSIONS_DOC,
    });
  }

  // --- rule: privacy manifest ----------------------------------------------
  const manifests = files.filter((f) => f.endsWith('.xcprivacy'));
  const declared = new Set();
  for (const f of manifests) {
    const v = parsePlist(readText(root, f) || '');
    for (const e of (v && Array.isArray(v.NSPrivacyAccessedAPITypes) ? v.NSPrivacyAccessedAPITypes : [])) {
      if (e && typeof e.NSPrivacyAccessedAPIType === 'string') declared.add(e.NSPrivacyAccessedAPIType);
    }
  }
  const used = [];
  for (const [cat, re] of Object.entries(RRA_EVIDENCE)) {
    const hit = sourceMatches(re, true);
    if (hit) used.push({ cat, file: hit.file });
  }
  if (hasNativeIos && manifests.length === 0) {
    add({
      id: 'privacy-manifest-missing', severity: 'warning', file: xcodeprojs[0],
      what: used.length
        ? `No PrivacyInfo.xcprivacy in the project, and your code uses required-reason APIs: ${used.map((u) => `${shortCategory(u.cat)} (${u.file})`).join(', ')}.`
        : 'No PrivacyInfo.xcprivacy in the project.',
      why: used.length
        ? "Apple: since May 1, 2024, apps that don't describe their use of required reason API in their privacy manifest aren't accepted by App Store Connect."
        : "Apple's documentation says App Store Connect does not accept apps whose required-reason API use is undeclared; for an app's own code this has often arrived as an ITMS-91053 warning email instead. Most frameworks and SDKs touch at least UserDefaults.",
      fix: 'In Xcode: File > New > File > App Privacy, add it to the app target, and declare each NSPrivacyAccessedAPIType your code uses with an approved reason.',
      guideline: 'Apple privacy manifest (required reason API)',
      ref: RRA_DOC,
    });
  } else if (manifests.length) {
    for (const u of used) {
      if (declared.has(u.cat)) continue;
      add({
        id: 'privacy-manifest-undeclared-api', severity: 'warning', file: manifests[0],
        what: `${u.file} uses a ${shortCategory(u.cat)} required-reason API, but no privacy manifest declares ${u.cat}.`,
        why: "Apple: since May 1, 2024, apps that don't describe their use of required reason API in their privacy manifest aren't accepted by App Store Connect.",
        fix: `Add an NSPrivacyAccessedAPITypes entry with NSPrivacyAccessedAPIType ${u.cat} and the approved reason code that matches your use.`,
        guideline: 'Apple privacy manifest (required reason API)',
        ref: RRA_DOC,
      });
    }
  } else if (isExpo && !hasNativeIos && !(expo && expo.ios && expo.ios.privacyManifests) && !dynMentions('privacyManifests')) {
    const libs = Object.entries(RRA_DEPS).filter(([d]) => depNames.has(d));
    const cats = [...new Set(libs.flatMap(([, c]) => c))];
    const sdk = expoSdkMajor(rootDeps.expo);
    // SDK 51+ templates turn on React Native's privacy manifest aggregation
    // (Podfile :privacy_file_aggregation_enabled, unless
    // apple.privacyManifestAggregationEnabled is "false"), which copies
    // library declarations into the app's manifest at pod install.
    const aggregated = sdk != null && sdk >= 51;
    const libText = libs.map(([d, c]) => `${d} (${c.map(shortCategory).join(', ')})`).join(', ');
    add({
      id: 'privacy-manifest-expo', severity: libs.length && !aggregated ? 'warning' : 'info', file: expoFile,
      what: libs.length
        ? `expo.ios.privacyManifests is not set, and these dependencies use required-reason APIs: ${libText}.`
        : 'expo.ios.privacyManifests is not set.',
      why: libs.length
        ? (aggregated
          ? `Expo SDK ${sdk} generates the iOS project with React Native's privacy manifest aggregation on, which copies these libraries' declarations into the app's PrivacyInfo.xcprivacy at pod install. Expo's docs still warn that Apple does not correctly parse every manifest shipped by static CocoaPods dependencies.`
          : `${sdk != null ? `Expo SDK ${sdk}` : 'This Expo SDK'} does not aggregate library privacy manifests into the app's, and Expo's docs say Apple does not correctly parse every manifest shipped by static CocoaPods dependencies, so App Store Connect can report the categories as undeclared (ITMS-91053).`)
        : 'Expo writes PrivacyInfo.xcprivacy at prebuild. If your own native code or a library without its own manifest uses a required-reason API and it is not declared, App Store Connect reports it (ITMS-91053); Apple says such apps are not accepted.',
      fix: libs.length
        ? `${aggregated ? 'If App Store Connect emails a missing API declaration (ITMS-91053), add' : 'Add'} ${cats.join(', ')} with the reason codes from each library's PrivacyInfo.xcprivacy under expo.ios.privacyManifests.NSPrivacyAccessedAPITypes.`
        : 'If App Store Connect reports a missing API declaration (ITMS-91053), add the category under expo.ios.privacyManifests.NSPrivacyAccessedAPITypes.',
      guideline: 'Apple privacy manifest (required reason API)',
      ref: libs.length ? EXPO_PRIVACY_DOC : RRA_DOC,
    });
  }

  // --- rule: export compliance key -----------------------------------------
  if (ios) {
    const mainPlists = plists.filter((p) => !('NSExtension' in p.dict) && p.dict.CFBundlePackageType !== 'BNDL');
    const set = mainPlists.some((p) => 'ITSAppUsesNonExemptEncryption' in p.dict)
      || (expo && expo.ios && expo.ios.config && 'usesNonExemptEncryption' in expo.ios.config)
      || dynMentions('usesNonExemptEncryption') || dynMentions('ITSAppUsesNonExemptEncryption');
    if (!set && (mainPlists.length || isExpo)) {
      add({
        id: 'export-compliance-key-missing', severity: 'info', file: (mainPlists[0] || { file: expoFile }).file,
        what: isExpo && !mainPlists.some((p) => !p.expo) ? 'expo.ios.config.usesNonExemptEncryption is not set.' : 'ITSAppUsesNonExemptEncryption is not set.',
        why: 'Without it every upload waits in App Store Connect for the encryption export question to be answered by hand before it can be tested or submitted.',
        fix: 'Set it to false only if the app uses no encryption or only exempt encryption (HTTPS, standard OS crypto). That is a legal answer, so decide it; do not guess.',
        guideline: 'Apple ITSAppUsesNonExemptEncryption docs',
        ref: ENC_DOC,
      });
    }
  }

  // --- rule: Google Play target API level ----------------------------------
  const targets = [];
  for (const f of [...gradleFiles, ...files.filter((x) => basename(x) === 'AndroidManifest.xml')]) {
    const t = readText(root, f) || '';
    for (const m of t.matchAll(/\btargetSdk(?:Version)?\b\s*(?:=|\s)\s*(?:["']?)(\d{1,3})\b/g)) targets.push({ file: f, value: Number(m[1]) });
    for (const m of t.matchAll(/android:targetSdkVersion\s*=\s*"(\d{1,3})"/g)) targets.push({ file: f, value: Number(m[1]) });
  }
  for (const p of expoPlugins) {
    const v = p.name === 'expo-build-properties' && p.options && p.options.android ? p.options.android.targetSdkVersion : undefined;
    if (Number.isInteger(v)) targets.push({ file: 'app.json', value: v });
  }
  for (const t of targets) {
    if (t.value >= PLAY_TARGET_API.minimum) continue;
    add({
      id: 'android-target-api', severity: 'blocker', file: t.file,
      what: `targetSdk is ${t.value}; Google Play requires ${PLAY_TARGET_API.minimum} for new apps and updates.${t.value < PLAY_TARGET_API.existingAppsMinimum ? ` Below ${PLAY_TARGET_API.existingAppsMinimum}, an already-published version is also hidden from new users on newer Android versions.` : ''}`,
      why: `Play Console refuses uploads that target below API ${PLAY_TARGET_API.minimum} (phones and tablets; read ${PLAY_TARGET_API.verifiedOn}).`,
      fix: `Raise targetSdk to ${PLAY_TARGET_API.minimum} (and compileSdk with it), then test the behaviour changes for that Android version.`,
      guideline: 'Google Play target API level requirement',
      ref: PLAY_TARGET_API.source,
    });
  }

  // --- Android manifests the app ships (src/main only; debug/test never ship)
  const androidManifests = files.filter((f) => /(^|\/)src\/main\/AndroidManifest\.xml$/.test(f));
  const manifestText = new Map(androidManifests.map((f) => [f, readText(root, f) || '']));

  // --- rule: android:exported missing on a component with an intent-filter --
  const targetMax = targets.length ? Math.max(...targets.map((t) => t.value)) : null;
  for (const [f, raw] of manifestText) {
    const t = blankXmlComments(raw);
    const re = /<(activity|service|receiver)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1\s*>)/g;
    let m;
    while ((m = re.exec(t))) {
      const tag = m[2];
      const body = m[4] || '';
      if (!/<intent-filter\b/.test(body) || /\bandroid:exported\s*=/.test(tag)) continue;
      if (/\btools:node\s*=\s*"(remove|removeAll)"/.test(tag)) continue;
      const name = xmlAttr(tag, 'android:name') || `(unnamed ${m[1]})`;
      const old = targetMax != null && targetMax < 31;
      add({
        id: 'android-exported-missing', severity: old ? 'warning' : 'blocker', file: f, line: lineAt(raw, m.index),
        what: `<${m[1]} android:name="${name}"> has an <intent-filter> but no android:exported attribute.`,
        why: old
          ? `Android: apps that target Android 12 or higher must set android:exported on activities, services and receivers that use intent filters. This app targets ${targetMax}, and Google Play requires a much higher target, so raising it turns this into a build failure ("Manifest merger failed").`
          : 'Android: "If an activity, service, or broadcast receiver uses intent filters and doesn\'t have an explicitly-declared value for android:exported, your app can\'t be installed on a device that runs Android 12 or higher." The build fails with "Manifest merger failed".',
        fix: `Add android:exported="true" if other apps or the launcher must start it (the LAUNCHER activity, deep links), otherwise android:exported="false".`,
        guideline: 'Android 12 behavior changes (safer component exporting)',
        ref: 'https://developer.android.com/about/versions/12/behavior-changes-12#exported',
      });
    }
  }

  // --- rule: Play restricted permissions that need a Play Console declaration
  const declaredPerms = new Map(); // short name -> { file, line }
  const removedPerms = new Set();
  for (const [f, raw] of manifestText) {
    const t = blankXmlComments(raw);
    for (const m of t.matchAll(/<uses-permission(?:-sdk-23)?\b([^>]*?)\/?>/g)) {
      const name = (xmlAttr(m[1], 'android:name') || '').replace(/^android\.permission\./, '');
      if (!name) continue;
      if (/\btools:node\s*=\s*"remove"/.test(m[1])) removedPerms.add(name);
      else if (!declaredPerms.has(name)) declaredPerms.set(name, { file: f, line: lineAt(raw, m.index) });
    }
  }
  // app.json permissions are written into the app manifest at prebuild. A committed app
  // manifest (android/app/src/main) is what the build uses instead; a library or local
  // module's own manifest is merged in and does not replace them.
  const appManifestCommitted = androidManifests.some((f) => /(^|\/)app\/src\/main\/AndroidManifest\.xml$/.test(f));
  if (!appManifestCommitted && expo && expo.android && Array.isArray(expo.android.permissions)) {
    const blocked = new Set((Array.isArray(expo.android.blockedPermissions) ? expo.android.blockedPermissions : []).map((p) => String(p).replace(/^android\.permission\./, '')));
    for (const p of expo.android.permissions) {
      const name = String(p).replace(/^android\.permission\./, '');
      if (!blocked.has(name) && !declaredPerms.has(name)) declaredPerms.set(name, { file: 'app.json' });
    }
  }
  for (const rule of PLAY_RESTRICTED) {
    const hits = [...declaredPerms].filter(([n]) => !removedPerms.has(n) && rule.match(n));
    if (!hits.length) continue;
    const first = hits[0][1];
    add({
      id: 'play-restricted-permission', severity: 'warning', file: first.file, ...(first.line ? { line: first.line } : {}), topic: rule.topic,
      what: `${first.file === 'app.json' ? 'app.json android.permissions requests' : 'The app manifest declares'} ${hits.map(([n]) => n).join(', ')}, which Google Play restricts.`,
      why: rule.why,
      fix: `Keep it only if it is core to the app, and complete ${rule.form} in Play Console before you submit. Otherwise delete the line; if a library merges it back in, add <uses-permission android:name="android.permission.${hits[0][0]}" tools:node="remove" /> to the app manifest.`,
      guideline: `Google Play policy: ${rule.policy}`,
      ref: rule.ref,
    });
  }

  // An AccessibilityService is declared on the <service>, not as a uses-permission.
  for (const [f, raw] of manifestText) {
    const t = blankXmlComments(raw);
    const m = /<service\b[^>]*android:permission\s*=\s*"android\.permission\.BIND_ACCESSIBILITY_SERVICE"[^>]*>/.exec(t);
    if (!m || /\btools:node\s*=\s*"(remove|removeAll)"/.test(m[0])) continue;
    add({
      id: 'play-restricted-permission', severity: 'warning', file: f, line: lineAt(raw, m.index), topic: 'play-restricted',
      what: `${xmlAttr(m[0], 'android:name') || 'A service'} is an AccessibilityService (BIND_ACCESSIBILITY_SERVICE), which Google Play restricts.`,
      why: 'Google Play: apps that use the AccessibilityService API must declare it in Play Console, show a prominent disclosure and get consent before turning it on, and use it only for purposes the policy allows. Apps that are not accessibility tools need an approved use case.',
      fix: 'Keep it only if the feature needs it, then complete the AccessibilityService declaration in Play Console and add the in-app disclosure. If a library adds it and you do not use it, remove the service with tools:node="remove".',
      guideline: 'Google Play policy: Use of the AccessibilityService API',
      ref: 'https://support.google.com/googleplay/android-developer/answer/10964491',
    });
    break;
  }

  // --- rule: debuggable release build ---------------------------------------
  for (const [f, raw] of manifestText) {
    const m = /android:debuggable\s*=\s*"true"/.exec(blankXmlComments(raw));
    if (!m) continue;
    add({
      id: 'android-debuggable-release', severity: 'blocker', file: f, line: lineAt(raw, m.index),
      what: 'The main AndroidManifest.xml sets android:debuggable="true", so release builds are debuggable too.',
      why: 'Play Console refuses to upload a debuggable APK or App Bundle. Android: remove android:debuggable from the manifest and let the build type set it.',
      fix: 'Delete android:debuggable from src/main/AndroidManifest.xml. Debug builds are already debuggable through the debug build type.',
      guideline: 'Android: prepare your app for release',
      ref: 'https://developer.android.com/studio/publish/preparing',
    });
  }
  for (const f of gradleFiles) {
    const raw = readText(root, f) || '';
    const t = stripJsComments(raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')));
    for (const m of t.matchAll(/(?:\brelease\b|getByName\(\s*["']release["']\s*\))\s*\{/g)) {
      const open = m.index + m[0].length - 1;
      let depth = 0, end = open;
      for (; end < t.length; end++) { if (t[end] === '{') depth++; else if (t[end] === '}' && --depth === 0) break; }
      const body = t.slice(open, end);
      const d = /\b(?:isDebuggable\s*=\s*true|debuggable\s*(?:=\s*)?true)\b/.exec(body);
      if (!d) continue;
      add({
        id: 'android-debuggable-release', severity: 'blocker', file: f, line: lineAt(t, open + d.index),
        what: 'The release build type is set to debuggable.',
        why: 'Play Console refuses to upload a debuggable APK or App Bundle.',
        fix: 'Remove debuggable true (isDebuggable = true) from the release build type.',
        guideline: 'Android: prepare your app for release',
        ref: 'https://developer.android.com/studio/publish/preparing',
      });
      break;
    }
  }

  // --- rule: iPad orientations (multitasking) ------------------------------
  if (ios) {
    const seen = new Set();
    for (const pbx of files.filter((x) => x.endsWith('.pbxproj'))) {
      const projDir = pbx.split('/').slice(0, -2).join('/');
      const text = readText(root, pbx) || '';
      for (const b of text.matchAll(/buildSettings\s*=\s*\{([\s\S]*?)\n\s*\};/g)) {
        const set = {};
        for (const m of b[1].matchAll(/^\s*"?([A-Za-z0-9_]+)(?:\[[^\]]*\])?"?\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*);/gm)) if (!(m[1] in set)) set[m[1]] = m[2].replace(/^"|"$/g, '').trim();
        if (!/(^|[^0-9])2([^0-9]|$)/.test(set.TARGETED_DEVICE_FAMILY || '')) continue;
        if (set.TEST_HOST || set.BUNDLE_LOADER || /macosx|watch|appletv|xr/.test(set.SDKROOT || '')) continue;
        const infoRel = set.INFOPLIST_FILE ? set.INFOPLIST_FILE.replace(/^\$[({]SRCROOT[)}]\//, '') : null;
        const infoPath = infoRel ? (projDir ? `${projDir}/${infoRel}` : infoRel) : null;
        const p = infoPath ? plists.find((x) => x.file === infoPath) : null;
        if (infoPath && !p) continue; // cannot read it: say nothing
        if (!p && set.GENERATE_INFOPLIST_FILE !== 'YES') continue;
        const dict = p ? p.dict : {};
        if ('NSExtension' in dict || seen.has(infoPath || pbx)) continue;
        seen.add(infoPath || pbx);
        const gen = set.GENERATE_INFOPLIST_FILE === 'YES';
        const split = (v) => (typeof v === 'string' ? v.split(/\s+/).filter(Boolean) : undefined);
        const list = dict['UISupportedInterfaceOrientations~ipad']
          ?? (gen ? split(set.INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad) : undefined)
          ?? dict.UISupportedInterfaceOrientations
          ?? (gen ? split(set.INFOPLIST_KEY_UISupportedInterfaceOrientations) : undefined);
        if (!Array.isArray(list)) continue;
        const missing = IPAD_ORIENTATIONS.filter((o) => !list.includes(o));
        if (!missing.length) continue;
        const fullScreen = dict.UIRequiresFullScreen === true || (gen && set.INFOPLIST_KEY_UIRequiresFullScreen === 'YES');
        add({
          id: 'ipad-orientations', severity: fullScreen ? 'info' : 'warning', file: infoPath || pbx,
          what: `The app runs on iPad (TARGETED_DEVICE_FAMILY ${set.TARGETED_DEVICE_FAMILY}) but its iPad orientations leave out ${missing.map((o) => o.replace('UIInterfaceOrientation', '')).join(', ')}${fullScreen ? ', relying on UIRequiresFullScreen' : ' and UIRequiresFullScreen is not set'}.`,
          why: fullScreen
            ? 'Apple deprecated UIRequiresFullScreen in iPadOS 26, and from the iOS 27 SDK it no longer opts the app out of resizing (TN3192), so the restricted orientations stop being honoured.'
            : 'Apple TN3192: a resizable iPad app "Supports all interface orientations". An iPad app with fewer than four orientations and no full-screen opt-out has been refused at upload as ITMS-90474 ("iPad Multitasking support requires these orientations").',
          fix: 'List all four orientations under UISupportedInterfaceOrientations~ipad and lock individual screens in code if needed, or remove iPad (2) from TARGETED_DEVICE_FAMILY if the app is iPhone-only.',
          guideline: 'Apple TN3192 (UIRequiresFullScreen deprecation)',
          ref: 'https://developer.apple.com/documentation/technotes/tn3192-migrating-your-app-from-the-deprecated-uirequiresfullscreen-key',
        });
      }
    }
  }

  // --- rule: third-party login without an equivalent option (4.8) ----------
  const jsSources = sources.filter((x) => !x.native);
  const appleSignIn = SIWA_DEPS.some((d) => runtimeDeps.has(d))
    || files.some((f) => f.endsWith('.entitlements') && /com\.apple\.developer\.applesignin/.test(readText(root, f) || ''))
    || !!(expo && expo.ios && (expo.ios.usesAppleSignIn === true || (expo.ios.entitlements && 'com.apple.developer.applesignin' in expo.ios.entitlements)))
    || !!sourceMatches(/\bASAuthorizationAppleIDProvider\b|\bSignInWithAppleButton\b|\bsignInWithApple\b|\bAppleAuthProvider\b|OAuthProvider\(\s*['"]apple\.com['"]/);
  if (ios && !appleSignIn) {
    const social = SOCIAL_LOGIN_DEPS.filter((d) => runtimeDeps.has(d) && !(GOOGLE_SIGNIN_DEPS.includes(d) && googleApiAccessOnly(jsSources, runtimeDeps)));
    if (runtimeDeps.has('react-native-fbsdk-next')) {
      const hit = jsSources.find((x) => /\bLoginManager\b|\bLoginButton\b/.test(x.text) && /react-native-fbsdk-next/.test(x.text));
      if (hit) social.push(`react-native-fbsdk-next (Facebook Login in ${hit.file})`);
    }
    if (runtimeDeps.has('expo-auth-session')) {
      const hit = jsSources.find((x) => /expo-auth-session\/providers\/(google|facebook)/.test(x.text));
      if (hit) social.push(`expo-auth-session Google/Facebook provider (${hit.file})`);
    }
    if (social.length) {
      add({
        id: 'third-party-login-without-alternative', severity: 'warning', file: has('pubspec.yaml') && !has('package.json') ? 'pubspec.yaml' : 'package.json', topic: 'sign-in-with-apple',
        what: `The app includes ${social.join(', ')} for sign-in, and nothing in the project adds Sign in with Apple or another equivalent login option.`,
        why: 'Apple 4.8: apps that use a third-party or social login "to set up or authenticate the user\'s primary account" must also offer an equivalent login service that limits data collection to name and email, lets users keep their email private, and does not track for ads without consent. Not required when: the app exclusively uses your company\'s own account system; it requires an existing education or enterprise account; it uses a government or industry-backed citizen ID; it is a client for that specific third-party service; or it is an alternative app marketplace.',
        fix: 'If the social login creates or signs in the user\'s primary account and no exception applies, add Sign in with Apple (it meets all three requirements) next to it, for example with expo-apple-authentication, @invertase/react-native-apple-authentication or sign_in_with_apple, plus the Sign in with Apple capability.',
        guideline: 'Apple 4.8',
        ref: `${GUIDELINES_URL}#login-services`,
      });
    }
  }

  // --- rule: ads / attribution SDK without an ATT string --------------------
  if (ios && !declaredKeys.has('NSUserTrackingUsageDescription') && !needed.has('NSUserTrackingUsageDescription')) {
    const ads = TRACKING_SDKS.filter((d) => runtimeDeps.has(d));
    if (ads.length) {
      add({
        id: 'tracking-sdk-without-att', severity: 'info', file: has('pubspec.yaml') && !has('package.json') ? 'pubspec.yaml' : 'package.json', topic: 'app-tracking-transparency',
        what: `${ads.join(', ')} ${ads.length === 1 ? 'is' : 'are'} installed, and the app has no NSUserTrackingUsageDescription, so it can never ask for tracking permission.`,
        why: 'Apple 5.1.2(i): "You must receive explicit permission from users via the App Tracking Transparency APIs to track their activity." These SDKs work without it (no IDFA; Google: "If you decide to include App Tracking Transparency"), so this is only a problem if the app or the SDK tracks users across other companies\' apps and websites.',
        fix: 'If you use the IDFA or share data for cross-app ads, add NSUserTrackingUsageDescription and request permission with ATT before tracking. If you do not track, leave it out and answer the App Privacy questions to match.',
        guideline: 'Apple 5.1.2(i)',
        ref: 'https://developer.apple.com/documentation/apptrackingtransparency',
      });
    }
  }

  // --- rule: card / wallet payment SDK and no in-app purchase (3.1.1) -------
  if (ios) {
    const pay = PAYMENT_SDKS.filter((d) => runtimeDeps.has(d));
    const iap = IAP_DEPS.some((d) => runtimeDeps.has(d)) || !!sourceMatches(/\bimport\s+StoreKit\b|@import\s+StoreKit\b|\bSKPaymentQueue\b|\bProduct\.products\s*\(/, true);
    if (pay.length && !iap) {
      add({
        id: 'external-payments-without-iap', severity: 'warning', file: has('pubspec.yaml') && !has('package.json') ? 'pubspec.yaml' : 'package.json', topic: 'external-payments',
        what: `The app takes payments with ${pay.join(', ')} and has no in-app purchase library or StoreKit code.`,
        why: 'Apple 3.1.1: unlocking features or content in the app (subscriptions, premium content, in-game currency, a full version) "must use in-app purchase". 3.1.3(e): physical goods and services used outside the app must NOT use it. Stripe\'s SDK README says the same for digital products. On the United States storefront only, apps may also link out to other ways to pay (3.1.1(a)).',
        fix: 'If the payments are for physical goods or real-world services (deliveries, bookings, rides), this is fine: say so in the review notes. If anything digital is sold in the app, sell it through in-app purchase (StoreKit, react-native-iap, expo-iap, RevenueCat or in_app_purchase).',
        guideline: 'Apple 3.1.1, 3.1.3(e)',
        ref: `${GUIDELINES_URL}#in-app-purchase`,
      });
    }
  }

  // --- rule: account creation without account deletion (5.1.1(v)) ---------
  const signUp = sources.find((s) => SIGNUP_EVIDENCE.test(s.text));
  if (signUp && (ios || android) && !sources.some((s) => DELETE_EVIDENCE.test(s.text))) {
    add({
      id: 'account-deletion-missing', severity: 'warning', file: signUp.file, topic: 'account-deletion',
      what: `${signUp.file} creates user accounts, and nothing in the app's code looks like a way for users to delete their account.`,
      why: 'Apple 5.1.1(v): an app that supports account creation must also let users start deleting their account from inside the app; deactivating or signing out is not enough. Google Play requires the same in the app, plus a web page where users can request deletion, entered in the Data safety form.',
      fix: 'Add a "Delete account" option (usually in settings) that deletes the account and its data, or starts that process. For Google Play, also publish a deletion request page and add its URL in Play Console. If deletion already exists under another name, ignore this.',
      guideline: 'Apple 5.1.1(v); Google Play account deletion requirements',
      ref: 'https://developer.apple.com/support/offering-account-deletion-in-your-app/',
    });
  }

  // --- rule: development hosts in shipped code -------------------------------
  const devHits = [];
  for (const s of sources) {
    if (DEV_HOST_SKIP_FILE.test(s.file)) continue;
    const lines = s.text.split('\n');
    for (let i = 0; i < lines.length && devHits.length < 3; i++) {
      const m = DEV_HOST.exec(lines[i]);
      if (!m || /^\s*(\/\/|\*|\/\*|#)/.test(lines[i])) continue;
      const context = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      if (DEV_GUARD.test(context) || inSwiftPreview(lines, i)) continue;
      devHits.push({ file: s.file, line: i + 1, host: m[1] });
      break;
    }
    if (devHits.length >= 3) break;
  }
  if (devHits.length) {
    add({
      id: 'dev-host-in-shipped-code', severity: 'warning', file: devHits[0].file, line: devHits[0].line,
      what: `App code points at a development address: ${devHits.map((h) => `${h.host} (${h.file}:${h.line})`).join(', ')}.`,
      why: 'On a reviewer\'s device that address is unreachable (or is the device itself), so sign-in and data screens fail. Apple 2.1 rejects apps that crash or show errors in review; Google Play rejects broken functionality the same way.',
      fix: 'Point release builds at your production server, and keep local addresses behind a debug-only check (__DEV__, kDebugMode, #if DEBUG) or in a development environment file that release builds do not use.',
      guideline: 'Apple 2.1 (app completeness)',
      ref: `${GUIDELINES_URL}#app-completeness`,
    });
  }

  // --- rule: privacy manifest contents (reason codes, tracking) -------------
  const manifestDocs = manifests.map((f) => ({ file: f, v: parsePlist(readText(root, f) || '') }));
  if (expo && expo.ios && expo.ios.privacyManifests && typeof expo.ios.privacyManifests === 'object') manifestDocs.push({ file: 'app.json', v: expo.ios.privacyManifests });
  for (const { file, v } of manifestDocs) {
    if (!v || typeof v !== 'object') continue;
    for (const e of Array.isArray(v.NSPrivacyAccessedAPITypes) ? v.NSPrivacyAccessedAPITypes : []) {
      const cat = e && e.NSPrivacyAccessedAPIType;
      if (typeof cat !== 'string') continue;
      const reasons = e.NSPrivacyAccessedAPITypeReasons;
      const known = RRA_REASONS[cat];
      const bad = Array.isArray(reasons) && known ? reasons.filter((r) => !known.includes(r)) : [];
      if (Array.isArray(reasons) && reasons.length && !bad.length) continue;
      add({
        id: 'privacy-manifest-invalid-reason', severity: 'warning', file,
        what: !Array.isArray(reasons) || !reasons.length
          ? `${shortCategory(cat)} is declared with no NSPrivacyAccessedAPITypeReasons.`
          : `${shortCategory(cat)} lists reason code${bad.length > 1 ? 's' : ''} ${bad.join(', ')}, which ${bad.length > 1 ? 'are' : 'is'} not among Apple's codes for that category (${known.join(', ')}; read ${RRA_REASONS_VERIFIED}).`,
        why: 'Each declared required-reason category needs at least one of Apple\'s approved reason codes for that category. App Store Connect checks the manifest at upload and emails the problem (ITMS-91053/91056) instead of accepting the build.',
        fix: 'Pick the code from Apple\'s list that matches how your code uses the API. If Apple has added the code since this tool was updated, ignore this.',
        guideline: 'Apple privacy manifest (required reason API)',
        ref: RRA_DOC,
      });
    }
    if (v.NSPrivacyTracking === true && !(Array.isArray(v.NSPrivacyTrackingDomains) && v.NSPrivacyTrackingDomains.length)) {
      add({
        id: 'privacy-manifest-tracking-domains', severity: 'info', file,
        what: 'NSPrivacyTracking is true but NSPrivacyTrackingDomains is empty.',
        why: 'Apple: when the app tracks, list the domains it connects to for tracking, so iOS can block them until the user allows tracking through App Tracking Transparency. An empty list means nothing is blocked.',
        fix: 'Add the tracking domains your SDKs use (from each SDK\'s own privacy manifest or documentation), or set NSPrivacyTracking to false if the app does not track.',
        guideline: 'Apple privacy manifest (tracking domains)',
        ref: 'https://developer.apple.com/documentation/bundleresources/privacy-manifest-files',
      });
    }
  }

  // --- rules: in-app purchase restore and subscription terms (3.1.1, 3.1.2) --
  if (ios) {
    const iapLibs = IAP_DEPS.filter((d) => runtimeDeps.has(d));
    const storeKit = sourceMatches(/\bimport\s+StoreKit\b|@import\s+StoreKit\b|\bSKPaymentQueue\b|\bProduct\.products\s*\(/, true);
    if ((iapLibs.length || storeKit) && !sources.some((s) => RESTORE_EVIDENCE.test(s.text))) {
      add({
        id: 'iap-without-restore', severity: 'warning', file: storeKit ? storeKit.file : (has('pubspec.yaml') && !has('package.json') ? 'pubspec.yaml' : 'package.json'), topic: 'external-payments',
        what: `The app sells in-app purchases (${iapLibs.length ? iapLibs.join(', ') : 'StoreKit'}) and nothing in its code restores previous purchases.`,
        why: 'Apple 3.1.1: apps should give users a way to restore restorable in-app purchases (subscriptions and non-consumables), and App Review checks for a "Restore Purchases" control. Consumables alone do not need one.',
        fix: 'Add a "Restore Purchases" button (for example in settings or on the paywall) that calls your library\'s restore function, such as restorePurchases(), AppStore.sync() or getAvailablePurchases().',
        guideline: 'Apple 3.1.1',
        ref: `${GUIDELINES_URL}#in-app-purchase`,
      });
    }
    const subLib = SUBSCRIPTION_DEPS.filter((d) => runtimeDeps.has(d));
    const subCode = sources.find((s) => SUBSCRIPTION_EVIDENCE.test(s.text));
    const termsInApp = sources.some((s) => TERMS_EVIDENCE.test(s.text)) || (has('app.json') && TERMS_EVIDENCE.test(readText(root, 'app.json') || ''));
    if ((subLib.length || subCode) && !termsInApp) {
      add({
        id: 'subscription-terms-missing', severity: 'warning', file: subCode ? subCode.file : 'package.json', topic: 'external-payments',
        what: `The app sells subscriptions (${subLib.length ? subLib.join(', ') : subCode.file}) and its code has no link to Terms of Use (EULA).`,
        why: 'Apple 3.1.2: an app that offers auto-renewable subscriptions must show, before purchase, what the user gets, the price and period, and working links to the Terms of Use (EULA) and the privacy policy. A missing Terms link is one of the most common subscription rejections.',
        fix: 'On the paywall, add links to your Terms of Use (or Apple\'s standard EULA, https://www.apple.com/legal/internet-services/itunes/dev/stdeula/) and your privacy policy, and add the same links to the App Store description or the EULA field in App Store Connect.',
        guideline: 'Apple 3.1.2',
        ref: 'https://developer.apple.com/app-store/subscriptions/',
      });
    }
  }

  // --- rule: release signing material in the repository ---------------------
  // Committed = tracked in the git index. Values are never read into the report.
  const committed = (f) => (isTracked ? isTracked(f) : null);
  const signing = [];
  for (const f of files) {
    const name = basename(f);
    try { if (lstatSync(join(root, f)).size === 0) continue; } catch { continue; } // an empty placeholder holds no key
    let kind = null;
    if (/\.(jks|keystore)$/i.test(name) && name.toLowerCase() !== 'debug.keystore') kind = 'Android keystore';
    else if (/\.p12$/i.test(name)) kind = 'certificate with its private key (.p12)';
    else if (/\.p8$/i.test(name)) kind = 'Apple private key (.p8: App Store Connect API, APNs or Sign in with Apple)';
    else if (/\.mobileprovision$/i.test(name)) kind = 'provisioning profile (not a secret by itself)';
    else if (name === 'key.properties' && /^\s*(storePassword|keyPassword)\s*=\s*\S/m.test(readText(root, f) || '')) kind = 'signing passwords (key.properties)';
    else if (name === 'gradle.properties') {
      const keys = [...(readText(root, f) || '').matchAll(/^\s*([A-Za-z0-9_.]*(?:STORE_PASSWORD|KEY_PASSWORD|storePassword|keyPassword)[A-Za-z0-9_.]*)\s*[=:]\s*\S/gm)].map((m) => m[1]);
      if (keys.length) kind = `signing passwords in gradle.properties (${keys.join(', ')})`;
    } else if (name.endsWith('.json') && name !== 'package.json') {
      const t = readText(root, f) || '';
      if (/"type"\s*:\s*"service_account"/.test(t) && /"private_key"\s*:\s*"-----BEGIN/.test(t)) kind = 'Google service account key with a private_key';
    } else if (/^build\.gradle(\.kts)?$/.test(name)) {
      const pw = [...(readText(root, f) || '').matchAll(/(?<![\w'"])(storePassword|keyPassword)[ \t]*(?:=[ \t]*)?["']([^"'$\n]+)["']/g)].filter((m) => m[2] !== 'android');
      if (pw.length) kind = 'signing passwords written into build.gradle';
    }
    if (!kind) continue;
    const c = committed(f);
    if (c === false) continue; // present locally, not in git
    signing.push({ f, kind, provisioning: /provisioning/.test(kind), known: c === true });
  }
  if (signing.length) {
    const real = signing.filter((x) => !x.provisioning);
    const known = signing.some((x) => x.known);
    add({
      id: 'signing-material-committed', severity: real.length && known ? 'warning' : 'info', file: signing[0].f, topic: 'signing',
      what: `${known ? 'Committed to git' : 'In the project folder'}: ${signing.map((x) => `${x.f} (${x.kind})`).join('; ')}. (Values were not read into this report.)`,
      why: 'Anyone with the repository can sign builds or call Apple and Google APIs as you. Flutter\'s docs: keep the keystore and key.properties "private; don\'t check it into public source control". Android: if an upload key is compromised you must request an upload key reset in Play Console.',
      fix: `${known ? 'Remove them from git (git rm --cached, add to .gitignore) and rotate them if this repository is or was ever public or shared: reset the Play upload key, revoke the .p8/.p12 in Apple Developer, delete the service account key.' : 'Keep them out of version control (.gitignore) and in a secret store or CI secrets.'} The standard debug.keystore is fine.`,
      guideline: 'Android app signing; Flutter deployment docs',
      ref: 'https://developer.android.com/studio/publish/app-signing',
    });
  }

  // --- rule: store listing text kept as fastlane metadata -----------------
  // Only what is written in the repository; App Store Connect and Play Console hold the live copy.
  {
    const metaText = (f) => (readText(root, f) || '').replace(/\s+$/, '');
    const firstLine = (t, re) => { const m = re.exec(t); return m ? { line: lineAt(t, m.index), match: m[0] } : null; };
    const metaFiles = [];
    for (const f of files) {
      let m = IOS_METADATA_FILE.exec(f);
      if (m && !IOS_NON_LOCALE_DIRS.has(m[2]) && !m[2].startsWith('app_clip')) { metaFiles.push({ f, store: 'ios', locale: m[2], key: `${m[3]}.txt` }); continue; }
      if (IOS_REVIEW_NOTES_FILE.test(f)) { metaFiles.push({ f, store: 'ios', locale: null, key: 'notes.txt' }); continue; }
      m = ANDROID_METADATA_FILE.exec(f);
      if (m) metaFiles.push({ f, store: 'android', locale: m[2], key: `${m[3]}.txt` });
    }
    for (const x of metaFiles) {
      const t = metaText(x.f);
      if (!t) continue;
      const lim = METADATA_LIMITS[x.store][x.key];
      const storeName = x.store === 'ios' ? 'App Store Connect' : 'Google Play';
      const where = x.locale ? ` (${x.locale})` : '';
      const size = lim.bytes ? Buffer.byteLength(t, 'utf8') : [...t].length;
      const unit = lim.bytes ? 'bytes' : 'characters';
      if (size > lim.max || (lim.min && size < lim.min)) {
        add({
          id: 'store-metadata-length', severity: 'blocker', file: x.f,
          what: `${lim.label}${where} is ${size} ${unit}; ${storeName} allows ${lim.min && size < lim.min ? `at least ${lim.min}` : `at most ${lim.max}`}${lim.bytes ? ' bytes (UTF-8)' : ''}.`,
          why: `${storeName} does not accept the field over its limit, so the listing cannot be saved and a fastlane upload of it fails.`,
          fix: `Shorten it to ${lim.max} ${unit} or fewer${lim.bytes ? ' (non-Latin characters take 2 to 4 bytes each)' : ''}.`,
          guideline: x.store === 'ios' ? 'App Store Connect Help, app information' : 'Play Console Help, store listing',
          ref: lim.ref,
        });
      }
      if (x.store === 'ios' && x.key !== 'notes.txt') {
        const other = firstLine(t, OTHER_PLATFORM_TEXT);
        if (other) {
          add({
            id: 'store-metadata-other-platform', severity: 'warning', file: x.f, line: other.line,
            what: `${lim.label}${where} mentions "${other.match}".`,
            why: 'Guideline 2.3.10: do not include names, icons or imagery of other mobile platforms or alternative app marketplaces in your app or metadata, unless there is specific, approved interactive functionality.',
            fix: `Remove "${other.match}" from the App Store text (it can stay in the Google Play listing).`,
            guideline: 'Apple 2.3.10',
            ref: `${GUIDELINES_URL}#2.3.10`,
          });
        }
        const kids = firstLine(t, KIDS_TERMS);
        if (kids && x.key !== 'release_notes.txt') {
          add({
            id: 'store-metadata-kids-terms', severity: 'warning', file: x.f, line: kids.line,
            what: `${lim.label}${where} says "${kids.match}".`,
            why: 'Guideline 2.3.8: terms like "For Kids" and "For Children" in app metadata are reserved for the Kids Category.',
            fix: 'If the app is not in the Kids Category, reword it (for example "for families"). If it is, this does not apply.',
            guideline: 'Apple 2.3.8',
            ref: `${GUIDELINES_URL}#2.3.8`,
          });
        }
      }
      if (x.store === 'ios' && (x.key === 'name.txt' || x.key === 'subtitle.txt')) {
        const price = firstLine(t, PRICE_TEXT);
        if (price) {
          add({
            id: 'store-metadata-price-or-ranking', severity: 'warning', file: x.f, line: price.line,
            what: `${lim.label}${where} includes a price or discount ("${price.match}").`,
            why: 'Guideline 2.3.7: app names and subtitles should not include prices, terms or descriptions that are not specific to the metadata type.',
            fix: 'Take the price out of the name or subtitle; promotional text is the field meant for current offers.',
            guideline: 'Apple 2.3.7',
            ref: `${GUIDELINES_URL}#2.3.7`,
          });
        }
      }
      if (x.store === 'ios' && x.key === 'keywords.txt') {
        const short = t.split(',').map((k) => k.trim()).filter((k) => k && [...k].length <= 2);
        if (short.length) {
          add({
            id: 'store-metadata-keywords', severity: 'warning', file: x.f,
            what: `Keywords${where} include ${short.length === 1 ? 'an entry' : `${short.length} entries`} of two characters or fewer: ${short.slice(0, 5).map((k) => `"${k}"`).join(', ')}.`,
            why: 'App Store Connect asks for keywords of more than two characters each, separated by commas, within 100 bytes.',
            fix: 'Drop or lengthen them, and use the bytes for words people search for. Your app name and company name are already searchable, so they need not be repeated.',
            guideline: 'App Store Connect Help, keywords',
            ref: ASC_VERSION_DOC,
          });
        }
      }
      if (x.store === 'ios' && x.key === 'description.txt') {
        const tag = firstLine(t, HTML_TAG);
        if (tag) {
          add({
            id: 'store-metadata-format', severity: 'warning', file: x.f, line: tag.line,
            what: `Description${where} contains HTML (${tag.match}).`,
            why: 'App Store Connect: the description should be plain text, with line breaks as needed; HTML is not supported, so the tags show as text.',
            fix: 'Remove the tags and use line breaks.',
            guideline: 'App Store Connect Help, description',
            ref: ASC_VERSION_DOC,
          });
        }
      }
      if (x.store === 'android' && x.key === 'title.txt') {
        const claim = firstLine(t, PLAY_TITLE_CLAIM);
        if (claim) {
          add({
            id: 'store-metadata-price-or-ranking', severity: 'warning', file: x.f, line: claim.line,
            what: `App name${where} on Google Play includes "${claim.match}".`,
            why: "Google Play's Metadata policy: do not use text in the app title that indicates store performance or ranking, price or promotional information, or relations to Google Play programs (for example '#1', 'Popular', '10% off', 'Editor's choice').",
            fix: 'Take it out of the title. If it is part of your brand name, this does not apply.',
            guideline: 'Google Play Metadata policy',
            ref: PLAY_METADATA_DOC,
          });
        }
        const letters = t.replace(/[^\p{L}]/gu, '');
        const caps = letters.length >= 4 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
        const emoji = EMOJI.test(t);
        if (caps || emoji) {
          add({
            id: 'store-metadata-format', severity: 'warning', file: x.f,
            what: `App name${where} on Google Play ${[emoji && 'uses an emoji', caps && 'is in ALL CAPS'].filter(Boolean).join(' and ')}.`,
            why: "Google Play's Metadata policy: don't use emojis, emoticons or repeated special characters in the title, and avoid ALL CAPS unless it is part of your brand name.",
            fix: 'Use the plain name. Keep capitals only if that is how the brand is written.',
            guideline: 'Google Play Metadata policy',
            ref: PLAY_METADATA_DOC,
          });
        }
      }
    }
  }

  // --- reminder: App Store Connect age-rating questions --------------------
  if (ios && now < new Date(`${ASC_AGE_RATING.due}T00:00:00Z`)) {
    add({
      id: 'asc-age-rating-questions', severity: 'info', file: '(App Store Connect)',
      what: 'Apple added new age-rating questions (including Shared Location and Dating and Relationships).',
      why: `All apps must have these declarations completed by ${ASC_AGE_RATING.due}; they are also asked on every update.`,
      fix: 'Answer them in App Store Connect under App Information > Age Rating. Not a code change.',
      guideline: 'App Store Connect age rating',
      ref: ASC_AGE_RATING.source,
    });
  }

  return {
    projectTypes: types,
    platforms: [ios && 'ios', android && 'android'].filter(Boolean),
    webWrapper,
    findings,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------
const plural = (n, w) => `${n} ${w}${n === 1 || w === 'info' ? '' : 's'}`;
const countsText = (s) => `${plural(s.blockers, 'blocker')}, ${plural(s.warnings, 'warning')}, ${s.info} info`;
const where = (f) => (f.line ? `${f.file}:${f.line}` : f.file);
const detected = (x) => `${x.projectTypes.join(', ') || 'no mobile project found'}${x.platforms.length ? ` (${x.platforms.join(', ')})` : ''}`;
/** Findings grouped by app, in the order apps were listed. */
const byApp = (r) => {
  const apps = r.apps && r.apps.length ? r.apps : [{ path: '.', projectTypes: r.projectTypes, platforms: r.platforms, summary: r.summary }];
  return apps.map((a) => ({ ...a, findings: r.findings.filter((f) => (f.app || '.') === a.path) }));
};
const isMulti = (r) => !!(r.apps && (r.apps.length > 1 || (r.apps.length === 1 && r.apps[0].path !== '.')));

export function formatReport(r, { color = false, star = false } = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const label = { blocker: c('1;31', 'BLOCKER'), warning: c('1;33', 'WARNING'), info: c('1;36', 'INFO   ') };
  const lines = [];
  lines.push(c('1', 'App Store / Google Play pre-check') + `  ${r.root}`);
  const multi = isMulti(r);
  const groups = byApp(r);
  if (multi) {
    lines.push(`Found ${plural(groups.length, 'app')}:`);
    for (const g of groups) lines.push(`  ${g.path}  ${detected(g)}: ${countsText(g.summary)}`);
  } else {
    lines.push(`Detected: ${detected(r)}`);
  }
  lines.push('');
  if (!r.findings.length) lines.push('No problems found by these checks.');
  for (const g of groups) {
    if (multi && g.findings.length) { lines.push(c('1', `== ${g.path} ==`)); lines.push(''); }
    for (const f of g.findings) {
      lines.push(`${label[f.severity]}  ${f.id}  ${c('2', where(f))}`);
      lines.push(`  What: ${f.what}`);
      lines.push(`  Why:  ${f.why} [${f.guideline}]`);
      lines.push(`  Fix:  ${f.fix}`);
      if (f.learn_more) lines.push(`  More: ${f.learn_more}`);
      lines.push('');
    }
  }
  for (const n of r.notes) lines.push(`Note: ${n}`);
  const s = r.summary;
  lines.push(`${countsText(s)}. Ran locally on ${s.filesScanned} files; nothing was uploaded.`);
  if (star) lines.push(STAR_LINE);
  lines.push(closingLine(r.more && r.more.url ? new URL(r.more.url).searchParams.get('utm_medium') : 'cli'));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// SARIF 2.1.0, for GitHub code scanning (upload with github/codeql-action/upload-sarif)
// ---------------------------------------------------------------------------
const SARIF_LEVEL = Object.freeze({ blocker: 'error', warning: 'warning', info: 'note' });
const RULES_DOC = 'https://github.com/mavenhandle/app-store-precheck/blob/main/docs/rules.md';

/**
 * One SARIF run: every check in CHECKS as a rule, every finding that names a file in the
 * project as a result. Code scanning needs a file location, so findings about something
 * outside the project, like "(App Store Connect)", are left out and counted in
 * `properties.findingsWithoutFile`. `base` works as in formatAnnotations.
 */
export function formatSarif(r, { base = '' } = {}) {
  const prefix = base && base !== '.' ? `${base.split(sep).join('/').replace(/\/+$/, '')}/` : '';
  const ruleIndex = new Map(CHECKS.map((c, i) => [c.id, i]));
  const results = [];
  let withoutFile = 0;
  for (const f of r.findings) {
    if (!f.file || f.file.startsWith('(')) { withoutFile++; continue; }
    const region = f.line ? { region: { startLine: Number(f.line) } } : {};
    const result = {
      ruleId: f.id,
      level: SARIF_LEVEL[f.severity] || 'note',
      message: { text: `${f.what}\nWhy: ${f.why}\nFix: ${f.fix}` },
      locations: [{ physicalLocation: { artifactLocation: { uri: prefix + f.file, uriBaseId: '%SRCROOT%' }, ...region } }],
      properties: { severity: f.severity, guideline: f.guideline || null, app: f.app || null },
    };
    if (ruleIndex.has(f.id)) result.ruleIndex = ruleIndex.get(f.id);
    results.push(result);
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'app-store-precheck',
          version: VERSION,
          semanticVersion: VERSION,
          informationUri: 'https://github.com/mavenhandle/app-store-precheck',
          rules: CHECKS.map((c) => ({
            id: c.id,
            shortDescription: { text: c.summary },
            fullDescription: { text: `${c.summary} Based on: ${c.basis}.` },
            helpUri: RULES_DOC,
            help: { text: `${c.summary} Based on: ${c.basis}. A finding is a risk to look at, not a prediction of what App Review or Google Play will decide.` },
            defaultConfiguration: { level: SARIF_LEVEL[c.severity] },
            properties: { tags: ['app-store', c.platform] },
          })),
        },
      },
      results,
      properties: { findingsWithoutFile: withoutFile, summary: r.summary },
    }],
  };
}

// ---------------------------------------------------------------------------
// Fix prompts: one paste-ready instruction per finding, for an AI app builder
// (Lovable, Bolt, Replit, v0, FlutterFlow, Cursor) whose chat edits the code.
// ---------------------------------------------------------------------------
/**
 * Findings whose fix is the user's own decision or an action outside the code. A builder
 * must not make these calls, so they get no prompt and are listed for the user instead.
 */
export const DECISION_CHECKS = Object.freeze({
  'export-compliance-key-missing': 'a legal answer about the encryption in your app; choose the value yourself',
  'third-party-login-without-alternative': 'whether one of Apple 4.8\'s exceptions applies to your app',
  'external-payments-without-iap': 'whether anything digital is sold in the app (physical goods and services must not use in-app purchase)',
  'play-restricted-permission': 'whether you keep the permission and fill in the Play Console declaration, or remove it',
  'signing-material-committed': 'rotating the committed keys; never paste key files or passwords into a chat',
  'asc-age-rating-questions': 'answering the questions in App Store Connect',
  'store-metadata-kids-terms': 'whether the app is in the Kids Category',
});

export function fixPrompt(f) {
  const where = f.file && !f.file.startsWith('(') ? ` The file is \`${f.file}\`${f.line ? `, line ${f.line}` : ''}.` : '';
  return [
    `Fix one App Store / Google Play review problem in this app.${where}`,
    `Problem: ${f.what}`,
    `Why it matters: ${f.why}`,
    `What to change: ${f.fix}`,
    'Change only what this needs and keep every feature working. If the fix needs information you do not have, such as what the app does with a permission, ask me instead of guessing. Afterwards, tell me which files you changed.',
  ].join('\n');
}

/** Blockers and warnings as prompts, decisions listed apart, info left out. */
export function formatFixPrompts(r) {
  const actionable = r.findings.filter((f) => f.severity === 'blocker' || f.severity === 'warning');
  const prompts = actionable.filter((f) => !DECISION_CHECKS[f.id]);
  const decisions = actionable.filter((f) => DECISION_CHECKS[f.id]);
  const lines = [];
  if (!actionable.length) return 'No blockers or warnings, so there is nothing to fix. A clean run is not a promise of approval.';
  lines.push(`${prompts.length} fix prompt${prompts.length === 1 ? '' : 's'}. Paste one at a time into your app builder's chat, check the change, then run the check again.`);
  prompts.forEach((f, i) => {
    lines.push('', `--- Prompt ${i + 1} of ${prompts.length}: ${f.severity} ${f.id}${f.app && f.app !== '.' ? ` (${f.app})` : ''} ---`, fixPrompt(f));
  });
  if (decisions.length) {
    lines.push('', `Not a prompt: ${decisions.length} finding${decisions.length === 1 ? ' needs' : 's need'} your own decision first.`);
    for (const f of decisions) lines.push(`- ${f.id}${f.file && !f.file.startsWith('(') ? ` (${f.file})` : ''}: ${DECISION_CHECKS[f.id]}. ${f.fix}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Check catalog: every check this scanner can report. docs/rules.md is the longer,
// more careful statement; a test pins that both list the same ids as the code.
// ---------------------------------------------------------------------------
const C = (id, platform, severity, summary, basis) => Object.freeze({ id, platform, severity, summary, basis });
export const CHECKS = Object.freeze([
  C('missing-usage-description', 'ios', 'blocker', 'A library or your own code needs an Info.plist purpose string that is not declared.', 'Apple Info.plist key reference, ITMS-90683'),
  C('default-usage-description', 'ios', 'warning', 'An Expo config plugin will write its generic purpose string.', 'Apple 5.1.1(ii), Expo permissions guide'),
  C('unused-usage-description', 'ios', 'warning', 'A purpose string with no matching library or API (heuristic).', 'Apple 5.1.1(iii), 2.5.19'),
  C('remote-content-loader', 'ios', 'blocker', 'Capacitor server.url or Cordova <content src> loads a website instead of the bundled app.', 'Apple 2.5.19, 4.2'),
  C('ats-arbitrary-loads', 'ios', 'warning', 'NSAllowsArbitraryLoads is on (a blocker next to a remote loader).', 'Apple App Transport Security docs'),
  C('privacy-manifest-missing', 'ios', 'warning', 'Native iOS code uses required-reason APIs and there is no PrivacyInfo.xcprivacy.', 'Apple required reason API'),
  C('privacy-manifest-undeclared-api', 'ios', 'warning', 'Native code uses a required-reason API the privacy manifest does not declare.', 'Apple required reason API'),
  C('privacy-manifest-invalid-reason', 'ios', 'warning', 'A declared required-reason category has no reason code, or one Apple does not list for it.', 'Apple required reason API, ITMS-91053'),
  C('privacy-manifest-expo', 'ios', 'info', 'Managed Expo app: a dependency uses a required-reason API and ios.privacyManifests is not set.', 'Apple, Expo privacy guide'),
  C('privacy-manifest-tracking-domains', 'ios', 'info', 'NSPrivacyTracking is true with no tracking domains.', 'Apple privacy manifest'),
  C('third-party-login-without-alternative', 'ios', 'warning', 'Google or Facebook login with no Sign in with Apple (4.8 has exceptions the scanner cannot judge).', 'Apple 4.8'),
  C('external-payments-without-iap', 'ios', 'warning', 'A card-payment SDK and no in-app purchase; confirm nothing digital is sold in the app.', 'Apple 3.1.1, 3.1.3(e)'),
  C('iap-without-restore', 'ios', 'warning', 'In-app purchase code and no restore call.', 'Apple 3.1.1'),
  C('subscription-terms-missing', 'ios', 'warning', 'Subscriptions and no Terms of Use / EULA link in the app code.', 'Apple 3.1.2'),
  C('tracking-sdk-without-att', 'ios', 'info', 'An ads or attribution SDK and no App Tracking Transparency purpose string.', 'Apple 5.1.2(i)'),
  C('ipad-orientations', 'ios', 'warning', 'The app supports iPad and leaves some iPad orientations out.', 'Apple TN3192, ITMS-90474'),
  C('export-compliance-key-missing', 'ios', 'info', 'ITSAppUsesNonExemptEncryption is not set, so every upload asks the export question.', 'Apple export compliance docs'),
  C('asc-age-rating-questions', 'ios', 'info', 'Reminder of the dated App Store Connect age-rating questions.', 'Apple developer news'),
  C('android-exported-missing', 'android', 'blocker', 'An activity, service or receiver with an intent filter and no android:exported.', 'Android 12 behavior changes'),
  C('android-target-api', 'android', 'blocker', 'targetSdk is below what Google Play requires for new apps and updates.', 'Google Play target API level'),
  C('play-restricted-permission', 'android', 'warning', 'A permission that needs a Play Console declaration (SMS, background location, all-files access and others).', 'Google Play permission policies'),
  C('android-debuggable-release', 'android', 'blocker', 'The release build is debuggable.', 'Android release preparation'),
  C('account-deletion-missing', 'both', 'warning', 'The app creates accounts and nothing in the code looks like a way to delete one (heuristic).', 'Apple 5.1.1(v), Google Play account deletion'),
  C('dev-host-in-shipped-code', 'both', 'warning', 'localhost, a LAN address or an ngrok host in app code, not behind a debug flag.', 'Apple 2.1'),
  C('signing-material-committed', 'both', 'warning', 'A release keystore, .p12, .p8, signing passwords or a service account key is committed to git (no value is printed).', 'Android app signing, Flutter docs'),
  C('store-metadata-length', 'both', 'blocker', 'A store listing field in fastlane/metadata is over its App Store Connect or Google Play limit.', 'App Store Connect Help, Play Console Help'),
  C('store-metadata-other-platform', 'ios', 'warning', 'App Store listing text names Android, Google Play or another app store.', 'Apple 2.3.10'),
  C('store-metadata-kids-terms', 'ios', 'warning', 'App Store listing text says "for kids" or "for children", which is reserved for the Kids Category.', 'Apple 2.3.8'),
  C('store-metadata-price-or-ranking', 'both', 'warning', 'A price in the App Store name or subtitle, or a ranking, price or promotion claim in the Google Play title.', 'Apple 2.3.7, Google Play Metadata policy'),
  C('store-metadata-keywords', 'ios', 'warning', 'App Store keywords with entries of two characters or fewer.', 'App Store Connect Help'),
  C('store-metadata-format', 'both', 'warning', 'HTML in the App Store description, or an emoji or ALL CAPS in the Google Play title.', 'App Store Connect Help, Google Play Metadata policy'),
]);

/** The catalog as text, optionally for one platform ('ios', 'android'); 'both' checks are always included. */
export function formatChecks(platform) {
  const list = CHECKS.filter((c) => !platform || c.platform === 'both' || c.platform === platform);
  const lines = [`${list.length} checks (severity shown is the usual one; some change with context, see docs/rules.md):`];
  for (const c of list) lines.push(`- ${c.id} [${c.platform}, ${c.severity}]: ${c.summary} Based on: ${c.basis}.`);
  lines.push('A clean run means none of these found a problem, not that the app will be approved.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Minimal stdio MCP server (JSON-RPC 2.0, one JSON message per line)
// ---------------------------------------------------------------------------
const TOOL = {
  name: 'precheck_app',
  title: 'App Store pre-check',
  description: 'Check a local mobile app project (Xcode, Capacitor, Cordova, Expo/React Native, Flutter, Android), or a monorepo root holding several, for common App Store and Google Play rejection causes: missing or default Info.plist purpose strings (ITMS-90683), privacy manifest gaps, remote website loaders (2.5.19), open ATS, social login without Sign in with Apple (4.8), payments without in-app purchase (3.1.1), iPad orientations, android:exported, Play restricted permissions, committed signing keys, Play target API level. Reads files only, runs locally, needs no account.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Absolute path to the app project folder or a monorepo root.' } },
    required: ['path'],
    additionalProperties: false,
  },
  annotations: { title: 'App Store pre-check', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const LIST_TOOL = {
  name: 'list_checks',
  title: 'List App Store pre-check rules',
  description: 'List every check precheck_app runs: its id, platform (ios, android or both), usual severity, what it looks for and the Apple or Google guideline it is based on. Use it to explain a finding id or to tell the user what is and is not checked. Needs no project path.',
  inputSchema: {
    type: 'object',
    properties: { platform: { type: 'string', enum: ['ios', 'android'], description: 'Only checks for this platform (checks for both are always included). Omit for all.' } },
    additionalProperties: false,
  },
  annotations: { title: 'List App Store pre-check rules', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

export function handleMcpMessage(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && msg.id !== undefined ? { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32600, message: 'Invalid Request' } } : null;
  }
  const isRequest = msg.id !== undefined && msg.id !== null;
  const reply = (result) => (isRequest ? { jsonrpc: '2.0', id: msg.id, result } : null);
  const fail = (code, message) => (isRequest ? { jsonrpc: '2.0', id: msg.id, error: { code, message } } : null);
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'mavenhandle-precheck', title: 'App Store pre-check', version: VERSION },
      });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: [TOOL, LIST_TOOL] });
    case 'tools/call': {
      const p = msg.params || {};
      if (p.name === LIST_TOOL.name) {
        const platform = p.arguments && p.arguments.platform;
        if (platform !== undefined && platform !== 'ios' && platform !== 'android') return reply({ content: [{ type: 'text', text: 'platform must be ios or android, or omitted.' }], isError: true });
        const checks = CHECKS.filter((c) => !platform || c.platform === 'both' || c.platform === platform);
        return reply({ content: [{ type: 'text', text: formatChecks(platform) }], structuredContent: { checks }, isError: false });
      }
      if (p.name !== TOOL.name) return fail(-32602, `Unknown tool: ${p.name}`);
      const path = p.arguments && p.arguments.path;
      if (typeof path !== 'string' || !path.trim()) return reply({ content: [{ type: 'text', text: 'path is required: the absolute path to the app project folder.' }], isError: true });
      try {
        const r = runPrecheck(path, { medium: 'mcp' });
        return reply({ content: [{ type: 'text', text: formatReport(r) }], structuredContent: r, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: String(e && e.message || e) }], isError: true });
      }
    }
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

function serveMcp() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); continue; }
      const out = handleMcpMessage(msg);
      if (out) process.stdout.write(JSON.stringify(out) + '\n');
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const USAGE = `Usage: node precheck.mjs [projectDir] [--json | --markdown | --annotations | --sarif | --fix-prompts] [--fail-on blocker|warning|never]
       node precheck.mjs --mcp      (stdio MCP server, tools: precheck_app, list_checks)
       node precheck.mjs --list-checks   (every check, its platform and its source)

Checks a mobile app project for common App Store and Google Play rejection
causes. Local and read-only: no account, no network, project code is never run.
--markdown prints a Markdown report (for a CI job summary).
--annotations prints GitHub Actions annotations (blockers as errors, warnings as warnings).
--sarif prints SARIF 2.1.0 for GitHub code scanning.
--fix-prompts prints one prompt per finding to paste into an AI app builder's chat.
Colour: on a terminal only; FORCE_COLOR=1 keeps it when piped, NO_COLOR turns it off.
Exit code: 0 nothing at or above --fail-on (default: blocker), 1 found,
2 usage error.`;

export const FAIL_ON = Object.freeze(['blocker', 'warning', 'never']);

/** Exit code for a result: 1 if any finding is at or above `failOn`. */
export function exitCodeFor(r, failOn = 'blocker') {
  if (failOn === 'never') return 0;
  if (failOn === 'warning') return r.summary.blockers + r.summary.warnings > 0 ? 1 : 0;
  return r.summary.blockers > 0 ? 1 : 0;
}

export function parseArgs(argv) {
  const out = { json: false, markdown: false, annotations: false, sarif: false, fixPrompts: false, failOn: 'blocker', dirs: [], error: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--markdown') out.markdown = true;
    else if (a === '--annotations') out.annotations = true;
    else if (a === '--sarif') out.sarif = true;
    else if (a === '--fix-prompts') out.fixPrompts = true;
    else if (a === '--fail-on' || a.startsWith('--fail-on=')) {
      const v = a === '--fail-on' ? argv[++i] : a.slice('--fail-on='.length);
      if (!FAIL_ON.includes(v)) out.error = `--fail-on must be one of ${FAIL_ON.join(', ')}`;
      else out.failOn = v;
    } else if (a.startsWith('-')) out.error = `Unknown option ${a}`;
    else out.dirs.push(a);
  }
  if ([out.json, out.markdown, out.annotations, out.sarif, out.fixPrompts].filter(Boolean).length > 1) out.error = 'Use only one of --json, --markdown, --annotations, --sarif and --fix-prompts';
  if (out.dirs.length > 1) out.error = 'Give one project folder';
  return out;
}

const mdCell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function formatMarkdown(r) {
  const s = r.summary;
  const icon = { blocker: 'Blocker', warning: 'Warning', info: 'Info' };
  const multi = isMulti(r);
  const groups = byApp(r);
  const lines = [];
  lines.push('## App Store / Google Play pre-check');
  lines.push('');
  if (multi) {
    lines.push(`**${countsText(s)}** across ${plural(groups.length, 'app')}:`);
    lines.push('');
    for (const g of groups) lines.push(`- \`${mdCell(g.path)}\` ${detected(g)}: ${countsText(g.summary)}`);
  } else {
    lines.push(`Detected: ${detected(r)}. **${countsText(s)}.**`);
  }
  lines.push('');
  if (!r.findings.length) lines.push('No problems found by these checks.');
  for (const g of groups) {
    if (!g.findings.length) continue;
    if (multi) { lines.push(`### ${mdCell(g.path)}`); lines.push(''); }
    lines.push('| Severity | Check | File | What |');
    lines.push('|---|---|---|---|');
    for (const f of g.findings) lines.push(`| ${icon[f.severity]} | \`${f.id}\` | \`${mdCell(where(f))}\` | ${mdCell(f.what)} |`);
    lines.push('');
    for (const f of g.findings.filter((x) => x.severity !== 'info')) {
      lines.push(`<details><summary>${icon[f.severity]}: <code>${f.id}</code> in <code>${mdCell(where(f))}</code></summary>`);
      lines.push('');
      lines.push(`**Why:** ${f.why} [${f.guideline}]`);
      lines.push('');
      lines.push(`**Fix:** ${f.fix}`);
      if (f.learn_more) { lines.push(''); lines.push(`More: ${f.learn_more}`); }
      lines.push('');
      lines.push('</details>');
    }
    lines.push('');
  }
  for (const n of r.notes) { lines.push(`Note: ${n}`); lines.push(''); }
  lines.push(`Ran locally on ${s.filesScanned} files; nothing was uploaded. ${closingLine(new URL(r.more.url).searchParams.get('utm_medium'))}`);
  return lines.join('\n');
}

// GitHub workflow-command escaping: data keeps ':' and ','; property values must escape them too.
const ghData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const ghProp = (s) => ghData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/**
 * GitHub Actions annotations: one line per blocker (error) and warning (warning); info is left
 * out. `base` is the scanned folder relative to the workspace, so `file=` points at the real file
 * in a pull request's diff. Findings about something outside the project, like "(App Store
 * Connect)", carry no file.
 */
export function formatAnnotations(r, { base = '' } = {}) {
  const prefix = base && base !== '.' ? `${base.split(sep).join('/').replace(/\/+$/, '')}/` : '';
  const lines = [];
  for (const f of r.findings) {
    if (f.severity !== 'blocker' && f.severity !== 'warning') continue;
    const props = [];
    if (f.file && !f.file.startsWith('(')) {
      props.push(`file=${ghProp(prefix + f.file)}`);
      if (f.line) props.push(`line=${ghProp(f.line)}`);
    }
    props.push(`title=${ghProp(`${f.severity === 'blocker' ? 'Blocker' : 'Warning'}: ${f.id}`)}`);
    lines.push(`::${f.severity === 'blocker' ? 'error' : 'warning'} ${props.join(',')}::${ghData(`${f.what}\nFix: ${f.fix}`)}`);
  }
  return lines.join('\n');
}

/** Colour for the terminal report: NO_COLOR wins, then FORCE_COLOR (not "0"), then a TTY. */
export function useColor(isTTY, env = {}) {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '') return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  return !!isTTY;
}

function main(argv) {
  if (argv.includes('--mcp')) return serveMcp();
  if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return; }
  if (argv.includes('--version')) { console.log(VERSION); return; }
  if (argv.includes('--list-checks')) { console.log(formatChecks()); return; }
  const args = parseArgs(argv);
  if (args.error) { console.error(`${args.error}\n\n${USAGE}`); process.exitCode = 2; return; }
  let r;
  const medium = utmMedium({ mode: 'cli', env: process.env, scriptPath: process.argv[1] || '' });
  try { r = runPrecheck(args.dirs[0] || '.', { medium }); } catch (e) { console.error(e.message); process.exitCode = 2; return; }
  if (args.json) console.log(JSON.stringify(r, null, 2));
  else if (args.markdown) console.log(formatMarkdown(r));
  else if (args.annotations) { const out = formatAnnotations(r, { base: relative(process.cwd(), r.root) }); if (out) console.log(out); }
  else if (args.sarif) console.log(JSON.stringify(formatSarif(r, { base: relative(process.cwd(), r.root) }), null, 2));
  else if (args.fixPrompts) console.log(formatFixPrompts(r));
  else console.log(formatReport(r, { color: useColor(process.stdout.isTTY, process.env), star: true }));
  process.exitCode = exitCodeFor(r, args.failOn);
}

// Run as a script, also through a symlink such as npm's node_modules/.bin entry.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return import.meta.url === pathToFileURL(resolve(process.argv[1])).href; }
})();
if (isMain) main(process.argv.slice(2));
