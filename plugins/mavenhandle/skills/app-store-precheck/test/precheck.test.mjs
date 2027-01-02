// Run: node --test plugins/mavenhandle/skills/app-store-precheck/test/precheck.test.mjs (or npm test). Name the file: a folder argument fails on Node 22 and runs fixture files on Node 20.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runPrecheck, parsePlist, capacitorServerUrl, stripJsComments, handleMcpMessage, formatReport, formatMarkdown, PLAY_TARGET_API,
  utmMedium, moreInfo, closingLine, parseArgs, exitCodeFor, expoSdkMajor, VERSION, discoverApps, parseGitIndex, STAR_LINE, isSampleApp, cameraAudioOff, formatAnnotations, CHECKS, formatChecks, formatSarif, formatFixPrompts, fixPrompt, DECISION_CHECKS, METADATA_LIMITS } from '../scripts/precheck.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures');
const script = join(here, '..', 'scripts', 'precheck.mjs');
const BEFORE_DUE = new Date('2026-12-01T00:00:00Z');
const AFTER_DUE = new Date('2027-02-01T00:00:00Z');

// The CLI picks utm_medium from the environment; keep agent markers out of it.
// Colour variables are dropped too, so piped output stays plain unless a test sets them.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CODEX_') && k !== 'PRECHECK_UTM_MEDIUM' && k !== 'FORCE_COLOR' && k !== 'NO_COLOR'));
const CLOSING_CLI = closingLine('cli');

const ids = (r, severity) => r.findings.filter((f) => !severity || f.severity === severity).map((f) => f.id).sort();

// A throwaway project tree: { 'path/file': 'contents' }.
function project(tree) {
  const dir = mkdtempSync(join(tmpdir(), 'precheck-'));
  for (const [rel, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;

// --- fixtures ----------------------------------------------------------------

test('bad Capacitor wrapper: three blockers and the 2.5.19 fingerprint', () => {
  const r = runPrecheck(join(fixtures, 'capacitor-bad'), { now: AFTER_DUE });
  assert.deepEqual(r.projectTypes, ['Capacitor']);
  assert.deepEqual(r.platforms, ['ios', 'android']);
  assert.deepEqual(ids(r, 'blocker'), ['android-target-api', 'ats-arbitrary-loads', 'remote-content-loader']);
  const loader = r.findings.find((f) => f.id === 'remote-content-loader');
  assert.equal(loader.file, 'capacitor.config.json');
  assert.match(loader.what, /https:\/\/wrapper-demo\.example\.com/);
  assert.match(loader.guideline, /2\.5\.19/);
  const unused = r.findings.filter((f) => f.id === 'unused-usage-description').map((f) => f.what.split(' ')[0]).sort();
  assert.deepEqual(unused, ['NSCameraUsageDescription', 'NSLocationWhenInUseUsageDescription', 'NSMicrophoneUsageDescription']);
  assert.ok(r.findings.some((f) => f.id === 'privacy-manifest-missing' && f.severity === 'warning'));
  assert.ok(r.findings.some((f) => f.id === 'export-compliance-key-missing' && f.severity === 'info'));
  assert.equal(r.summary.blockers, 3);
});

test('clean native app: no findings once the age-rating date has passed', () => {
  const r = runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE });
  assert.deepEqual(r.projectTypes, ['Native iOS (Xcode)']);
  assert.deepEqual(r.findings, []);
});

test('age-rating reminder shows for iOS apps only before the due date', () => {
  assert.deepEqual(ids(runPrecheck(join(fixtures, 'native-clean'), { now: BEFORE_DUE })), ['asc-age-rating-questions']);
});

test('Expo app: app.json infoPlist and expo-build-properties are read', () => {
  const r = runPrecheck(join(fixtures, 'expo-app'), { now: AFTER_DUE });
  assert.deepEqual(r.projectTypes, ['Expo']);
  assert.deepEqual(ids(r), ['android-target-api', 'ats-arbitrary-loads', 'privacy-manifest-expo', 'unused-usage-description']);
  // No remote loader, so ATS stays a warning; the camera is used via expo-camera.
  assert.equal(r.findings.find((f) => f.id === 'ats-arbitrary-loads').severity, 'warning');
  assert.match(r.findings.find((f) => f.id === 'unused-usage-description').what, /^NSLocationWhenInUseUsageDescription/);
});

// --- CLI -----------------------------------------------------------------------

test('CLI: exit 1 with blockers, footer last, --json parses', () => {
  const txt = spawnSync(process.execPath, [script, join(fixtures, 'capacitor-bad')], { encoding: 'utf8', env: cleanEnv });
  assert.equal(txt.status, 1);
  const last = txt.stdout.trim().split('\n').pop();
  assert.equal(last, CLOSING_CLI);
  const all = txt.stdout.trim().split('\n');
  assert.equal(all[all.length - 2], STAR_LINE, 'star line sits just above the closing line');
  assert.equal(all.filter((l) => l === STAR_LINE).length, 1);
  assert.match(last, /^Not checked here: .*privacy labels.*Data safety.*store listing.*https:\/\/mavenhandle\.com\/\?utm_source=precheck&utm_medium=cli$/);
  assert.doesNotMatch(txt.stdout.replace(/\$\(PRODUCT_NAME\)/g, ''), /\$|price|buy|upgrade|unlock/i);
  const js = spawnSync(process.execPath, [script, join(fixtures, 'native-clean'), '--json'], { encoding: 'utf8', env: cleanEnv });
  assert.equal(js.status, 0);
  const parsed = JSON.parse(js.stdout);
  assert.equal(parsed.summary.blockers, 0);
  assert.deepEqual(parsed.more, moreInfo('cli'));
  assert.equal(parsed.more.url, 'https://mavenhandle.com/?utm_source=precheck&utm_medium=cli');
  const bad = spawnSync(process.execPath, [script, join(fixtures, 'does-not-exist')], { encoding: 'utf8', env: cleanEnv });
  assert.equal(bad.status, 2);
});

// --- rule edges -----------------------------------------------------------------

test('remote loader: TS config, comments, live-reload conditionals', () => {
  assert.deepEqual(capacitorServerUrl('capacitor.config.ts', `const config = {\n  appId: 'x',\n  // server: { url: 'https://commented.example' },\n  server: {\n    androidScheme: 'https',\n    url: 'https://app.example.com', // live site\n  },\n};`), { url: 'https://app.example.com', literal: true });
  assert.equal(capacitorServerUrl('capacitor.config.ts', `const c = { server: { androidScheme: 'https' }, plugins: { X: { url: 'https://cdn' } } }`), null);
  assert.equal(capacitorServerUrl('capacitor.config.ts', `const c = { server: process.env.LIVE ? { url: 'http://192.168.0.2:5173' } : undefined }`), null);
  assert.deepEqual(capacitorServerUrl('capacitor.config.ts', `const c = { server: { url: process.env.SERVER_URL } }`), { url: 'process.env.SERVER_URL', literal: false });
  assert.equal(capacitorServerUrl('capacitor.config.json', '{"server":{"hostname":"localhost"}}'), null);
  assert.equal(stripJsComments(`a = "http://x" // c\n/* b */ y`), `a = "http://x" \n y`);
});

test('remote loader: Cordova <content src> is a blocker', () => {
  const dir = project({ 'config.xml': '<widget id="x"><content src="https://site.example.com/app" /></widget>' });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.ok(r.findings.some((f) => f.id === 'remote-content-loader' && f.severity === 'blocker' && f.file === 'config.xml'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ATS: ignored when an overriding key is present; warning without a remote loader', () => {
  const ignored = project({ 'App/Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/><key>NSAllowsLocalNetworking</key><true/></dict>') });
  const open = project({ 'App/Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>') });
  const closed = project({ 'App/Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><false/></dict>') });
  try {
    assert.equal(runPrecheck(ignored, { now: AFTER_DUE }).findings.find((f) => f.id === 'ats-arbitrary-loads').severity, 'info');
    assert.equal(runPrecheck(open, { now: AFTER_DUE }).findings.find((f) => f.id === 'ats-arbitrary-loads').severity, 'warning');
    assert.equal(runPrecheck(closed, { now: AFTER_DUE }).findings.find((f) => f.id === 'ats-arbitrary-loads'), undefined);
  } finally { for (const d of [ignored, open, closed]) rmSync(d, { recursive: true, force: true }); }
});

test('privacy manifest: missing + required-reason API in own code is a warning; undeclared category is a warning (lowered from blocker in 1.8.4)', () => {
  const missing = project({ 'A.xcodeproj/project.pbxproj': '//', 'A/Boot.swift': 'let t = ProcessInfo.processInfo.systemUptime' });
  const undeclared = project({
    'A.xcodeproj/project.pbxproj': '//',
    'A/Disk.swift': 'let k: URLResourceKey = .volumeAvailableCapacityForImportantUsageKey',
    'A/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryUserDefaults</string></dict></array>'),
  });
  try {
    const m = runPrecheck(missing, { now: AFTER_DUE }).findings.find((f) => f.id === 'privacy-manifest-missing');
    assert.equal(m.severity, 'warning');
    assert.match(m.what, /SystemBootTime \(A\/Boot\.swift\)/);
    const u = runPrecheck(undeclared, { now: AFTER_DUE }).findings.filter((f) => f.id === 'privacy-manifest-undeclared-api');
    assert.equal(u.length, 1);
    assert.equal(u[0].severity, 'warning');
    assert.match(u[0].what, /DiskSpace/);
  } finally { for (const d of [missing, undeclared]) rmSync(d, { recursive: true, force: true }); }
});

test('Android target API: below the floor blocks, at the floor passes, kts and manifest read', () => {
  const low = project({ 'android/app/build.gradle.kts': 'android {\n  defaultConfig {\n    targetSdk = 34\n  }\n}' });
  const ok = project({ 'android/app/build.gradle': `android { defaultConfig { targetSdkVersion ${PLAY_TARGET_API.minimum} } }` });
  const manifest = project({ 'app/src/main/AndroidManifest.xml': '<manifest><uses-sdk android:targetSdkVersion="33" /></manifest>' });
  try {
    const f = runPrecheck(low).findings.find((x) => x.id === 'android-target-api');
    assert.equal(f.severity, 'blocker');
    assert.match(f.what, /hidden from new users/);
    assert.equal(runPrecheck(ok).findings.find((x) => x.id === 'android-target-api'), undefined);
    assert.ok(runPrecheck(manifest).findings.some((x) => x.id === 'android-target-api'));
  } finally { for (const d of [low, ok, manifest]) rmSync(d, { recursive: true, force: true }); }
});

test('skips node_modules and Pods', () => {
  const dir = project({
    'node_modules/evil/capacitor.config.json': '{"server":{"url":"https://x"}}',
    'node_modules/lib/android/build.gradle': 'targetSdkVersion 21',
    'ios/Pods/Thing/Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>'),
  });
  try { assert.deepEqual(runPrecheck(dir, { now: AFTER_DUE }).findings, []); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plist parser: nesting, entities, comments, empty tags, binary and malformed', () => {
  const v = parsePlist('<?xml version="1.0"?><!DOCTYPE plist><plist version="1.0"><dict><!-- c --><key>A &amp; B</key><string>x &lt;y&gt; &#65;</string><key>n</key><integer>42</integer><key>arr</key><array><true/><false/><string/></array><key>d</key><dict/></dict></plist>');
  assert.deepEqual(v, { 'A & B': 'x <y> A', n: 42, arr: [true, false, ''], d: {} });
  assert.equal(parsePlist('bplist00...'), null);
  assert.equal(parsePlist('<plist><dict><key>a</key></dict></plist>'), null);
});

// --- MCP --------------------------------------------------------------------

test('MCP handler: initialize, tools/list, tools/call, errors', () => {
  const init = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name), ['precheck_app', 'list_checks']);
  assert.ok(list.result.tools.every((t) => t.annotations.readOnlyHint === true && t.title && t.description.length > 40));
  const tool = list.result.tools[0];
  assert.equal(tool.name, 'precheck_app');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.ok(tool.title);
  const call = handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'precheck_app', arguments: { path: join(fixtures, 'capacitor-bad') } } });
  assert.equal(call.result.isError, false);
  assert.equal(call.result.structuredContent.summary.blockers, 3);
  assert.match(call.result.content[0].text, /https:\/\/mavenhandle\.com\/\?utm_source=precheck&utm_medium=mcp$/);
  assert.equal(call.result.structuredContent.more.url, 'https://mavenhandle.com/?utm_source=precheck&utm_medium=mcp');
  assert.ok(call.result.structuredContent.findings.every((f) => !f.learn_more || /utm_medium=mcp/.test(f.learn_more)));
  const missing = handleMcpMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'precheck_app', arguments: { path: '/definitely/not/here' } } });
  assert.equal(missing.result.isError, true);
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', id: 5, method: 'nope' }).error.code, -32601);
});

