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
// OA-007 (owner decision, 2026-12-24): NotificationListenerService একমাত্র ব্যতিক্রম —
// Universal Inbox-এর WhatsApp/Messenger/Instagram sync-এর official user-permission দরজা
// হিসেবে পুনরায় যোগ করা হয়েছে; SMS/Accessibility/Call-log নিষেধাজ্ঞা অপরিবর্তিত।
const PLAY_PROTECT_BLOCKED_SIDELOAD_PERMISSIONS = [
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
    // বাংলা (OA-007): bridge service + reply receiver + POST_NOTIFICATIONS উপস্থিত থাকতে হবে।
    expect(manifest).toContain('android:name=".bridge.NotificationBridgeService"');
    expect(manifest).toContain(
      'android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"'
    );
    expect(manifest).toContain('android.service.notification.NotificationListenerService');
    expect(manifest).toContain('android:name=".bridge.ReplyReceiver"');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toContain('android.hardware.microphone');
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
    const gitignore = readFileSync(resolve(REPO_ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toContain('src-tauri/Cargo.lock');
  });

  it('ships the OA-007 Kotlin bridge sources wired to the T5a sync contract', () => {
    const bridgeDir = resolve(
      REPO_ROOT,
      'src-tauri/gen/android/app/src/main/java/com/supremeai/desktop/bridge'
    );
    for (const file of [
      'NotificationBridgeService.kt',
      'BridgeSyncClient.kt',
      'BridgeStore.kt',
      'BridgePrefs.kt',
      'Replies.kt',
    ]) {
      expect(existsSync(resolve(bridgeDir, file)), `missing bridge source ${file}`).toBe(true);
    }
    const syncClient = readFileSync(resolve(bridgeDir, 'BridgeSyncClient.kt'), 'utf8');
    expect(syncClient).toContain('/api/v1/devices/register');
    expect(syncClient).toContain('/api/v1/devices/sync');
    const listener = readFileSync(resolve(bridgeDir, 'NotificationBridgeService.kt'), 'utf8');
    expect(listener).toContain('NotificationListenerService()');
    const replies = readFileSync(resolve(bridgeDir, 'Replies.kt'), 'utf8');
    expect(replies).toContain('RemoteInput');
    // বাংলা: whitelist-এর বাইরের প্যাকেজ capture নয় — official user apps ছাড়া কিছুই নয়।
    expect(listener).toContain('com.whatsapp');
    expect(listener).toContain('com.facebook.orca');
    expect(listener).toContain('com.instagram.android');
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
