import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../../..');
const ANDROID_MANIFEST_PATH = resolve(
  REPO_ROOT,
  'src-tauri/gen/android/app/src/main/AndroidManifest.xml'
);
const ANDROID_STRINGS_PATH = resolve(
  REPO_ROOT,
  'src-tauri/gen/android/app/src/main/res/values/strings.xml'
);
const ANDROID_BUILD_GRADLE_PATH = resolve(REPO_ROOT, 'src-tauri/gen/android/app/build.gradle.kts');

// বাংলা মন্তব্য: Google Play Protect Enhanced Fraud Protection সাইডলোড করা APK-তে এই পারমিশনগুলো
// থাকলে ইনস্টল সরাসরি হার্ড-ব্লক করে দেয় ("This app can request access to sensitive data")।
const PLAY_PROTECT_BLOCKED_SIDELOAD_PERMISSIONS = [
  'BIND_NOTIFICATION_LISTENER_SERVICE',
  'NotificationListenerService',
  'BIND_ACCESSIBILITY_SERVICE',
  'AccessibilityService',
  'RECEIVE_SMS',
  'READ_SMS',
  'SEND_SMS',
  'READ_CALL_LOG',
  'PROCESS_OUTGOING_CALLS',
  'SYSTEM_ALERT_WINDOW',
  'REQUEST_INSTALL_PACKAGES',
];

describe('Android APK Google Play Protect sideload safety guard', () => {
  it('never declares Enhanced Fraud Protection blocked permissions or services in AndroidManifest.xml', () => {
    const manifest = readFileSync(ANDROID_MANIFEST_PATH, 'utf8');
    for (const forbidden of PLAY_PROTECT_BLOCKED_SIDELOAD_PERMISSIONS) {
      expect(manifest).not.toContain(forbidden);
    }
    expect(manifest).toContain('android.permission.INTERNET');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toContain('android.hardware.microphone');
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
    const gitignore = readFileSync(resolve(REPO_ROOT, '.gitignore'), 'utf8');
    // বাংলা মন্তব্য: Play Protect-এর সঙ্গে lock ignore-এর সম্পর্ক নেই; reproducible native dependency graph চাই।
    expect(gitignore.split(/\r?\n/)).not.toContain('src-tauri/Cargo.lock');
    expect(existsSync(resolve(REPO_ROOT, 'src-tauri/Cargo.lock'))).toBe(true);
  });

  it('excludes NotificationListenerService spyware-heuristic bytecode classes from the Android source tree', () => {
    const removedBridgeService = resolve(
      REPO_ROOT,
      'src-tauri/gen/android/app/src/main/java/com/supremeai/desktop/bridge/NotificationBridgeService.kt'
    );
    expect(existsSync(removedBridgeService)).toBe(false);
  });

  it('ships official SupremeAI Studio branding and stable Android targetSdk', () => {
    const stringsXml = readFileSync(ANDROID_STRINGS_PATH, 'utf8');
    expect(stringsXml).toContain('>SupremeAI Studio<');
    expect(stringsXml).not.toContain('SupremeAI Desktop');

    const buildGradle = readFileSync(ANDROID_BUILD_GRADLE_PATH, 'utf8');
    expect(buildGradle).toContain('targetSdk = 35');

    const adaptiveLauncher = resolve(
      REPO_ROOT,
      'src-tauri/gen/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'
    );
    expect(existsSync(adaptiveLauncher)).toBe(true);
  });
});