test('MCP over stdio: one line in, one line out', async () => {
  const child = spawn(process.execPath, [script, '--mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'precheck_app', arguments: { path: join(fixtures, 'native-clean') } } });
  child.stdin.end();
  await new Promise((res) => child.on('close', res));
  assert.deepEqual(lines.map((l) => l.id), [1, 2]);
  assert.equal(lines[1].result.structuredContent.summary.blockers, 0);
});

test('report text: no findings line and summary', () => {
  const r = runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE });
  const text = formatReport(r);
  assert.match(text, /No problems found by these checks\./);
  assert.match(text, /0 blockers, 0 warnings, 0 info\. Ran locally/);
});

// --- purpose strings (missing / default) -------------------------------------

const purpose = (r) => r.findings.filter((f) => f.id === 'missing-usage-description' || f.id === 'default-usage-description');
const expoApp = (appJson, deps, extra = {}) => project({
  'app.json': JSON.stringify({ expo: { name: 'x', slug: 'x', ios: { bundleIdentifier: 'x.y', config: { usesNonExemptEncryption: false }, ...(appJson.ios || {}) }, ...(appJson.plugins ? { plugins: appJson.plugins } : {}) } }),
  'package.json': JSON.stringify({ dependencies: { expo: '~54.0.0', 'react-native': '0.81.0', ...deps } }),
  ...extra,
});

test('Expo app using expo-camera with no camera string: default-string warning, not a blocker', () => {
  const r = runPrecheck(join(fixtures, 'expo-camera-default'), { now: AFTER_DUE });
  assert.equal(r.summary.blockers, 0);
  const d = r.findings.find((f) => f.id === 'default-usage-description');
  assert.equal(d.severity, 'warning');
  assert.match(d.what, /^expo-camera is installed .*NSCameraUsageDescription.*applied automatically.*Allow \$\(PRODUCT_NAME\) to access your camera/);
  assert.match(d.fix, /"cameraPermission"/);
  assert.match(d.fix, /"microphonePermission": false/);
  assert.equal(r.findings.find((f) => f.id === 'missing-usage-description'), undefined);
  const pm = r.findings.find((f) => f.id === 'privacy-manifest-expo');
  assert.equal(pm.severity, 'info'); // SDK 51 aggregates library manifests
  assert.match(pm.what, /async-storage \(FileTimestamp\)/);
});

test('Expo managed: a module whose plugin is not applied and no string is a blocker', () => {
  const dir = expoApp({}, { 'expo-audio': '~1.0.0' });
  try {
    const f = purpose(runPrecheck(dir, { now: AFTER_DUE }));
    assert.equal(f.length, 1);
    assert.equal(f[0].id, 'missing-usage-description');
    assert.equal(f[0].severity, 'blocker');
    assert.match(f[0].what, /^expo-audio needs NSMicrophoneUsageDescription/);
    assert.match(f[0].why, /ITMS-90683/);
    assert.match(f[0].fix, /\["expo-audio", \{ "microphonePermission": "\.\.\." \}\]/);
    assert.match(f[0].ref, /nsmicrophoneusagedescription$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Expo managed: listed plugin, plugin option, infoPlist key, option false, app.config.js', () => {
  const listed = expoApp({ plugins: ['expo-audio'] }, { 'expo-audio': '~1.0.0' });
  const option = expoApp({ plugins: [['expo-audio', { microphonePermission: 'Record voice notes.' }]] }, { 'expo-audio': '~1.0.0' });
  const plistKey = expoApp({ ios: { infoPlist: { NSMicrophoneUsageDescription: 'Record voice notes.' } } }, { 'expo-audio': '~1.0.0' });
  const removed = expoApp({ plugins: [['expo-camera', { cameraPermission: false }]] }, { 'expo-camera': '~17.0.0' });
  const dynamic = expoApp({}, { 'expo-audio': '~1.0.0' }, { 'app.config.js': 'export default ({ config }) => config;' });
  try {
    assert.deepEqual(purpose(runPrecheck(listed, { now: AFTER_DUE })).map((f) => [f.id, f.severity]), [['default-usage-description', 'warning']]);
    assert.deepEqual(purpose(runPrecheck(option, { now: AFTER_DUE })), []);
    assert.deepEqual(purpose(runPrecheck(plistKey, { now: AFTER_DUE })), []);
    assert.deepEqual(purpose(runPrecheck(removed, { now: AFTER_DUE })), []);
    assert.deepEqual(purpose(runPrecheck(dynamic, { now: AFTER_DUE })).map((f) => [f.id, f.severity]), [['missing-usage-description', 'warning']]);
  } finally { for (const d of [listed, option, plistKey, removed, dynamic]) rmSync(d, { recursive: true, force: true }); }
});

test('committed ios/ project: Info.plist is the source, a missing key blocks', () => {
  const tree = (plistBody) => ({
    'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0', 'react-native-vision-camera': '^4.7.0' } }),
    'ios/App.xcodeproj/project.pbxproj': '//',
    'ios/App/Info.plist': plist(plistBody),
  });
  const missing = project(tree('<key>CFBundleName</key><string>A</string>'));
  const ok = project(tree('<key>NSCameraUsageDescription</key><string>Scan receipts.</string>'));
  try {
    const f = purpose(runPrecheck(missing, { now: AFTER_DUE }));
    assert.deepEqual(f.map((x) => [x.id, x.severity, x.file]), [['missing-usage-description', 'blocker', 'ios/App/Info.plist']]);
    assert.deepEqual(purpose(runPrecheck(ok, { now: AFTER_DUE })), []);
  } finally { for (const d of [missing, ok]) rmSync(d, { recursive: true, force: true }); }
});

test('Capacitor camera: each documented key is checked; no ios/ yet means no finding', () => {
  const pkg = JSON.stringify({ dependencies: { '@capacitor/core': '^7.0.0', '@capacitor/ios': '^7.0.0', '@capacitor/camera': '^7.0.0' } });
  const withIos = project({
    'package.json': pkg,
    'capacitor.config.json': '{"appId":"x.y","webDir":"dist"}',
    'ios/App/App.xcodeproj/project.pbxproj': '//',
    'ios/App/App/Info.plist': plist('<key>NSCameraUsageDescription</key><string>Scan</string><key>NSPhotoLibraryUsageDescription</key><string>Pick</string>'),
  });
  const noIos = project({ 'package.json': pkg, 'capacitor.config.json': '{"appId":"x.y","webDir":"dist"}' });
  try {
    const f = purpose(runPrecheck(withIos, { now: AFTER_DUE }));
    assert.equal(f.length, 1);
    assert.match(f[0].what, /^@capacitor\/camera needs NSPhotoLibraryAddUsageDescription/);
    assert.match(f[0].fix, /npx cap sync/);
    assert.deepEqual(purpose(runPrecheck(noIos, { now: AFTER_DUE })), []);
  } finally { for (const d of [withIos, noIos]) rmSync(d, { recursive: true, force: true }); }
});

test('Flutter image_picker: missing camera string in Runner/Info.plist blocks', () => {
  const dir = project({
    'pubspec.yaml': 'name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n  image_picker: ^1.1.0\nflutter:\n  uses-material-design: true\n',
    'ios/Runner.xcodeproj/project.pbxproj': '//',
    'ios/Runner/Info.plist': plist('<key>NSPhotoLibraryUsageDescription</key><string>Pick a photo.</string>'),
  });
  try {
    const f = purpose(runPrecheck(dir, { now: AFTER_DUE }));
    assert.deepEqual(f.map((x) => [x.severity, x.what.split(',')[0]]), [['blocker', 'image_picker needs NSCameraUsageDescription']]);
    assert.match(f[0].fix, /ios\/Runner\/Info\.plist/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('native Swift asking for location without the key blocks; the clean fixture stays clean', () => {
  const dir = project({
    'A.xcodeproj/project.pbxproj': 'INFOPLIST_KEY_CFBundleDisplayName = A;',
    'A/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'A/Where.swift': 'import CoreLocation\nlet m = CLLocationManager()\nfunc ask() { m.requestWhenInUseAuthorization() }',
  });
  try {
    const f = purpose(runPrecheck(dir, { now: AFTER_DUE }));
    assert.deepEqual(f.map((x) => [x.severity, x.what]), [['blocker', 'A/Where.swift needs NSLocationWhenInUseUsageDescription, but no Info.plist declares it.']]);
    assert.deepEqual(purpose(runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE })), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Expo privacy manifest: warning before SDK 51 when a dependency uses a required-reason API', () => {
  const old = project({
    'app.json': JSON.stringify({ expo: { name: 'x', ios: { bundleIdentifier: 'x.y' } } }),
    'package.json': JSON.stringify({ dependencies: { expo: '~50.0.0', 'expo-file-system': '~16.0.0' } }),
  });
  const set = project({
    'app.json': JSON.stringify({ expo: { name: 'x', ios: { bundleIdentifier: 'x.y', privacyManifests: { NSPrivacyAccessedAPITypes: [] } } } }),
    'package.json': JSON.stringify({ dependencies: { expo: '~50.0.0', 'expo-file-system': '~16.0.0' } }),
  });
  try {
    const f = runPrecheck(old, { now: AFTER_DUE }).findings.find((x) => x.id === 'privacy-manifest-expo');
    assert.equal(f.severity, 'warning');
    assert.match(f.what, /expo-file-system \(FileTimestamp, DiskSpace\)/);
    assert.equal(runPrecheck(set, { now: AFTER_DUE }).findings.find((x) => x.id === 'privacy-manifest-expo'), undefined);
  } finally { for (const d of [old, set]) rmSync(d, { recursive: true, force: true }); }
  assert.equal(expoSdkMajor('~51.0.28'), 51);
  assert.equal(expoSdkMajor('^50.0.0'), 50);
  assert.equal(expoSdkMajor('latest'), null);
});

// --- links, CLI options ----------------------------------------------------------

test('utm_medium: cli by default, mcp, skill only for an agent running the skill copy, forced value', () => {
  assert.equal(utmMedium({ env: {} }), 'cli');
  assert.equal(utmMedium({ mode: 'mcp', env: { CLAUDECODE: '1' } }), 'mcp');
  assert.equal(utmMedium({ env: { CLAUDECODE: '1' }, scriptPath: '/x/.claude/skills/app-store-precheck/scripts/precheck.mjs' }), 'skill');
  assert.equal(utmMedium({ env: { CODEX_SANDBOX: 'seatbelt' }, scriptPath: '/x/skills/app-store-precheck/scripts/precheck.mjs' }), 'skill');
  assert.equal(utmMedium({ env: { CLAUDECODE: '1' }, scriptPath: '/tmp/precheck.mjs' }), 'cli');
  assert.equal(utmMedium({ env: {}, scriptPath: '/x/skills/app-store-precheck/scripts/precheck.mjs' }), 'cli');
  assert.equal(utmMedium({ env: { PRECHECK_UTM_MEDIUM: 'action' } }), 'action');
  assert.equal(utmMedium({ env: { CLAUDECODE: '1' }, scriptPath: '/p/node_modules/@mavenhandle/app-store-precheck/plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs' }), 'cli');
  assert.equal(utmMedium({ env: { PRECHECK_UTM_MEDIUM: 'evil&x=1' } }), 'cli');
});

test('learn_more: only mavenhandle.com pages from the checked list, tagged with the medium', () => {
  const r = runPrecheck(join(fixtures, 'capacitor-bad'), { now: BEFORE_DUE, medium: 'action' });
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) {
    assert.ok(f.learn_more, f.id);
    const u = new URL(f.learn_more);
    assert.equal(u.origin, 'https://mavenhandle.com');
    assert.equal(u.searchParams.get('utm_medium'), 'action');
    assert.equal(u.searchParams.get('utm_content'), f.id);
  }
});

test('--fail-on and --markdown', () => {
  assert.deepEqual(parseArgs(['app', '--fail-on', 'warning']).failOn, 'warning');
  assert.deepEqual(parseArgs(['--fail-on=never']).failOn, 'never');
  assert.match(parseArgs(['--fail-on', 'nope']).error, /must be one of/);
  assert.match(parseArgs(['--json', '--markdown']).error, /only one of/);
  const warnOnly = { summary: { blockers: 0, warnings: 2, info: 1 } };
  assert.equal(exitCodeFor(warnOnly, 'blocker'), 0);
  assert.equal(exitCodeFor(warnOnly, 'warning'), 1);
  assert.equal(exitCodeFor({ summary: { blockers: 3, warnings: 0 } }, 'never'), 0);
  const run = (args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...cleanEnv, PRECHECK_UTM_MEDIUM: 'action' } });
  const md = run([join(fixtures, 'capacitor-bad'), '--markdown', '--fail-on', 'never']);
  assert.equal(md.status, 0);
  assert.match(md.stdout, /^## App Store \/ Google Play pre-check/);
  assert.match(md.stdout, /\| Blocker \| `remote-content-loader` \| `capacitor\.config\.json` \|/);
  assert.match(md.stdout.trim().split('\n').pop(), /utm_medium=action$/);
  assert.equal(run([join(fixtures, 'expo-camera-default'), '--fail-on', 'warning']).status, 1);
  assert.equal(run([join(fixtures, 'expo-camera-default')]).status, 0);
  assert.equal(run(['--fail-on', 'sometimes']).status, 2);
  // Runs through a symlink too (npm's node_modules/.bin entry).
  const linkDir = mkdtempSync(join(tmpdir(), 'precheck-bin-'));
  try {
    symlinkSync(script, join(linkDir, 'app-store-precheck'));
    const viaLink = spawnSync(process.execPath, [join(linkDir, 'app-store-precheck'), '--version'], { encoding: 'utf8' });
    assert.equal(viaLink.stdout.trim(), VERSION);
  } finally { rmSync(linkDir, { recursive: true, force: true }); }
  assert.match(formatMarkdown(runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE })), /No problems found/);
});

