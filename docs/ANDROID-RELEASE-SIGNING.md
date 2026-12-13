# Android Release Signing (APK)

> বাংলা সারাংশ: রিলিজ APK সবসময় একই স্থায়ী key দিয়ে sign হতে হবে — নইলে ফোনে update
> ("App not installed") ভেঙে যায়। তাই PR #570 থেকে রিলিজে ephemeral key নিষিদ্ধ। নিচের
> ৪টা repository secret না থাকলে `3/4 Auto-Build Tauri v2 Android APK` job শুরুতেই
> (Preflight ধাপে, ~১০ সেকেন্ডে) fail করে।

## Required repository secrets

| Secret                      | Value                                                                  |
| --------------------------- | ---------------------------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | `base64 -w0` of the release keystore file                              |
| `ANDROID_KEYSTORE_PASSWORD` | keystore (store) password                                              |
| `ANDROID_KEY_ALIAS`         | key alias inside the keystore (e.g. `supremeai`)                       |
| `ANDROID_KEY_PASSWORD`      | key password — for PKCS12 keystores this must equal the store password |

## One-time setup (repo admin, on a trusted machine)

```bash
keytool -genkeypair -v -keystore supremeai-release.keystore -alias supremeai \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=SupremeAI, OU=Mobile, O=SupremeAI, L=Dhaka, S=Dhaka, C=BD"

R=Supremeai-bd/supremeai-public
base64 -w0 supremeai-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64 --repo $R
gh secret set ANDROID_KEYSTORE_PASSWORD --repo $R
gh secret set ANDROID_KEY_PASSWORD --repo $R
gh secret set ANDROID_KEY_ALIAS --repo $R --body supremeai
```

On macOS use `base64 -i supremeai-release.keystore` instead of `base64 -w0`.

- Back up the keystore and passwords offline. Losing them means no future APK can update installed apps.
- Never commit the keystore or paste it into chats, issues or PRs.
- APKs up to v2.5.4 were signed with throwaway keys, so users must uninstall once before installing the first stably signed APK; later updates install normally.

## What the pipeline checks

1. **Preflight** (right after checkout): on `v*` tag pushes or manual dispatches with `publish_release=true` (and `verification_only=false`), all four secrets must be present, the base64 must decode to a non-empty file, and `keytool -list` must open it with the store password and alias.
2. **Sign Android APK**: the same no-ephemeral-key policy is enforced again before `apksigner` runs (defence in depth).

Default manual `workflow_dispatch` runs (`publish_release=false`), `verification_only=true` runs, and scheduled smoke runs never publish a GitHub Release, so they sign with an ephemeral key and emit a warning instead of failing CI.