test('versions agree: script, package.json, server.json, both plugin.json', () => {
  const root = join(here, '..', '..', '..', '..', '..');
  const read = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
  const pkg = read('package.json');
  const server = read('server.json');
  assert.equal(pkg.version, VERSION);
  assert.equal(server.version, VERSION);
  assert.equal(server.packages[0].version, VERSION);
  assert.equal(server.packages[0].identifier, pkg.name);
  assert.equal(server.name, pkg.mcpName);
  assert.equal(read('plugins/mavenhandle/.claude-plugin/plugin.json').version, VERSION);
  assert.equal(read('plugins/mavenhandle/.codex-plugin/plugin.json').version, VERSION);
  assert.equal(join(root, pkg.bin['app-store-precheck']), script);
});

// --- monorepos -------------------------------------------------------------------

test('monorepo root: finds the mobile app, skips the server, packages, fixtures and tests', () => {
  const r = runPrecheck(join(fixtures, 'monorepo'), { now: AFTER_DUE });
  assert.deepEqual(r.apps.map((a) => [a.path, a.projectTypes]), [['apps/mobile', ['React Native']]]);
  assert.deepEqual(r.findings.map((f) => [f.severity, f.id, f.file, f.line]).sort(), [
    ['blocker', 'android-exported-missing', 'apps/mobile/android/app/src/main/AndroidManifest.xml', 19],
    ['warning', 'external-payments-without-iap', 'apps/mobile/package.json', undefined],
    ['warning', 'ipad-orientations', 'apps/mobile/ios/Mobile/Info.plist', undefined],
    ['warning', 'play-restricted-permission', 'apps/mobile/android/app/src/main/AndroidManifest.xml', 5],
    ['warning', 'third-party-login-without-alternative', 'apps/mobile/package.json', undefined],
  ]);
  assert.ok(r.findings.every((f) => f.app === 'apps/mobile'));
  // Noise that must not fire: the test file's ATT call, the e2e manifest, the
  // debug manifest, debug.keystore, singleTask, the commented and removed
  // permissions, the server's stripe/passport, Face ID used via react-native-keychain.
  const text = JSON.stringify(r.findings);
  assert.doesNotMatch(text, /DebugOnlyActivity|READ_CALL_LOG|MANAGE_EXTERNAL_STORAGE|QUERY_ALL_PACKAGES|debug\.keystore|singleTask|NSUserTracking|NSFaceID|old\.example|passport/);
  const out = formatReport(r);
  assert.match(out, /^Found 1 app:\n {2}apps\/mobile {2}React Native \(ios, android\): 1 blocker, 4 warnings, 0 info$/m);
  assert.match(out, /AndroidManifest\.xml:19\n/);
  const md = formatMarkdown(r);
  assert.match(md, /^- `apps\/mobile` React Native \(ios, android\): 1 blocker, 4 warnings, 0 info$/m);
  assert.match(md, /^### apps\/mobile$/m);
});

test('monorepo: each app is checked on its own and labelled by path', () => {
  const dir = project({
    'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }),
    'apps/shop/app.json': JSON.stringify({ expo: { name: 'shop', ios: { bundleIdentifier: 'com.example.shop', config: { usesNonExemptEncryption: false } }, android: { permissions: ['android.permission.READ_SMS'] } } }),
    'apps/shop/package.json': JSON.stringify({ dependencies: { expo: '~54.0.0', 'react-native': '0.81.0' } }),
    'apps/notes/pubspec.yaml': 'name: notes\ndependencies:\n  flutter:\n    sdk: flutter\n  google_sign_in: ^7.0.0\ndev_dependencies:\n  flutter_stripe: ^11.0.0\nflutter:\n  uses-material-design: true\n',
    'apps/notes/lib/main.dart': 'void main() {}',
    'apps/notes/ios/Runner.xcodeproj/project.pbxproj': '//',
    'apps/notes/ios/Runner/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/>'),
    'apps/notes/ios/Runner/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'apps/api/package.json': JSON.stringify({ dependencies: { express: '5.0.0' } }),
  });
  try {
    assert.deepEqual(discoverApps(dir, ['apps/shop/app.json', 'apps/notes/pubspec.yaml', 'apps/notes/lib/main.dart'], []), ['apps/notes', 'apps/shop']);
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.deepEqual(r.apps.map((a) => a.path), ['apps/notes', 'apps/shop']);
    const got = r.findings.filter((f) => f.id !== 'privacy-manifest-expo').map((f) => [f.app, f.id, f.file]).sort();
    assert.deepEqual(got, [
      ['apps/notes', 'third-party-login-without-alternative', 'apps/notes/pubspec.yaml'],
      ['apps/shop', 'play-restricted-permission', 'apps/shop/app.json'],
    ]);
    assert.match(r.findings.find((f) => f.id === 'play-restricted-permission').what, /^app\.json android\.permissions requests READ_SMS/);
    assert.match(formatReport(r), /^Found 2 apps:$/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a single app folder keeps the flat report; a macOS-only project is not an app', () => {
  const r = runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE });
  assert.deepEqual(r.apps.map((a) => a.path), ['.']);
  assert.match(formatReport(r), /^Detected: Native iOS \(Xcode\) \(ios\)$/m);
  const mac = project({ 'Mac/Mac.xcodeproj/project.pbxproj': 'buildSettings = {\n SDKROOT = macosx;\n};', 'mobile/app.json': JSON.stringify({ expo: { name: 'm' } }) });
  try { assert.deepEqual(runPrecheck(mac, { now: AFTER_DUE }).apps.map((a) => a.path), ['mobile']); } finally { rmSync(mac, { recursive: true, force: true }); }
});

test('evidence never comes from tests, fixtures, seeds or a nested server workspace', () => {
  const tree = (extra) => project({
    'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0' } }),
    'ios/App.xcodeproj/project.pbxproj': '//',
    'ios/App/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/><key>NSContactsUsageDescription</key><string>Find friends.</string>'),
    'ios/App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    ...extra,
  });
  const noise = tree({
    'src/__tests__/contacts.test.ts': 'CNContactStore',
    'seed/contacts.ts': 'CNContactStore',
    'src/contacts.spec.ts': 'CNContactStore',
    'server/package.json': JSON.stringify({ dependencies: { 'react-native-contacts': '1.0.0' } }),
    'server/lib/x.ts': 'CNContactStore',
  });
  const real = tree({ 'ios/App/Friends.swift': 'import Contacts\nlet s = CNContactStore()' });
  try {
    assert.deepEqual(ids(runPrecheck(noise, { now: AFTER_DUE })), ['unused-usage-description']);
    assert.deepEqual(ids(runPrecheck(real, { now: AFTER_DUE })), []);
  } finally { for (const d of [noise, real]) rmSync(d, { recursive: true, force: true }); }
});

// --- Android ------------------------------------------------------------------------

const androidApp = (manifest, gradle = 'android { defaultConfig { targetSdkVersion 36 } }', extra = {}) => project({
  'android/settings.gradle': "include ':app'",
  'android/app/build.gradle': gradle,
  'android/app/src/main/AndroidManifest.xml': manifest,
  ...extra,
});
const manifestWith = (body, perms = '') => `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">\n${perms}\n<application>\n${body}\n</application>\n</manifest>\n`;

test('android:exported: intent-filter without it blocks; explicit, no filter, removed or debug-only do not', () => {
  const bad = androidApp(manifestWith('<activity android:name=".Main">\n  <intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter>\n</activity>\n<service android:name=".Push"><intent-filter><action android:name="x.PUSH" /></intent-filter></service>'));
  const ok = androidApp(manifestWith('<activity android:name=".Main" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter></activity>\n<activity android:name=".Plain" />\n<receiver android:name=".Gone" tools:node="remove"><intent-filter><action android:name="x" /></intent-filter></receiver>\n<!-- <service android:name=".Old"><intent-filter><action android:name="y" /></intent-filter></service> -->'),
    undefined, { 'android/app/src/debug/AndroidManifest.xml': manifestWith('<activity android:name=".Dbg"><intent-filter><action android:name="d" /></intent-filter></activity>') });
  const old = androidApp(manifestWith('<activity android:name=".Main"><intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter></activity>'), 'android { defaultConfig { targetSdkVersion 29 } }');
  try {
    const f = runPrecheck(bad, { now: AFTER_DUE }).findings.filter((x) => x.id === 'android-exported-missing');
    assert.deepEqual(f.map((x) => [x.severity, x.line]), [['blocker', 4], ['blocker', 7]]);
    assert.match(f[0].what, /<activity android:name="\.Main">/);
    assert.match(f[1].what, /<service android:name="\.Push">/);
    assert.deepEqual(runPrecheck(ok, { now: AFTER_DUE }).findings.filter((x) => x.id === 'android-exported-missing'), []);
    assert.equal(runPrecheck(old, { now: AFTER_DUE }).findings.find((x) => x.id === 'android-exported-missing').severity, 'warning');
  } finally { for (const d of [bad, ok, old]) rmSync(d, { recursive: true, force: true }); }
});

test('Play restricted permissions: grouped per declaration form, tools:node="remove" and comments respected', () => {
  const perms = [
    'READ_SMS', 'RECEIVE_SMS', 'READ_CALL_LOG', 'MANAGE_EXTERNAL_STORAGE', 'QUERY_ALL_PACKAGES', 'REQUEST_INSTALL_PACKAGES',
    'ACCESS_BACKGROUND_LOCATION', 'USE_EXACT_ALARM', 'USE_FULL_SCREEN_INTENT', 'FOREGROUND_SERVICE_LOCATION', 'READ_MEDIA_IMAGES',
  ].map((p) => `<uses-permission android:name="android.permission.${p}" />`).join('\n');
  const all = androidApp(manifestWith('', perms));
  const benign = androidApp(manifestWith('', [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
    '<uses-permission android:name="android.permission.READ_MEDIA_VISUAL_USER_SELECTED" />',
    '<uses-permission android:name="android.permission.READ_SMS" tools:node="remove" />',
    '<!-- <uses-permission android:name="android.permission.READ_CALL_LOG" /> -->',
  ].join('\n')));
  const removedElsewhere = androidApp(manifestWith('', '<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />'), undefined, {
    'android/lib/src/main/AndroidManifest.xml': manifestWith('', '<uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" tools:node="remove" />'),
  });
  try {
    const f = runPrecheck(all, { now: AFTER_DUE }).findings.filter((x) => x.id === 'play-restricted-permission');
    assert.equal(f.length, 9);
    assert.ok(f.every((x) => x.severity === 'warning' && /support\.google\.com\/googleplay/.test(x.ref)));
    assert.match(f.find((x) => /READ_SMS/.test(x.what)).what, /READ_SMS, RECEIVE_SMS, READ_CALL_LOG/);
    assert.ok(f.some((x) => /FOREGROUND_SERVICE_LOCATION/.test(x.what) && /foreground service declaration/.test(x.fix)));
    assert.ok(f.some((x) => /READ_MEDIA_IMAGES/.test(x.what) && /Photo and video/.test(x.fix)));
    assert.deepEqual(runPrecheck(benign, { now: AFTER_DUE }).findings.filter((x) => x.id === 'play-restricted-permission'), []);
    assert.deepEqual(runPrecheck(removedElsewhere, { now: AFTER_DUE }).findings.filter((x) => x.id === 'play-restricted-permission'), []);
  } finally { for (const d of [all, benign, removedElsewhere]) rmSync(d, { recursive: true, force: true }); }
});

// --- iOS ------------------------------------------------------------------------------

const iosApp = (infoBody, settings, extra = {}) => project({
  'ios/App.xcodeproj/project.pbxproj': `{\n\tbuildSettings = {\n${settings}\n\t};\n}`,
  'ios/App/Info.plist': plist(`<key>ITSAppUsesNonExemptEncryption</key><false/>${infoBody}`),
  'ios/App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
  ...extra,
});
const ALL4 = '<array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationPortraitUpsideDown</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>';
const PORTRAIT = '<array><string>UIInterfaceOrientationPortrait</string></array>';

test('iPad orientations: iPad target missing some is a warning; full screen is info; iPhone-only or all four is fine', () => {
  const ipad = '\t\tINFOPLIST_FILE = App/Info.plist;\n\t\tTARGETED_DEVICE_FAMILY = "1,2";';
  const iphone = '\t\tINFOPLIST_FILE = App/Info.plist;\n\t\tTARGETED_DEVICE_FAMILY = 1;';
  const cases = {
    missing: iosApp(`<key>UISupportedInterfaceOrientations</key>${PORTRAIT}`, ipad),
    fullScreen: iosApp(`<key>UISupportedInterfaceOrientations~ipad</key>${PORTRAIT}<key>UIRequiresFullScreen</key><true/>`, ipad),
    allFour: iosApp(`<key>UISupportedInterfaceOrientations</key>${PORTRAIT}<key>UISupportedInterfaceOrientations~ipad</key>${ALL4}`, ipad),
    iphoneOnly: iosApp(`<key>UISupportedInterfaceOrientations</key>${PORTRAIT}`, iphone),
    generated: iosApp('', '\t\tGENERATE_INFOPLIST_FILE = YES;\n\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft";\n\t\tTARGETED_DEVICE_FAMILY = "1,2";'),
    testTarget: iosApp(`<key>UISupportedInterfaceOrientations</key>${PORTRAIT}`, `${ipad}\n\t\tTEST_HOST = "$(BUILT_PRODUCTS_DIR)/App.app/App";`),
  };
  try {
    const sev = (d) => runPrecheck(d, { now: AFTER_DUE }).findings.filter((f) => f.id === 'ipad-orientations').map((f) => f.severity);
    assert.deepEqual(sev(cases.missing), ['warning']);
    assert.deepEqual(sev(cases.fullScreen), ['info']);
    assert.deepEqual(sev(cases.allFour), []);
    assert.deepEqual(sev(cases.iphoneOnly), []);
    assert.deepEqual(sev(cases.generated), ['warning']);
    assert.deepEqual(sev(cases.testTarget), []);
    assert.match(runPrecheck(cases.missing, { now: AFTER_DUE }).findings[0].ref, /tn3192/);
  } finally { for (const d of Object.values(cases)) rmSync(d, { recursive: true, force: true }); }
});

const rnApp = (deps, extra = {}, info = '') => project({
  'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0', ...deps }, devDependencies: extra.dev || {} }),
  'ios/App.xcodeproj/project.pbxproj': '//',
  'ios/App/Info.plist': plist(`<key>ITSAppUsesNonExemptEncryption</key><false/>${info}`),
  'ios/App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
  ...(extra.files || {}),
});

test('4.8: social login without an equivalent option warns; Sign in with Apple in any form silences it', () => {
  const g = { '@react-native-google-signin/google-signin': '^16.0.0' };
  const cases = {
    google: rnApp(g),
    withLib: rnApp({ ...g, '@invertase/react-native-apple-authentication': '^2.5.0' }),
    withEntitlement: rnApp(g, { files: { 'ios/App/App.entitlements': plist('<key>com.apple.developer.applesignin</key><array><string>Default</string></array>') } }),
    withFirebaseApple: rnApp(g, { files: { 'src/auth.ts': 'const p = new OAuthProvider("apple.com");' } }),
    devOnly: rnApp({}, { dev: g }),
    fbEventsOnly: rnApp({ 'react-native-fbsdk-next': '^13.0.0' }, { files: { 'src/a.ts': "import { AppEventsLogger } from 'react-native-fbsdk-next';" } }),
    fbLogin: rnApp({ 'react-native-fbsdk-next': '^13.0.0' }, { files: { 'src/a.ts': "import { LoginManager } from 'react-native-fbsdk-next';" } }),
    authSessionGoogle: rnApp({ 'expo-auth-session': '^6.0.0' }, { files: { 'src/a.ts': "import * as Google from 'expo-auth-session/providers/google';" } }),
    authSessionGeneric: rnApp({ 'expo-auth-session': '^6.0.0' }, { files: { 'src/a.ts': "import { useAuthRequest } from 'expo-auth-session';" } }),
  };
  try {
    const fired = Object.fromEntries(Object.entries(cases).map(([k, d]) => [k, runPrecheck(d, { now: AFTER_DUE }).findings.filter((f) => f.id === 'third-party-login-without-alternative').map((f) => f.severity)]));
    assert.deepEqual(fired, { google: ['warning'], withLib: [], withEntitlement: [], withFirebaseApple: [], devOnly: [], fbEventsOnly: [], fbLogin: ['warning'], authSessionGoogle: ['warning'], authSessionGeneric: [] });
    const f = runPrecheck(cases.google, { now: AFTER_DUE }).findings.find((x) => x.id === 'third-party-login-without-alternative');
    assert.match(f.why, /Not required when/);
    assert.match(f.guideline, /4\.8/);
  } finally { for (const d of Object.values(cases)) rmSync(d, { recursive: true, force: true }); }
});

test('ATT: an ads SDK without the string is info; an ATT library without it blocks; the string silences both', () => {
  const ads = rnApp({ 'react-native-google-mobile-ads': '^15.0.0' });
  const adsOk = rnApp({ 'react-native-google-mobile-ads': '^15.0.0' }, {}, '<key>NSUserTrackingUsageDescription</key><string>Show ads that match your interests.</string>');
  const att = rnApp({ 'react-native-tracking-transparency': '^0.1.2' });
  try {
    assert.deepEqual(runPrecheck(ads, { now: AFTER_DUE }).findings.filter((f) => /tracking|usage/.test(f.id)).map((f) => [f.id, f.severity]), [['tracking-sdk-without-att', 'info']]);
    assert.deepEqual(runPrecheck(adsOk, { now: AFTER_DUE }).findings.filter((f) => /tracking|usage/.test(f.id)), []);
    const f = runPrecheck(att, { now: AFTER_DUE }).findings.filter((x) => /tracking|usage/.test(x.id));
    assert.deepEqual(f.map((x) => [x.id, x.severity]), [['missing-usage-description', 'blocker']]);
    assert.match(f[0].why, /Your app crashes/);
  } finally { for (const d of [ads, adsOk, att]) rmSync(d, { recursive: true, force: true }); }
});

test('3.1.1: a payment SDK without IAP warns; any IAP library or StoreKit code silences it', () => {
  const stripe = { '@stripe/stripe-react-native': '^0.50.0' };
  const cases = {
    stripe: rnApp(stripe),
    withIap: rnApp({ ...stripe, 'react-native-iap': '^14.0.0' }),
    withRevenueCat: rnApp({ ...stripe, 'react-native-purchases': '^9.0.0' }),
    withStoreKit: rnApp(stripe, { files: { 'ios/App/Store.swift': 'import StoreKit\n' } }),
    serverStripe: rnApp({ stripe: '^17.0.0' }),
  };
  try {
    const fired = Object.fromEntries(Object.entries(cases).map(([k, d]) => [k, runPrecheck(d, { now: AFTER_DUE }).findings.filter((f) => f.id === 'external-payments-without-iap').length]));
    assert.deepEqual(fired, { stripe: 1, withIap: 0, withRevenueCat: 0, withStoreKit: 0, serverStripe: 0 });
    assert.match(runPrecheck(cases.stripe, { now: AFTER_DUE }).findings.find((f) => f.id === 'external-payments-without-iap').why, /3\.1\.3\(e\).*physical goods/);
  } finally { for (const d of Object.values(cases)) rmSync(d, { recursive: true, force: true }); }
});

test('Face ID: biometric libraries need the key (blocker); keychain counts as evidence, never as need', () => {
  const bio = rnApp({ 'react-native-biometrics': '^3.0.0' });
  const bioOk = rnApp({ 'react-native-biometrics': '^3.0.0' }, {}, '<key>NSFaceIDUsageDescription</key><string>Unlock with Face ID.</string>');
  const keychain = rnApp({ 'react-native-keychain': '^10.0.0' });
  const keychainKey = rnApp({ 'react-native-keychain': '^10.0.0' }, {}, '<key>NSFaceIDUsageDescription</key><string>Unlock with Face ID.</string>');
  const flutter = project({
    'pubspec.yaml': 'name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n  local_auth: ^3.0.0\nflutter:\n  uses-material-design: true\n',
    'ios/Runner.xcodeproj/project.pbxproj': '//',
    'ios/Runner/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/>'),
    'ios/Runner/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
  });
  const expoDefault = expoApp({}, { 'expo-local-authentication': '~17.0.0' });
  try {
    const f = purpose(runPrecheck(bio, { now: AFTER_DUE }));
    assert.deepEqual(f.map((x) => [x.severity, x.what.split(',')[0]]), [['blocker', 'react-native-biometrics needs NSFaceIDUsageDescription']]);
    assert.match(f[0].why, /authorization requests may fail/);
    assert.deepEqual(purpose(runPrecheck(bioOk, { now: AFTER_DUE })), []);
    assert.deepEqual(purpose(runPrecheck(keychain, { now: AFTER_DUE })), []);
    assert.deepEqual(runPrecheck(keychainKey, { now: AFTER_DUE }).findings.filter((x) => x.id === 'unused-usage-description'), []);
    assert.deepEqual(purpose(runPrecheck(flutter, { now: AFTER_DUE })).map((x) => x.severity), ['blocker']);
    const d = purpose(runPrecheck(expoDefault, { now: AFTER_DUE }));
    assert.deepEqual(d.map((x) => [x.id, x.severity]), [['default-usage-description', 'warning']]);
    assert.match(d[0].fix, /"faceIDPermission"/);
  } finally { for (const x of [bio, bioOk, keychain, keychainKey, flutter, expoDefault]) rmSync(x, { recursive: true, force: true }); }
});

// --- signing material --------------------------------------------------------------------

const hasGit = spawnSync('git', ['--version']).status === 0;

test('signing material: committed files warn, untracked are ignored, debug.keystore and client configs never count', { skip: !hasGit }, () => {
  const SECRET_MARK = 'not-a-real-secret-value';
  const dir = project({
    'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0' } }),
    'android/settings.gradle': "include ':app'",
    'android/app/build.gradle': `android { defaultConfig { targetSdkVersion 36 }\n signingConfigs { debug { storePassword 'android'\n keyPassword 'android' }\n release { storePassword keystoreProperties['storePassword']\n keyPassword System.getenv("KEY_PW") } } }`,
    'android/app/debug.keystore': 'placeholder',
    'android/app/release.jks': 'placeholder',
    'android/gradle.properties': `org.gradle.jvmargs=-Xmx2048m\nMYAPP_UPLOAD_STORE_PASSWORD=${SECRET_MARK}\n`,
    'android/app/google-services.json': JSON.stringify({ project_info: { project_id: 'example' }, client: [] }),
    'ios/App/GoogleService-Info.plist': plist('<key>API_KEY</key><string>client-config</string>'),
    'deploy/play-service-account.json': JSON.stringify({ type: 'service_account', private_key: `-----BEGIN PRIV` + `ATE KEY-----\n${SECRET_MARK}\n-----END PRIVATE KEY-----\n` }),
    'ios/AuthKey_ABC123.p8': 'placeholder',
  });
  try {
    const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    git('add', 'package.json', 'android', 'deploy', 'ios/App');
    const r = runPrecheck(dir, { now: AFTER_DUE });
    const f = r.findings.filter((x) => x.id === 'signing-material-committed');
    assert.equal(f.length, 1);
    assert.equal(f[0].severity, 'warning');
    assert.match(f[0].what, /^Committed to git: /);
    for (const want of ['android/app/release.jks', 'android/gradle.properties (signing passwords in gradle.properties (MYAPP_UPLOAD_STORE_PASSWORD))', 'deploy/play-service-account.json']) assert.ok(f[0].what.includes(want), want);
    // Not tracked, so not reported; debug.keystore, 'android' and client configs never.
    assert.doesNotMatch(f[0].what, /\.p8|debug\.keystore|build\.gradle|google-services|GoogleService-Info/);
    assert.doesNotMatch(JSON.stringify(r) + formatReport(r) + formatMarkdown(r), new RegExp(SECRET_MARK));
    assert.match(f[0].fix, /rotate/);
    // Without git the same files are only mentioned as present.
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    const nogit = runPrecheck(dir, { now: AFTER_DUE }).findings.find((x) => x.id === 'signing-material-committed');
    assert.equal(nogit.severity, 'info');
    assert.match(nogit.what, /^In the project folder: .*\.p8/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('git index parser: versions 2 and 4 agree with git ls-files', { skip: !hasGit }, () => {
  // A long path followed by a short one makes v4's prefix-strip count need a multi-byte varint.
  const dir = project({ 'a.txt': '1', 'dir/b.txt': '2', 'dir/sub/c.txt': '3', [`${'d'.repeat(90)}/${'e'.repeat(90)}/f.txt`]: '4', 'z.txt': '5' });
  try {
    const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    git('add', '.');
    const want = git('ls-files').stdout.trim().split('\n');
    assert.deepEqual(parseGitIndex(readFileSync(join(dir, '.git', 'index'))), want);
    git('update-index', '--index-version', '4');
    assert.deepEqual(parseGitIndex(readFileSync(join(dir, '.git', 'index'))), want);
    assert.equal(parseGitIndex(Buffer.from('nope')), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- 1.8.0 checks ------------------------------------------------------------

const expoApp18 = (extra = {}) => project({
  'package.json': JSON.stringify({ dependencies: { expo: '^52.0.0', 'react-native': '0.76.0', ...(extra.deps || {}) } }),
  'app.json': JSON.stringify({ expo: { name: 'x', ios: { bundleIdentifier: 'a.b', config: { usesNonExemptEncryption: false }, ...(extra.ios || {}) } } }),
  ...(extra.files || {}),
});

test('account deletion: sign-up without delete warns; any delete path silences it', () => {
  const signup = "import { createUserWithEmailAndPassword } from 'firebase/auth';\nexport const reg = (a, e, p) => createUserWithEmailAndPassword(a, e, p);\n";
  let r = runPrecheck(expoApp18({ files: { 'src/auth.ts': signup } }), { now: AFTER_DUE });
  const f = r.findings.find((x) => x.id === 'account-deletion-missing');
  assert.ok(f && f.severity === 'warning' && f.file === 'src/auth.ts');
  r = runPrecheck(expoApp18({ files: { 'src/auth.ts': signup, 'src/settings.tsx': 'export const del = (u) => deleteUser(u);\n' } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'account-deletion-missing'));
  r = runPrecheck(expoApp18({ files: { 'src/auth.ts': signup, 'src/settings.tsx': "const label = 'Delete account';\n" } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'account-deletion-missing'));
  r = runPrecheck(expoApp18({ files: { 'src/login.ts': 'export const login = () => signInWithEmailAndPassword();\n' } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'account-deletion-missing'), 'sign-in alone is not account creation');
});

test('dev host: an unguarded localhost URL warns; __DEV__, comments, configs and tests do not', () => {
  let r = runPrecheck(expoApp18({ files: { 'src/api.ts': "export const BASE = 'http://localhost:3000/api';\n" } }), { now: AFTER_DUE });
  const f = r.findings.find((x) => x.id === 'dev-host-in-shipped-code');
  assert.ok(f && f.line === 1 && /localhost/.test(f.what));
  r = runPrecheck(expoApp18({ files: { 'src/api.ts': "export const BASE = __DEV__\n  ? 'http://localhost:3000'\n  : 'https://api.example.com';\n" } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'dev-host-in-shipped-code'));
  r = runPrecheck(expoApp18({ files: {
    'src/api.ts': "// was http://localhost:3000\nexport const BASE = 'https://api.example.com';\n",
    'metro.config.js': "module.exports = { server: 'http://localhost:8081' };\n",
    'src/__tests__/api.test.ts': "const u = 'http://127.0.0.1:9';\n",
    'scripts/seed.ts': "fetch('http://localhost:54321');\n",
  } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'dev-host-in-shipped-code'));
  r = runPrecheck(expoApp18({ files: { 'lib/api.dart': "const base = 'http://10.0.2.2:8000';\n" } }), { now: AFTER_DUE });
  assert.ok(r.findings.some((x) => x.id === 'dev-host-in-shipped-code'));
});

test('privacy manifest contents: unknown or missing reason codes warn; valid codes pass; tracking with no domains is info', () => {
  const manifest = (entries, tracking = '') => plist(`<key>NSPrivacyAccessedAPITypes</key><array>${entries}</array>${tracking}`);
  const entry = (cat, codes) => `<dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategory${cat}</string>${codes == null ? '' : `<key>NSPrivacyAccessedAPITypeReasons</key><array>${codes.map((c) => `<string>${c}</string>`).join('')}</array>`}</dict>`;
  const native = (m) => project({ 'App.xcodeproj/project.pbxproj': '// !$*UTF8*$!\n', 'App/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/>'), 'App/PrivacyInfo.xcprivacy': m });
  let r = runPrecheck(native(manifest(entry('UserDefaults', ['CA92.1']) + entry('DiskSpace', ['E174.1']))), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id.startsWith('privacy-manifest-')));
  r = runPrecheck(native(manifest(entry('UserDefaults', ['DDA9.1']) + entry('SystemBootTime', null))), { now: AFTER_DUE });
  const bad = r.findings.filter((x) => x.id === 'privacy-manifest-invalid-reason');
  assert.equal(bad.length, 2);
  assert.ok(bad.some((x) => /DDA9\.1/.test(x.what)) && bad.some((x) => /no NSPrivacyAccessedAPITypeReasons/.test(x.what)));
  r = runPrecheck(native(manifest('', '<key>NSPrivacyTracking</key><true/>')), { now: AFTER_DUE });
  assert.ok(r.findings.some((x) => x.id === 'privacy-manifest-tracking-domains' && x.severity === 'info'));
  r = runPrecheck(expoApp18({ ios: { privacyManifests: { NSPrivacyAccessedAPITypes: [{ NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['XXXX.1'] }] } } }), { now: AFTER_DUE });
  assert.ok(r.findings.some((x) => x.id === 'privacy-manifest-invalid-reason' && x.file === 'app.json'));
});

test('debuggable: manifest flag or release build type blocks; debug build type does not', () => {
  const android = (files) => project({ 'android/build.gradle': '', ...files });
  let r = runPrecheck(android({ 'android/app/src/main/AndroidManifest.xml': '<manifest><application android:debuggable="true"></application></manifest>' }), { now: AFTER_DUE });
  assert.ok(r.findings.some((x) => x.id === 'android-debuggable-release' && x.severity === 'blocker'));
  r = runPrecheck(android({ 'android/app/build.gradle': 'android {\n  buildTypes {\n    debug { debuggable true }\n    release {\n      minifyEnabled true\n      debuggable true\n    }\n  }\n}\n' }), { now: AFTER_DUE });
  const g = r.findings.find((x) => x.id === 'android-debuggable-release');
  assert.ok(g && g.line === 6);
  r = runPrecheck(android({ 'android/app/build.gradle.kts': 'android {\n  buildTypes {\n    getByName("debug") { isDebuggable = true }\n    getByName("release") { isMinifyEnabled = true }\n  }\n}\n' }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'android-debuggable-release'));
  r = runPrecheck(android({ 'android/app/src/debug/AndroidManifest.xml': '<manifest><application android:debuggable="true"></application></manifest>' }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'android-debuggable-release'), 'debug manifests never ship');
});

test('IAP restore and subscription terms: warn when missing, silent when present', () => {
  let r = runPrecheck(expoApp18({ deps: { 'react-native-purchases': '^8.0.0' }, files: { 'src/paywall.tsx': 'export const buy = (p) => Purchases.purchasePackage(p);\n' } }), { now: AFTER_DUE });
  assert.ok(r.findings.some((x) => x.id === 'iap-without-restore'));
  assert.ok(r.findings.some((x) => x.id === 'subscription-terms-missing'));
  r = runPrecheck(expoApp18({ deps: { 'react-native-purchases': '^8.0.0' }, files: { 'src/paywall.tsx': "export const restore = () => Purchases.restorePurchases();\nconst t = 'Terms of Use';\n" } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'iap-without-restore' || x.id === 'subscription-terms-missing'));
  r = runPrecheck(expoApp18({ deps: { 'react-native-iap': '^12.0.0' }, files: { 'src/shop.tsx': "await requestPurchase({ sku: 'coins' });\nconst r = await getAvailablePurchases();\n" } }), { now: AFTER_DUE });
  assert.ok(!r.findings.some((x) => x.id === 'iap-without-restore'));
  assert.ok(!r.findings.some((x) => x.id === 'subscription-terms-missing'), 'consumables only: no subscription evidence');
});

test('Play: Health Connect permissions and an AccessibilityService need declarations', () => {
  const r = runPrecheck(project({
    'android/build.gradle': '',
    'android/app/src/main/AndroidManifest.xml': '<manifest><uses-permission android:name="android.permission.health.READ_STEPS"/><application><service android:name=".Helper" android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE" android:exported="false"/></application></manifest>',
  }), { now: AFTER_DUE });
  const p = r.findings.filter((x) => x.id === 'play-restricted-permission');
  assert.ok(p.some((x) => /health\.READ_STEPS/.test(x.what)));
  assert.ok(p.some((x) => /AccessibilityService/.test(x.what)));
});

test('star line: terminal report only, never MCP, JSON or markdown', () => {
  const r = runPrecheck(join(fixtures, 'native-clean'), { now: AFTER_DUE });
  const call = handleMcpMessage({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'precheck_app', arguments: { path: join(fixtures, 'native-clean') } } });
  assert.ok(!JSON.stringify(call).includes('Star it'), 'agents never see the star line');
  assert.ok(!formatMarkdown(r).includes(STAR_LINE));
  assert.ok(!JSON.stringify(r).includes('Star it'));
  const md = spawnSync(process.execPath, [script, join(fixtures, 'native-clean'), '--markdown'], { encoding: 'utf8', env: cleanEnv });
  assert.ok(!md.stdout.includes(STAR_LINE));
});

// --- false positives found in the 2027 preflight study (research/mobile-preflight-2027) ---

test('study FP: an Info.plist named by INFOPLIST_FILE (App-Info.plist) is read; plists inside .xcodeproj are not', () => {
  const dir = project({
    'App.xcodeproj/project.pbxproj': 'buildSettings = {\n\t\t\t\tINFOPLIST_FILE = "$(SRCROOT)/App/App-Info.plist";\n\t\t\t\tGENERATE_INFOPLIST_FILE = NO;\n\t\t\t};\nbuildSettings = {\n\t\t\t\tINFOPLIST_FILE = "App/Local-Info.plist";\n\t\t\t};',
    'App.xcodeproj/xcshareddata/xcbaselines/1234.xcbaseline/Info.plist': plist('<key>runDestinationsByUUID</key><dict/>'),
    'App/App-Info.plist': plist('<key>NSCameraUsageDescription</key><string>Video calls.</string><key>ITSAppUsesNonExemptEncryption</key><false/>'),
    'App/Local-Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>'),
    'App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'App/Call.swift': 'import AVFoundation\nfunc ask() { AVCaptureDevice.requestAccess(for: .video) { _ in } }',
  });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.deepEqual(r.findings.map((f) => f.id), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study FP: a Flutter app\'s macos/ and linux/ folders are not iOS evidence', () => {
  const dir = project({
    'pubspec.yaml': 'name: demo\ndependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true\n',
    'lib/main.dart': 'void main() {}',
    'ios/Runner.xcodeproj/project.pbxproj': '//',
    'ios/Runner/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/>'),
    'ios/Runner/AppDelegate.swift': 'import Flutter',
    'macos/Runner/AppDelegate.swift': 'let d = UserDefaults.standard',
    'macos/Runner/Info.plist': plist('<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>'),
    'linux/my_application.cc': 'struct stat s; int r = stat("x", &s);',
  });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.deepEqual(r.findings.map((f) => [f.id, f.severity]), [['privacy-manifest-missing', 'warning']]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study FP: test targets, SwiftUI previews, gulpfiles and test.ts are not shipped code', () => {
  const dir = project({
    'App.xcodeproj/project.pbxproj': 'INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO;',
    'App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'App/Invite.swift': '#Preview {\n    NavigationView {\n        InvitationView(\n            url: URL(string: "http://192.168.0.188:8123")!)\n    }\n}',
    'App/Watch.swift': 'struct V: View { var body: some View { Text("") } }\n\n#Preview {\n    V(\n        prompt: .init(\n            serverId: "server1",\n            serverName: "Home",\n            internalURL: URL(string: "http://192.168.0.10:8123")\n        )\n    )\n}',
    'AppUnitTests/MockLocation.swift': 'class M: CLLocationManager { override func requestAlwaysAuthorization() {} }\nlet u = URL(string: "http://localhost:8080")',
    'app-tests/URLTests.swift': 'let u = URL(string: "http://0.0.0.0")',
    'gulpfile.js': "const url = 'http://localhost:3001';",
    'src/utils/url/test.ts': "expect(f('http://localhost:8065')).toBe(true);",
    'android/build.gradle': '',
    'mail/testing/src/main/resources/keystore.jks': 'binary',
  });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.deepEqual(r.findings.map((f) => f.id), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study FP: Flutter package names with underscores and the Speech framework count as evidence', () => {
  const dir = project({
    'pubspec.yaml': 'name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n  file_picker: ^11.0.0\nflutter:\n  uses-material-design: true\n',
    'lib/main.dart': 'void main() {}',
    'ios/Runner.xcodeproj/project.pbxproj': '//',
    'ios/Runner/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'ios/Runner/Info.plist': plist('<key>ITSAppUsesNonExemptEncryption</key><false/><key>NSPhotoLibraryUsageDescription</key><string>Import QR codes from photos.</string><key>NSSpeechRecognitionUsageDescription</key><string>Dictate notes.</string>'),
    'ios/Runner/Dictation.swift': 'import Speech\nlet t = SpeechTranscriber(locale: .current, preset: .transcription)',
  });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.deepEqual(r.findings.map((f) => f.id), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study FP: app.config.js text that sets a purpose string or the encryption key is honoured (never run)', () => {
  const dir = expoApp({}, { 'expo-camera': '~17.0.0' }, {
    'app.config.js': "export default { expo: { ios: { config: { usesNonExemptEncryption: false }, privacyManifests: { NSPrivacyAccessedAPITypes: [] }, infoPlist: { NSCameraUsageDescription: 'Scan a QR code to sign in.' } } } };",
  });
  const expoNoEnc = project({
    'app.json': JSON.stringify({ expo: { name: 'x', slug: 'x', ios: { bundleIdentifier: 'x.y' } } }),
    'package.json': JSON.stringify({ dependencies: { expo: '~54.0.0', 'react-native': '0.81.0', 'expo-camera': '~17.0.0' } }),
    'app.config.js': "export default { expo: { ios: { config: { usesNonExemptEncryption: false }, privacyManifests: { NSPrivacyAccessedAPITypes: [] }, infoPlist: { NSCameraUsageDescription: 'Scan a QR code to sign in.' } } } };",
  });
  try {
    for (const d of [dir, expoNoEnc]) {
      const r = runPrecheck(d, { now: AFTER_DUE });
      assert.deepEqual(r.findings.map((f) => f.id), [], JSON.stringify(r.findings.map((f) => f.id)));
    }
  } finally { for (const d of [dir, expoNoEnc]) rmSync(d, { recursive: true, force: true }); }
});

test('study FP: an empty signing-file placeholder is not signing material', () => {
  const dir = project({
    'package.json': JSON.stringify({ dependencies: { 'react-native': '0.81.0' } }),
    'android/build.gradle': '',
    'ios/fastlane/AuthKey_PLACEHOLDER.p8': '',
  });
  try {
    const r = runPrecheck(dir, { now: AFTER_DUE });
    assert.ok(!r.findings.some((f) => f.id === 'signing-material-committed'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study FP: a project.pbxproj over 1 MB is still read (INFOPLIST_FILE of a large app)', () => {
  const pad = `/* ${'x'.repeat(1100 * 1024)} */\n`;
  const dir = project({
    'App.xcodeproj/project.pbxproj': `${pad}buildSettings = {\n\t\t\t\tINFOPLIST_FILE = "App/App-Info.plist";\n\t\t\t};`,
    'App/App-Info.plist': plist('<key>NSLocationWhenInUseUsageDescription</key><string>Nearby articles.</string><key>ITSAppUsesNonExemptEncryption</key><false/>'),
    'Widget/Info.plist': plist('<key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string></dict>'),
    'App/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
    'App/Where.swift': 'import CoreLocation\nlet m = CLLocationManager()\nfunc ask() { m.requestWhenInUseAuthorization() }',
  });
  try {
    assert.deepEqual(runPrecheck(dir, { now: AFTER_DUE }).findings.map((f) => f.id), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- v1.8.2: misses found in the study ------------------------------------------

test('study miss: an Expo app configured only by app.config.ts in a monorepo is found', () => {
  const root = join(fixtures, 'expo-config-monorepo');
  const r = runPrecheck(root, { now: AFTER_DUE });
  assert.deepEqual(r.apps.map((a) => a.path), ['apps/mobile']);
  assert.deepEqual(r.projectTypes, ['Expo']);
  assert.deepEqual(r.platforms, ['ios', 'android']);
  // Keys named in app.config.ts count as set.
  assert.ok(!r.findings.some((f) => f.id === 'missing-usage-description'), 'NSCameraUsageDescription is set in app.config.ts');
  const pm = r.findings.find((f) => f.id === 'privacy-manifest-expo');
  assert.ok(pm, 'the app is checked');
  assert.equal(pm.app, 'apps/mobile');
  assert.equal(pm.file, 'apps/mobile/app.config.ts', 'points at the config file that exists');
  assert.ok(r.notes.some((n) => /there is no app\.json/.test(n)));
  // An app.config.ts that is not an Expo config (Angular names one src/app/app.config.ts) is not an app.
  const dir = project({
    'package.json': JSON.stringify({ name: 'web', dependencies: { '@angular/core': '^19.0.0' } }),
    'src/app/app.config.ts': "import { ApplicationConfig } from '@angular/core';\nexport const appConfig: ApplicationConfig = { providers: [] };\n",
  });
  try {
    assert.deepEqual(discoverApps(dir, ['package.json', 'src/app/app.config.ts'], []), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('study miss: a Capacitor project inside a folder named ios/ is Capacitor, not native iOS', () => {
  const r = runPrecheck(join(fixtures, 'capacitor-in-ios-folder'), { now: AFTER_DUE });
  assert.deepEqual(r.apps.map((a) => a.path), ['ios']);
  assert.deepEqual(r.projectTypes, ['Capacitor']);
  assert.equal(r.webWrapper, true);
  const loader = r.findings.find((f) => f.id === 'remote-content-loader');
  assert.ok(loader, 'web-wrapper checks run');
  assert.equal(loader.severity, 'warning');
  assert.equal(loader.file, 'ios/capacitor.config.ts');
});

test('study miss: Expo android.permissions still count when a local module has its own AndroidManifest.xml', () => {
  const r = runPrecheck(join(fixtures, 'expo-permissions-module'), { now: AFTER_DUE });
  const f = r.findings.find((x) => x.id === 'play-restricted-permission');
  assert.ok(f, 'FOREGROUND_SERVICE_LOCATION from app.json is reported');
  assert.equal(f.file, 'app.json');
  assert.match(f.what, /FOREGROUND_SERVICE_LOCATION/);
  // A committed app manifest is what the build uses: app.json permissions are not re-added on top of it.
  const dir = project({
    'package.json': JSON.stringify({ dependencies: { expo: '~52.0.0' } }),
    'app.json': JSON.stringify({ expo: { name: 'x', android: { permissions: ['READ_SMS'] } } }),
    'android/settings.gradle': "include ':app'\n",
    'android/app/build.gradle': 'android { defaultConfig { targetSdkVersion 35 } }\n',
    'android/app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.INTERNET" /></manifest>',
  });
  try {
    assert.ok(!runPrecheck(dir, { now: AFTER_DUE }).findings.some((x) => x.id === 'play-restricted-permission'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CLI colour: FORCE_COLOR turns colour on in piped output, NO_COLOR wins', () => {
  const run = (extra) => spawnSync(process.execPath, [script, join(fixtures, 'capacitor-bad')], { encoding: 'utf8', env: { ...cleanEnv, ...extra } }).stdout;
  const ESC = /\x1b\[/;
  assert.doesNotMatch(run({}), ESC, 'piped output is plain by default');
  assert.match(run({ FORCE_COLOR: '1' }), ESC);
  assert.match(run({ FORCE_COLOR: 'true' }), ESC);
  assert.doesNotMatch(run({ FORCE_COLOR: '0' }), ESC);
  assert.doesNotMatch(run({ FORCE_COLOR: '' }), ESC);
  assert.doesNotMatch(run({ FORCE_COLOR: '1', NO_COLOR: '1' }), ESC);
});

test('study miss: NSAllowsArbitraryLoads set in app.config.ts is reported', () => {
  const pkg = JSON.stringify({ name: 'm', dependencies: { expo: '^54.0.0' } });
  const cfg = (ats) => `import type { ExpoConfig } from 'expo/config';\nconst config: ExpoConfig = {\n  name: 'Demo', slug: 'demo',\n  ios: { bundleIdentifier: 'com.example.demo', infoPlist: { NSAppTransportSecurity: ${ats} } },\n};\nexport default config;\n`;
  const ats = (r) => r.findings.filter((f) => f.id === 'ats-arbitrary-loads');
  const cases = [
    ['open', '{ NSAllowsArbitraryLoads: true }'],
    ['quoted', "{ 'NSAllowsArbitraryLoads': true }"],
    ['overridden', '{ NSAllowsArbitraryLoads: true, NSAllowsArbitraryLoadsInWebContent: true }'],
    ['off', '{ NSAllowsArbitraryLoads: false }'],
    ['commented', '{ /* NSAllowsArbitraryLoads: true */ }'],
  ];
  const got = {};
  for (const [name, v] of cases) {
    const dir = project({ 'package.json': pkg, 'app.config.ts': cfg(v) });
    try { got[name] = ats(runPrecheck(dir, { now: AFTER_DUE })); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  assert.equal(got.open.length, 1);
  assert.equal(got.open[0].severity, 'warning');
  assert.equal(got.open[0].file, 'app.config.ts');
  assert.match(got.open[0].what, /Heuristic/);
  assert.equal(got.quoted.length, 1);
  assert.equal(got.overridden.length, 1);
  assert.equal(got.overridden[0].severity, 'info');
  assert.equal(got.off.length, 0);
  assert.equal(got.commented.length, 0);

  // A committed native iOS project is what iOS reads, so app.config.ts is not reported.
  const native = project({
    'package.json': pkg, 'app.config.ts': cfg('{ NSAllowsArbitraryLoads: true }'),
    'ios/Demo.xcodeproj/project.pbxproj': '// !$*UTF8*$!\n{ objects = { }; }\n',
  });
  try { assert.equal(ats(runPrecheck(native, { now: AFTER_DUE })).length, 0); } finally { rmSync(native, { recursive: true, force: true }); }

  // Declared in app.json as well: reported once, from app.json.
  const both = project({
    'package.json': pkg, 'app.config.ts': cfg('{ NSAllowsArbitraryLoads: true }'),
    'app.json': JSON.stringify({ expo: { name: 'Demo', slug: 'demo', ios: { infoPlist: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } } } } }),
  });
  try {
    const f = ats(runPrecheck(both, { now: AFTER_DUE }));
    assert.equal(f.length, 1);
    assert.equal(f[0].file, 'app.json');
  } finally { rmSync(both, { recursive: true, force: true }); }
});

// --- v1.8.4: false positives left over from the study ----------------------------------

const flutterApp = (deps, plistBody, extra = {}) => ({
  'pubspec.yaml': `name: app\ndependencies:\n  flutter:\n    sdk: flutter\n${deps}flutter:\n  uses-material-design: true\n`,
  'lib/main.dart': 'void main() {}\n',
  'ios/Runner.xcodeproj/project.pbxproj': '//',
  'ios/Runner/Info.plist': plist(`<key>ITSAppUsesNonExemptEncryption</key><false/>${plistBody}`),
  'ios/Runner/PrivacyInfo.xcprivacy': plist('<key>NSPrivacyAccessedAPITypes</key><array/>'),
  ...extra,
});
const under = (pre, tree) => Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${pre}/${k}`, v]));

test('study FP: sample and demo apps next to a real app are skipped, with a note', () => {
  // A Flutter app plus a demo and a SampleBrowser that would each report a blocker.
  const bad = flutterApp('  local_auth: ^3.0.0\n', '');
  const real = flutterApp('', '');
  const mixed = project({ ...under('app', real), ...under('demo', bad), ...under('SampleBrowser', bad), ...under('packages/kit/kit-demo', bad) });
  // The real app at the root, with a demo app inside it.
  const nested = project({ ...real, ...under('demo', bad) });
  // Nothing but samples: the repository is a sample collection, so they are checked.
  const onlySamples = project({ ...under('samples/face-id', bad), ...under('samples/plain', real) });
  try {
    const r = runPrecheck(mixed, { now: AFTER_DUE });
    assert.deepEqual(r.apps.map((a) => a.path), ['app']);
    assert.deepEqual(ids(r, 'blocker'), []);
    assert.ok(r.notes.some((n) => /Skipped 3 sample or demo apps \(SampleBrowser, demo, packages\/kit\/kit-demo\)/.test(n)), r.notes.join('\n'));
    const n = runPrecheck(nested, { now: AFTER_DUE });
    assert.deepEqual(n.apps.map((a) => a.path), ['.']);
    assert.deepEqual(ids(n, 'blocker'), []);
    assert.ok(n.notes.some((x) => /Skipped a sample or demo app \(demo\)/.test(x)), n.notes.join('\n'));
    const s = runPrecheck(onlySamples, { now: AFTER_DUE });
    assert.deepEqual(s.apps.map((a) => a.path), ['samples/face-id', 'samples/plain']);
    assert.deepEqual(ids(s, 'blocker'), ['missing-usage-description']);
    assert.ok(!s.notes.some((x) => /Skipped/.test(x)));
  } finally { for (const d of [mixed, nested, onlySamples]) rmSync(d, { recursive: true, force: true }); }
  for (const yes of ['demo', 'Demos', 'samples', 'SampleBrowser', 'DemoApp', 'CameraExample', 'KitDemoApp', 'plugin-demo', 'kit_sample', 'apps/demo-app']) assert.ok(isSampleApp(yes), yes);
  for (const no of ['', 'app', 'apps/mobile', 'Demographics', 'democracy', 'resampler', 'Samplerate', 'mobile']) assert.ok(!isSampleApp(no), no);
});

test('study FP: Flutter camera with enableAudio: false everywhere needs no microphone string', () => {
  const pub = '  camera: ^0.11.0\n';
  const cam = '<key>NSCameraUsageDescription</key><string>Scan receipts.</string>';
  const mic = (dart) => runPrecheck(dirs[dirs.push(project(flutterApp(pub, cam, { 'lib/scan.dart': dart })) ) - 1], { now: AFTER_DUE })
    .findings.filter((f) => f.id === 'missing-usage-description').map((f) => f.what);
  const dirs = [];
  const off = "final c = CameraController(\n  cameras.firstWhere((d) => d.lensDirection == CameraLensDirection.back),\n  ResolutionPreset.high,\n  enableAudio: false, // no video sound\n);\nCameraController? other;\nvoid b() { other = CameraController(cams[1], ResolutionPreset.low, imageFormatGroup: ImageFormatGroup.jpeg, enableAudio: false); }\n";
  try {
    assert.deepEqual(mic(off), []);
    // Must still fire: one construction left at the default, set to true, or only in a comment.
    const need = [/camera needs NSMicrophoneUsageDescription/];
    assert.match(mic(`${off}final v = CameraController(cams[0], ResolutionPreset.max);\n`).join(), need[0]);
    assert.match(mic(off.replace('imageFormatGroup: ImageFormatGroup.jpeg, enableAudio: false', 'enableAudio: true')).join(), need[0]);
    assert.match(mic('final c = CameraController(cams[0], ResolutionPreset.high /* enableAudio: false */);\n// enableAudio: false\n').join(), need[0]);
    assert.match(mic('// no CameraController built here\nvoid main() {}\n').join(), need[0]);
  } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
  assert.equal(cameraAudioOff([{ file: 'lib/a.dart', text: 'CameraController(c, p, enableAudio: false);' }]), true);
  assert.equal(cameraAudioOff([{ file: 'lib/a.js', text: 'CameraController(c, p, enableAudio: false);' }]), false);
});

test('study FP: Google Sign-In used only to authorise a Google API does not trigger the 4.8 warning', () => {
  const pub = '  google_sign_in: ^6.2.0\n  googleapis: ^13.0.0\n';
  const login = (dart, deps = pub) => {
    const d = project(flutterApp(deps, '', { 'lib/backup.dart': dart }));
    try { return runPrecheck(d, { now: AFTER_DUE }).findings.filter((f) => f.id === 'third-party-login-without-alternative').length; } finally { rmSync(d, { recursive: true, force: true }); }
  };
  const drive = "import 'package:googleapis/drive/v3.dart';\nfinal g = GoogleSignIn(scopes: [DriveApi.driveAppdataScope]);\nFuture<void> backup() async { await g.signIn(); final client = await g.authenticatedClient(); }\n";
  const url = "final g = GoogleSignIn(scopes: ['https://www.googleapis.com/auth/calendar.readonly']);\n";
  assert.equal(login(drive), 0);
  assert.equal(login(url), 0);
  // Must still fire: an identity hand-off, identity scopes only, no scope at all, a commented-out scope, or a login UI package.
  assert.equal(login(`${drive}final t = (await g.currentUser!.authentication).idToken;\n`), 1);
  assert.equal(login(`${url}await FirebaseAuth.instance.signInWithCredential(GoogleAuthProvider.credential(accessToken: a));\n`), 1);
  assert.equal(login("final g = GoogleSignIn(scopes: ['email', 'https://www.googleapis.com/auth/userinfo.profile']);\n"), 1);
  assert.equal(login('final g = GoogleSignIn();\nvoid go() => g.signIn();\n'), 1);
  assert.equal(login("final g = GoogleSignIn(); // scopes: ['https://www.googleapis.com/auth/drive']\n"), 1);
  assert.equal(login(drive, `${pub}  firebase_ui_oauth_google: ^1.0.0\n`), 1);
});

test('annotations: blockers are errors, warnings are warnings, info is left out, paths carry the base', () => {
  const r = {
    findings: [
      { id: 'remote-content-loader', severity: 'blocker', file: 'capacitor.config.json', what: 'server.url is set', fix: 'Remove it' },
      { id: 'ios-purpose-string', severity: 'warning', file: 'ios/App/Info.plist', line: 12, what: 'Camera string, too short', fix: 'Say why: 50% of users' },
      { id: 'asc-age-rating-questions', severity: 'info', file: '(App Store Connect)', what: 'Answer the new questions', fix: 'In App Store Connect' },
      { id: 'store-listing', severity: 'warning', file: '(Play Console)', what: 'Line one\nline two', fix: 'x' },
    ],
  };
  const lines = formatAnnotations(r, { base: 'apps/mobile' }).split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '::error file=apps/mobile/capacitor.config.json,title=Blocker%3A remote-content-loader::server.url is set%0AFix: Remove it');
  assert.equal(lines[1], '::warning file=apps/mobile/ios/App/Info.plist,line=12,title=Warning%3A ios-purpose-string::Camera string, too short%0AFix: Say why: 50%25 of users');
  assert.equal(lines[2], '::warning title=Warning%3A store-listing::Line one%0Aline two%0AFix: x');
  assert.match(formatAnnotations(r, { base: '.' }), /^::error file=capacitor\.config\.json,/);
  assert.match(formatAnnotations(r), /^::error file=capacitor\.config\.json,/);
  assert.equal(formatAnnotations({ findings: [] }), '');
});

test('annotations: the CLI flag runs on a real fixture and points at files under the scanned folder', () => {
  assert.equal(parseArgs(['--annotations']).annotations, true);
  assert.match(parseArgs(['--annotations', '--json']).error, /only one of/);
  assert.match(parseArgs(['--markdown', '--json']).error, /only one of/);
  const res = spawnSync(process.execPath, [script, join('test', 'fixtures', 'capacitor-bad'), '--annotations', '--fail-on', 'never'], { cwd: dirname(dirname(fixtures)), encoding: 'utf8' });
  assert.equal(res.status, 0);
  const lines = res.stdout.trim().split('\n');
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.match(l, /^::(error|warning) /);
  assert.ok(lines.some((l) => l.startsWith('::error file=test/fixtures/capacitor-bad/capacitor.config.json,')));
  assert.ok(!res.stdout.includes(STAR_LINE));
});

test('action.yml meets the GitHub Marketplace limits', () => {
  const yml = readFileSync(join(here, '..', '..', '..', '..', '..', 'action.yml'), 'utf8');
  const desc = yml.match(/^description: (.+)$/m);
  assert.ok(desc, 'action.yml has a one-line description');
  assert.ok(desc[1].length < 125, `Marketplace needs a description under 125 characters (has ${desc[1].length})`);
  assert.match(yml, /^name: \S/m);
  assert.match(yml, /^ {2}icon: \S/m);
  assert.match(yml, /^ {2}color: \S/m);
});

// --- Check catalog ------------------------------------------------------------

test('CHECKS lists exactly the ids the scanner can emit, and docs/rules.md names each one', () => {
  const src = readFileSync(join(here, '..', 'scripts', 'precheck.mjs'), 'utf8');
  const body = src.slice(0, src.indexOf('// Check catalog'));
  const emitted = new Set([...body.matchAll(/\bid: '([a-z0-9-]+)'/g)].map((m) => m[1]));
  const listed = CHECKS.map((c) => c.id);
  assert.equal(new Set(listed).size, listed.length, 'no duplicate ids');
  const missing = [...emitted].filter((id) => !listed.includes(id));
  const stale = listed.filter((id) => !emitted.has(id));
  assert.deepEqual(missing, [], `emitted by the scanner but not in CHECKS: ${missing}`);
  assert.deepEqual(stale, [], `in CHECKS but never emitted: ${stale}`);
  assert.ok(emitted.size >= 20, `the id scan found ${emitted.size}; the pattern broke`);
  const rules = readFileSync(join(here, '..', '..', '..', '..', '..', 'docs', 'rules.md'), 'utf8');
  const undocumented = listed.filter((id) => !rules.includes('`' + id + '`'));
  assert.deepEqual(undocumented, [], `missing from docs/rules.md: ${undocumented}`);
  for (const c of CHECKS) {
    assert.ok(['ios', 'android', 'both'].includes(c.platform), c.id);
    assert.ok(['blocker', 'warning', 'info'].includes(c.severity), c.id);
    assert.ok(c.summary.length > 15 && c.basis.length > 3, c.id);
  }
});

test('list_checks over MCP and --list-checks on the CLI', () => {
  const all = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_checks', arguments: {} } });
  assert.equal(all.result.isError, false);
  assert.equal(all.result.structuredContent.checks.length, CHECKS.length);
  assert.match(all.result.content[0].text, new RegExp(`^${CHECKS.length} checks`));
  const android = handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_checks', arguments: { platform: 'android' } } });
  const ids = android.result.structuredContent.checks.map((c) => c.id);
  assert.ok(ids.includes('android-target-api') && ids.includes('signing-material-committed'));
  assert.ok(!ids.includes('missing-usage-description'), 'an iOS-only check is filtered out');
  const bad = handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_checks', arguments: { platform: 'windows' } } });
  assert.equal(bad.result.isError, true);
  assert.match(formatChecks('ios'), /missing-usage-description/);
  assert.doesNotMatch(formatChecks('ios'), /android-target-api/);
  const cli = spawnSync(process.execPath, [join(here, '..', 'scripts', 'precheck.mjs'), '--list-checks'], { encoding: 'utf8' });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout.trim(), formatChecks());
});

// --- SKILL.md and the judgement checklist --------------------------------------

test('SKILL.md lists every check, links the judgement checklist, and fits the skill spec', () => {
  const skill = readFileSync(join(here, '..', 'SKILL.md'), 'utf8');
  const tableIds = [...skill.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]).sort();
  assert.deepEqual(tableIds, CHECKS.map((c) => c.id).sort(), 'the SKILL.md table and CHECKS list the same ids');
  const description = /^description: (.*)$/m.exec(skill)[1];
  assert.ok(description.length <= 1024, `Agent Skills descriptions are capped at 1024 characters (${description.length})`);
  assert.match(skill, /\]\(references\/judgement-checklist\.md\)/);
  // The frontmatter is plain YAML and the value is unquoted, so ': ' or ' #' in it breaks
  // the parse, and the skills CLI then skips the skill without an error (it did on 2027-01-01).
  assert.ok(!/: | #/.test(description), 'no ": " or " #" in the unquoted description');
  for (const line of skill.split('\n---\n')[0].split('\n').slice(1)) assert.match(line, /^[a-z]+: \S/, `frontmatter line: ${line.slice(0, 40)}`);
});

test('judgement checklist: dated sources, only known Apple anchors, no outcome promises', () => {
  const list = readFileSync(join(here, '..', 'references', 'judgement-checklist.md'), 'utf8');
  assert.match(list, /read on \d{4}-\d{2}-\d{2}/, 'says when the sources were read');
  assert.match(list, /Last Updated: [A-Z][a-z]+ \d{1,2}, \d{4}/, 'names the guidelines revision it was checked against');
  // Anchors verified against developer.apple.com/app-store/review/guidelines/ on 2027-01-01.
  // Adding a link means checking the anchor exists on the live page and adding it here.
  const VERIFIED = ['1.2', '1.3', '1.4.1', '2.1', '2.3.1', '2.3.3', '2.3.7', '2.3.8', '2.3.10', '2.3.12', '2.5.19', '3.1.2', '4.2', '4.3', '4.8', '5.1.1', '5.1.1v', '5.1.2'];
  const used = [...new Set([...list.matchAll(/review\/guidelines\/#([0-9a-z.]+)\)/g)].map((m) => m[1]))];
  assert.ok(used.length >= 15, `found ${used.length} guideline links; the pattern broke`);
  assert.deepEqual(used.filter((a) => !VERIFIED.includes(a)), [], 'every Apple anchor was verified on the live page');
  assert.doesNotMatch(list, /\bwill be (approved|accepted)\b|\bguarantee/i);
  for (const h of ['## 1. Every submission', '## 2. Accounts and login', '## 3. Personal data', '## 4. By kind of app']) assert.ok(list.includes(h), h);
});

// --- SARIF and fix prompts -------------------------------------------------------

test('SARIF: 2.1.0 shape, every check a rule, levels mapped, paths from the workspace, fileless findings counted', () => {
  const r = runPrecheck(join(fixtures, 'capacitor-bad'));
  const sarif = formatSarif(r, { base: 'apps/mobile' });
  assert.equal(sarif.version, '2.1.0');
  const run = sarif.runs[0];
  assert.deepEqual(run.tool.driver.rules.map((x) => x.id), CHECKS.map((c) => c.id));
  assert.equal(run.tool.driver.version, VERSION);
  const withFile = r.findings.filter((f) => f.file && !f.file.startsWith('('));
  assert.equal(run.results.length, withFile.length);
  assert.equal(run.properties.findingsWithoutFile, r.findings.length - withFile.length);
  assert.ok(run.properties.findingsWithoutFile >= 1, 'the fixture has an App Store Connect finding');
  const level = { blocker: 'error', warning: 'warning', info: 'note' };
  run.results.forEach((res, i) => {
    assert.equal(res.ruleId, withFile[i].id);
    assert.equal(res.level, level[withFile[i].severity]);
    assert.equal(run.tool.driver.rules[res.ruleIndex].id, res.ruleId);
    assert.equal(res.locations[0].physicalLocation.artifactLocation.uri, `apps/mobile/${withFile[i].file}`);
    assert.match(res.message.text, /\nFix: /);
  });
  assert.equal(formatSarif(r, { base: '.' }).runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, withFile[0].file);
  const withLine = formatSarif({ findings: [{ id: 'dev-host-in-shipped-code', severity: 'warning', file: 'src/api.ts', line: 12, what: 'w', why: 'y', fix: 'f' }], summary: {} });
  assert.deepEqual(withLine.runs[0].results[0].locations[0].physicalLocation.region, { startLine: 12 });
  const cli = spawnSync(process.execPath, [join(here, '..', 'scripts', 'precheck.mjs'), join(fixtures, 'capacitor-bad'), '--sarif', '--fail-on', 'never'], { encoding: 'utf8' });
  assert.equal(cli.status, 0);
  assert.equal(JSON.parse(cli.stdout).runs[0].results.length, withFile.length);
});

test('fix prompts: blockers and warnings only, decisions kept out of prompts, one self-contained prompt each', () => {
  for (const id of Object.keys(DECISION_CHECKS)) assert.ok(CHECKS.some((c) => c.id === id), `${id} is a real check`);
  const r = runPrecheck(join(fixtures, 'capacitor-bad'));
  const out = formatFixPrompts(r);
  const actionable = r.findings.filter((f) => f.severity !== 'info');
  const prompted = actionable.filter((f) => !DECISION_CHECKS[f.id]);
  assert.match(out, new RegExp(`^${prompted.length} fix prompts?\\.`));
  assert.equal((out.match(/^--- Prompt \d+ of /gm) || []).length, prompted.length);
  for (const f of r.findings.filter((x) => x.severity === 'info')) assert.ok(!out.includes(`info ${f.id}`), `info ${f.id} gets no prompt`);
  const p = fixPrompt(prompted[0]);
  for (const part of ['Problem: ', 'Why it matters: ', 'What to change: ', 'ask me instead of guessing']) assert.ok(p.includes(part), part);
  assert.ok(p.includes(`The file is \`${prompted[0].file}\``));
  const decided = formatFixPrompts({ findings: [{ id: 'external-payments-without-iap', severity: 'warning', file: 'package.json', what: 'w', why: 'y', fix: 'Confirm nothing digital is sold.' }] });
  assert.match(decided, /^0 fix prompts\./);
  assert.match(decided, /1 finding needs your own decision first\.\n- external-payments-without-iap \(package\.json\): whether anything digital/);
  assert.match(formatFixPrompts({ findings: [{ id: 'asc-age-rating-questions', severity: 'info', file: '(App Store Connect)', what: 'w', why: 'y', fix: 'f' }] }), /^No blockers or warnings/);
  assert.doesNotMatch(out, /will be approved/);
});

test('store listing text in fastlane/metadata: limits, 2.3.10/2.3.8/2.3.7 wording, Play title policy, clean text quiet', () => {
  const rn = { 'package.json': JSON.stringify({ name: 'a', dependencies: { 'react-native': '0.79.0' } }) };
  const bad = project({
    ...rn,
    'fastlane/metadata/en-US/name.txt': 'Snap Notes - Best Notes App $0.99\n',
    'fastlane/metadata/en-US/subtitle.txt': 'Notes for kids and families\n',
    'fastlane/metadata/en-US/keywords.txt': 'notes,ai,memo,journal\n',
    'fastlane/metadata/en-US/description.txt': 'Write fast.\n<b>Also on Android!</b>\n',
    'fastlane/metadata/de-DE/promotional_text.txt': 'ü'.repeat(171),
    'fastlane/metadata/review_information/notes.txt': 'The Android build is separate. ' + 'é'.repeat(2001),
    'fastlane/metadata/android/en-US/title.txt': 'SNAP NOTES #1 📝\n',
    'fastlane/metadata/android/en-US/short_description.txt': 'x'.repeat(81),
  });
  const r = runPrecheck(bad, { now: AFTER_DUE });
  const f = (id, file) => r.findings.filter((x) => x.id === id && (!file || x.file.endsWith(file)));
  // Over-limit fields: name 34 chars, promo 171 chars, review notes 4002 bytes (2001 chars), Play short 81.
  const len = f('store-metadata-length').map((x) => x.file.split('/').slice(-2).join('/')).sort();
  assert.deepEqual(len, ['de-DE/promotional_text.txt', 'en-US/name.txt', 'en-US/short_description.txt', 'review_information/notes.txt']);
  assert.ok(f('store-metadata-length').every((x) => x.severity === 'blocker'));
  assert.match(f('store-metadata-length', 'notes.txt')[0].what, /4033 bytes/);
  assert.equal(f('store-metadata-other-platform').length, 1);
  assert.equal(f('store-metadata-other-platform')[0].line, 2);
  assert.equal(f('store-metadata-kids-terms').length, 1);
  assert.equal(f('store-metadata-price-or-ranking', 'en-US/name.txt').length, 1);
  assert.equal(f('store-metadata-price-or-ranking', 'title.txt').length, 1);
  assert.match(f('store-metadata-keywords')[0].what, /"ai"/);
  assert.equal(f('store-metadata-format', 'description.txt').length, 1);
  assert.match(f('store-metadata-format', 'title.txt')[0].what, /emoji and is in ALL CAPS/);
  // Every new id is in the catalog; the kids finding is a decision, so no fix prompt.
  for (const x of r.findings.filter((y) => y.id.startsWith('store-metadata-'))) assert.ok(CHECKS.some((c) => c.id === x.id), x.id);
  const fp = formatFixPrompts(r);
  assert.ok(!/--- Prompt \d+ of \d+: warning store-metadata-kids-terms/.test(fp));
  assert.match(fp, /- store-metadata-kids-terms \(fastlane\/metadata\/en-US\/subtitle\.txt\): whether the app is in the Kids Category/);
  assert.match(fp, /--- Prompt \d+ of \d+: blocker store-metadata-length/);
  rmSync(bad, { recursive: true, force: true });

  const good = project({
    ...rn,
    'fastlane/metadata/en-US/name.txt': 'Snap Notes',
    'fastlane/metadata/en-US/subtitle.txt': 'Quick notes for families',
    'fastlane/metadata/en-US/keywords.txt': 'notes,memo,journal,writing',
    'fastlane/metadata/en-US/description.txt': 'Write fast. Android-free zone? No: this text names no store.'.replace('Android-free zone? No: ', ''),
    'fastlane/metadata/en-US/release_notes.txt': 'Fixed a crash on iPad.',
    'fastlane/metadata/android/en-US/title.txt': 'Snap Notes',
    'fastlane/metadata/android/en-US/full_description.txt': 'Works on Android and Google Play.',
    'fastlane/metadata/android/en-US/changelogs/100.txt': 'x'.repeat(900),
  });
  const g = runPrecheck(good, { now: AFTER_DUE });
  assert.deepEqual(g.findings.filter((x) => x.id.startsWith('store-metadata-')), []);
  rmSync(good, { recursive: true, force: true });

  // Limits are the documented ones.
  assert.equal(METADATA_LIMITS.ios['name.txt'].max, 30);
  assert.equal(METADATA_LIMITS.ios['keywords.txt'].max, 100);
  assert.equal(METADATA_LIMITS.android['short_description.txt'].max, 80);
});
