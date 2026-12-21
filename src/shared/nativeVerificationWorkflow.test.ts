// @vitest-environment node
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BACKEND_ORIGIN } from '../config/platformEndpoints';

const workflow = readFileSync('.github/workflows/unified-pipeline.yml', 'utf8');
const section = (start: string, end: string) => workflow.split(start)[1].split(end)[0];
const condition = (source: string) => {
  const line = source.split('\n').find((value) => value.trim().startsWith('if:'));
  if (!line) throw new Error('Missing workflow condition');
  return line
    .trim()
    .slice(3)
    .trim()
    .replace(/^\$\{\{\s*|\s*\}\}$/g, '');
};
const webDeploy = condition(
  section('      - name: Deploy to Cloudflare Pages', '      - name: Upload Web')
);
const release = condition(section('  publish-unified-release:', '  deploy-admin-redirect:'));
const admin = condition(section('  deploy-admin-redirect:', '  pr-landing-decision:'));

function allowed(
  expression: string,
  event: string,
  ref: string,
  verificationOnly: boolean,
  publishRelease = true,
  smartGuardOutputs: Record<string, string> = {
    build_web: 'true',
    build_desktop: 'false',
    build_android: 'false',
    build_vsix: 'true',
    scan_js: 'true',
    scan_rust: 'true',
    deploy_admin_redirect: 'true',
    sync_patches: 'true',
  },
  releasePreflightResult = 'success'
) {
  // বাংলা মন্তব্য: অ্যাপ নয়—স্থির workflow condition-এর প্রকৃত event/input truth table যাচাই।
  // YAML key `smart-pr-guard` / `ci-twin-parity` contains hyphens, so transform `needs.foo-bar.` -> `needs['foo-bar'].`
  const jsExpr = expression.replace(/needs\.([a-z0-9-]+)\./gi, "needs['$1'].");
  return Boolean(
    runInNewContext(jsExpr, {
      github: { event_name: event, ref },
      inputs: {
        verification_only: verificationOnly,
        build_native: true,
        publish_release: publishRelease,
      },
      needs: {
        'smart-pr-guard': { result: 'success', outputs: smartGuardOutputs },
        'ci-twin-parity': { result: 'success', outputs: {} },
        'release-preflight': { result: releasePreflightResult, outputs: {} },
      },
      cancelled: () => false,
      always: () => true,
      env: { CLOUDFLARE_API_TOKEN: 'test', CLOUDFLARE_ACCOUNT_ID: 'test' },
      startsWith: (value: string, prefix: string) => value.startsWith(prefix),
    })
  );
}

describe('Native verification-only workflow safety', () => {
  it('pins the Rust and JavaScript Tauri runtime to the same release', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    const version = pkg.dependencies['@tauri-apps/api'];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devDependencies['@tauri-apps/cli']).toBe(version);
    expect(lock.packages['node_modules/@tauri-apps/api'].version).toBe(version);
    expect(lock.packages['node_modules/@tauri-apps/cli'].version).toBe(version);
    const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8');
    const rustVersions = [...cargo.matchAll(/^tauri = \{ version = "([^"]+)"/gm)].map(
      (match) => match[1]
    );
    expect(rustVersions).toEqual([`=${version}`, `=${version}`]);
  });

  it('declares explicit safe boolean dispatch inputs (publish_release defaults to false)', () => {
    const input = section('      verification_only:', '      build_native:');
    expect(input).toContain('type: boolean');
    expect(input).toContain('default: false');

    const pubInput = section('      publish_release:', '      draft:');
    expect(pubInput).toContain('type: boolean');
    expect(pubInput).toContain('default: false');
  });

  it.each([webDeploy, release, admin])(
    'blocks deployment/publication even if publish_release is true: %s',
    (expression) => {
      for (const ref of ['refs/heads/main', 'refs/heads/arena/test', 'refs/tags/v2.5.1']) {
        expect(allowed(expression, 'workflow_dispatch', ref, true)).toBe(false);
      }
    }
  );

  it('preserves normal production push/release behavior and PR isolation', () => {
    expect(allowed(webDeploy, 'push', 'refs/heads/main', false)).toBe(true);
    expect(allowed(admin, 'push', 'refs/heads/main', false)).toBe(true);
    expect(allowed(release, 'push', 'refs/tags/v2.5.1', false)).toBe(true);
    expect(allowed(release, 'workflow_dispatch', 'refs/heads/main', false, false)).toBe(false);
    for (const expression of [webDeploy, release, admin]) {
      expect(allowed(expression, 'pull_request', 'refs/pull/457/merge', false)).toBe(false);
    }
  });

  it('keeps all 4 platform jobs smartly gated by detect_build_targets.py on main merges & PRs', () => {
    expect(workflow).toContain('python3 ops/ci/detect_build_targets.py');
    const webCond = condition(section('  build-web:', '      - name: Checkout Repository'));
    const winCond = condition(section('  build-desktop-windows:', '  build-android-tauri-apk:'));
    const apkCond = condition(section('  build-android-tauri-apk:', '  build-vscode-vsix:'));
    const vsixCond = condition(section('  build-vscode-vsix:', '  publish-unified-release:'));

    // Main merge when UI (`src/**`) changed -> Web + Desktop EXE + Android APK build, VSIX skips!
    const uiMergeOutputs = {
      build_web: 'true',
      build_desktop: 'true',
      build_android: 'true',
      build_vsix: 'false',
    };

    // B6 provider circuit breaker blocks every release platform; ordinary PRs skip only the probe.
    const allPlatforms = { ...uiMergeOutputs, build_vsix: 'true' };
    for (const expr of [webCond, winCond, apkCond, vsixCond, release]) {
      expect(allowed(expr, 'push', 'refs/tags/v2.5.1', false, true, allPlatforms)).toBe(true);
      expect(allowed(expr, 'push', 'refs/tags/v2.5.1', false, true, allPlatforms, 'failure')).toBe(
        false
      );
    }
    expect(
      allowed(
        webCond,
        'pull_request',
        'refs/pull/1014/merge',
        false,
        false,
        allPlatforms,
        'skipped'
      )
    ).toBe(true);
    expect(allowed(webCond, 'push', 'refs/heads/main', false, false, uiMergeOutputs)).toBe(true);
    expect(allowed(winCond, 'push', 'refs/heads/main', false, false, uiMergeOutputs)).toBe(true);
    expect(allowed(apkCond, 'push', 'refs/heads/main', false, false, uiMergeOutputs)).toBe(true);
    expect(allowed(vsixCond, 'push', 'refs/heads/main', false, false, uiMergeOutputs)).toBe(false);

    // Main merge when ONLY docs changed -> all 4 builds skip!
    const docsOnlyOutputs = {
      build_web: 'false',
      build_desktop: 'false',
      build_android: 'false',
      build_vsix: 'false',
    };
    expect(allowed(webCond, 'push', 'refs/heads/main', false, false, docsOnlyOutputs)).toBe(false);
    expect(allowed(winCond, 'push', 'refs/heads/main', false, false, docsOnlyOutputs)).toBe(false);
    expect(allowed(apkCond, 'push', 'refs/heads/main', false, false, docsOnlyOutputs)).toBe(false);
    expect(allowed(vsixCond, 'push', 'refs/heads/main', false, false, docsOnlyOutputs)).toBe(false);

    // Scheduled weekly smoke -> all 4 run even when smart-pr-guard is skipped!
    for (const expr of [webCond, winCond, apkCond, vsixCond]) {
      expect(allowed(expr, 'schedule', 'refs/heads/main', false, false, docsOnlyOutputs)).toBe(
        true
      );
    }

    for (const [start, end] of [
      ['  build-desktop-windows:', '  build-android-tauri-apk:'],
      ['  build-android-tauri-apk:', '  build-vscode-vsix:'],
    ]) {
      expect(
        allowed(condition(section(start, end)), 'workflow_dispatch', 'refs/heads/arena/test', true)
      ).toBe(true);
    }
    const windows = section('  build-desktop-windows:', '  build-android-tauri-apk:');
    expect(windows).toContain(
      'cargo test --locked --manifest-path src-tauri/Cargo.toml --lib polling_tests -- --nocapture'
    );
    expect(windows.indexOf('cargo test')).toBeLessThan(windows.indexOf('npm run tauri -- build'));
    expect(windows).toContain(
      'cargo test --locked --manifest-path src-tauri/Cargo.toml --lib bounded_response_tests -- --nocapture'
    );
    expect(windows).toContain('--lib auth_recovery_tests -- --nocapture');
    expect(windows).toContain('src-tauri/tauri.conf.json -- --locked');
    expect(workflow).toContain('android build --apk --target aarch64 --ci -- --locked');
    expect(workflow).not.toContain('cargo generate-lockfile');
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.scripts.tauri).toContain('native:lock');
    expect(pkg.scripts['build:app']).toContain('native:lock');
    expect(pkg.scripts['tauri:build']).toContain('-- --locked');
    expect(pkg.scripts['tauri:android:build']).toContain('-- --locked');
    expect(workflow).toContain('node --test scripts/sync-versions.test.mjs');
    expect(workflow).toContain('python3 ops/ci/pr_landing_gate.py');
    expect(workflow).toContain('hold:admin-approval');
    expect(workflow).toContain('OWNER_REVIEW');
  });

  it('surfaces failed packaging output and still returns a nonzero exit status', () => {
    const windows = section('  build-desktop-windows:', '  build-android-tauri-apk:');
    const packaging = windows.split('      - name: Build Tauri NSIS & MSI Installers')[1];
    const script = packaging
      .split('        run: |\n')[1]
      .split('\n      - name:')[0]
      .replace(/^ {10}/gm, '')
      .replace(
        'npm run tauri -- build --config src-tauri/tauri.conf.json',
        `bash -c 'echo "simulated packaging failure"; exit 7'`
      );
    const temp = mkdtempSync(join(tmpdir(), 'native-build-test-'));
    try {
      const result = spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: { ...process.env, RUNNER_TEMP: temp },
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('::error title=Windows installer build::');
      expect(result.stdout).toContain('simulated packaging failure');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

// বাংলা মন্তব্য: আসল signing shell mocked tools দিয়ে চালাই; কোনো private key বা Android SDK লাগে না।
describe('Android release certificate policy', () => {
  const signing = section('      - name: Sign Android APK', '      - name: Upload Android APK');
  const script = signing.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  const keys = [
    'ANDROID_KEYSTORE_BASE64',
    'ANDROID_KEYSTORE_PASSWORD',
    'ANDROID_KEY_ALIAS',
    'ANDROID_KEY_PASSWORD',
  ];

  function sign(verificationOnly: string, missing?: string) {
    const temp = mkdtempSync(join(tmpdir(), 'android-signing-test-'));
    try {
      const tools = join(temp, 'sdk/build-tools/35');
      mkdirSync(tools, { recursive: true });
      mkdirSync(join(temp, 'bin'));
      mkdirSync(join(temp, 'src-tauri/gen/android/app/build/outputs/apk'), { recursive: true });
      writeFileSync(
        join(temp, 'src-tauri/gen/android/app/build/outputs/apk/app-unsigned.apk'),
        'fixture'
      );
      for (const [file, source] of [
        [join(tools, 'zipalign'), '#!/bin/bash\ncp "$4" "$5"\n'],
        [
          join(tools, 'apksigner'),
          '#!/bin/bash\nif [ "$1" = sign ]; then while [ "$1" != --out ]; do shift; done; cp "$3" "$2"; fi\n',
        ],
        [join(temp, 'bin/keytool'), '#!/bin/bash\necho mock-keytool-called\n'],
      ]) {
        writeFileSync(file, source);
        chmodSync(file, 0o755);
      }
      const secrets = Object.fromEntries(
        keys.map((key) => [key, key === 'ANDROID_KEYSTORE_BASE64' ? 'Zml4dHVyZQ==' : 'fixture'])
      );
      if (missing) secrets[missing] = '';
      return spawnSync('bash', ['-c', script], {
        cwd: temp,
        encoding: 'utf8',
        env: {
          ...process.env,
          ...secrets,
          VERIFICATION_ONLY: verificationOnly,
          ANDROID_HOME: join(temp, 'sdk'),
          RUNNER_TEMP: temp,
          PATH: `${join(temp, 'bin')}:${process.env.PATH}`,
        },
      });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }

  it.each(keys)('fails closed before generating a release key when %s is missing', (missing) => {
    const result = sign('false', missing);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Stable Android signing secrets are required');
    expect(result.stdout).not.toContain('mock-keytool-called');
  });

  it('rejects a missing or non-boolean verification opt-in', () => {
    for (const value of ['', '1', 'TRUE']) {
      expect(sign(value, keys[0]).status).toBe(1);
    }
    expect(signing).toContain(
      "github.event_name == 'workflow_dispatch' && inputs.publish_release == true"
    );
  });

  it('allows ephemeral signing only in the already non-publishing verification lane', () => {
    const result = sign('true', keys[0]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('mock-keytool-called');
    expect(result.stdout).toContain('Verification-only APK uses an ephemeral certificate');
  });

  it('uses configured stable credentials without generating a new key', () => {
    const result = sign('false');
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain('mock-keytool-called');
  });
});

// বাংলা মন্তব্য: preflight ধাপ ভারী বিল্ডের আগে secrets যাচাই করে — mocked keytool দিয়ে আসল shell চালাই।
describe('Android signing preflight (fail fast)', () => {
  const job = section('  build-android-tauri-apk:', '  build-vscode-vsix:');
  const step = section(
    '      - name: Preflight Android Release Signing Secrets',
    '      - name: Setup Node.js 24'
  );
  const preflightScript = step.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  const complete = {
    ANDROID_KEYSTORE_BASE64: 'a2V5c3RvcmU=',
    ANDROID_KEYSTORE_PASSWORD: 'store-pass',
    ANDROID_KEY_ALIAS: 'supremeai',
    ANDROID_KEY_PASSWORD: 'key-pass',
  };

  function preflight(overrides: Record<string, string>, keytoolExit = 0) {
    const dir = mkdtempSync(join(tmpdir(), 'android-preflight-test-'));
    try {
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin/keytool'), `#!/bin/bash\nexit ${keytoolExit}\n`);
      chmodSync(join(dir, 'bin/keytool'), 0o755);
      return spawnSync('bash', ['-c', preflightScript], {
        encoding: 'utf8',
        env: {
          ...process.env,
          ...complete,
          VERIFICATION_ONLY: 'false',
          ...overrides,
          RUNNER_TEMP: dir,
          PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('runs right after checkout, before any toolchain setup or build', () => {
    const order = [
      '      - name: Checkout Repository',
      '      - name: Preflight Android Release Signing Secrets',
      '      - name: Setup Node.js 24',
      '      - name: Initialize & Build Tauri v2 Android Release APK',
      '      - name: Sign Android APK',
    ].map((name) => job.indexOf(name));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // #1792 + #1007: fail-fast (VERIFICATION_ONLY=false) only when NOT verification_only
    // and triggered by v* tag push or explicit publish_release=true dispatch;
    // every other run degrades safely to an ephemeral-cert warning.
    expect(step).toContain('!inputs.verification_only');
    expect(step).toContain("startsWith(github.ref, 'refs/tags/v')");
    expect(step).toContain(
      "github.event_name == 'workflow_dispatch' && inputs.publish_release == true"
    );
    const exprMatch = step.match(/VERIFICATION_ONLY:\s*\$\{\{\s*(.+?)\s*\}\}/);
    expect(exprMatch).not.toBeNull();
    const evalVerifyOnly = (
      event: string,
      ref: string,
      verificationOnly: boolean,
      publishRelease: boolean
    ) =>
      String(
        runInNewContext(exprMatch![1], {
          github: { event_name: event, ref },
          inputs: { verification_only: verificationOnly, publish_release: publishRelease },
          startsWith: (v: string, p: string) => v.startsWith(p),
        })
      );
    // Default manual dispatch (verification_only=false, publish_release=false) -> 'true' (safe smoke)
    expect(evalVerifyOnly('workflow_dispatch', 'refs/heads/main', false, false)).toBe('true');
    // Explicit verification_only=true EVEN IF publish_release=true -> 'true' (safe smoke)
    expect(evalVerifyOnly('workflow_dispatch', 'refs/heads/main', true, true)).toBe('true');
    // Explicit publish_release=true with verification_only=false -> 'false' (requires real keystore)
    expect(evalVerifyOnly('workflow_dispatch', 'refs/heads/main', false, true)).toBe('false');
    // Tag push -> 'false' (requires real keystore)
    expect(evalVerifyOnly('push', 'refs/tags/v2.5.5', false, false)).toBe('false');
  });

  it('names every missing secret and fails a release run', () => {
    const result = preflight({ ANDROID_KEYSTORE_BASE64: '', ANDROID_KEY_PASSWORD: '' });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Android signing secrets missing');
    expect(result.stdout).toContain('ANDROID_KEYSTORE_BASE64 ANDROID_KEY_PASSWORD');
  });

  it('only warns in the non-publishing verification lane', () => {
    const result = preflight({ ANDROID_KEY_ALIAS: '', VERIFICATION_ONLY: 'true' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('::warning::');
  });

  it('rejects a keystore that is not valid base64', () => {
    const result = preflight({ ANDROID_KEYSTORE_BASE64: '%%%not-base64%%%' });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Android keystore invalid');
  });

  it('rejects a wrong password or alias via keytool', () => {
    const result = preflight({}, 1);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Android keystore mismatch');
  });

  it('passes when all four secrets are present and the keystore opens', () => {
    const result = preflight({});
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('keystore verified');
  });
});

// বাংলা মন্তব্য: CodeQL-এর নিরাপত্তা পরীক্ষা এক pipeline-এর মালিকানায় থাকবে; ট্রিগার বাদ যাবে না।
describe('Unified CodeQL workflow ownership', () => {
  it('has exactly one workflow performing CodeQL initialization and analysis', () => {
    const owners = readdirSync('.github/workflows').filter((file) => {
      if (!/\.ya?ml$/.test(file)) return false;
      return /uses:\s*github\/codeql-action\/(?:init|analyze)@/.test(
        readFileSync(`.github/workflows/${file}`, 'utf8')
      );
    });
    expect(owners).toEqual(['unified-pipeline.yml']);
    const codeqlActionRef = '536ab0cf61cdc964bbc218ac93b5274e7c297b2c'; // v4.39.7 (dependabot #1146 bump — pin follows workflow)
    const codeql = section('  codeql:', '  codeql-rust:');
    const rustCodeql = section('  codeql-rust:', '  rust-dependency-audit:');
    for (const analysis of [codeql, rustCodeql]) {
      expect(analysis).toContain(`github/codeql-action/init@${codeqlActionRef}`);
      expect(analysis).toContain(`github/codeql-action/analyze@${codeqlActionRef}`);
      expect(analysis).toContain('queries: security-extended');
    }
    expect(codeql).toContain("name: 'Analyze (javascript-typescript)'");
    expect(rustCodeql).toContain("name: 'Analyze (rust)'");
  });

  it('keeps PR, main-push, scheduled and manual scans but skips unaffected language CodeQL & non-main pushes', () => {
    const jsExpr = condition(section('  codeql:', '  codeql-rust:'));
    const rustExpr = condition(section('  codeql-rust:', '  rust-dependency-audit:'));
    for (const event of ['pull_request', 'schedule', 'workflow_dispatch', 'push']) {
      expect(allowed(jsExpr, event, 'refs/heads/main', false)).toBe(true);
      expect(allowed(rustExpr, event, 'refs/heads/main', false)).toBe(true);
    }
    // UI-only PR skips the 5.5-minute Rust CodeQL scan while running JS CodeQL
    const uiOnly = {
      build_web: 'true',
      build_desktop: 'false',
      build_android: 'false',
      build_vsix: 'false',
      scan_js: 'true',
      scan_rust: 'false',
      deploy_admin_redirect: 'false',
      sync_patches: 'false',
    };
    expect(allowed(jsExpr, 'pull_request', 'refs/pull/1008/merge', false, false, uiOnly)).toBe(
      true
    );
    expect(allowed(rustExpr, 'pull_request', 'refs/pull/1008/merge', false, false, uiOnly)).toBe(
      false
    );

    expect(allowed(jsExpr, 'push', 'refs/heads/feature', false)).toBe(false);
    expect(allowed(jsExpr, 'push', 'refs/tags/v2.5.1', false)).toBe(false);
  });
});

// বাংলা মন্তব্য: Pages static origin-এ /api/live websocket নেই; deploy-তে explicit backend লাগবে।
describe('Live Voice Web build wiring', () => {
  it('injects the repository-configured WebSocket endpoint with the canonical backend fallback', () => {
    const build = section(
      '      - name: Sync Version, Test & Build Web Bundle',
      '      - name: Deploy to Cloudflare Pages'
    );
    const configured = build.match(
      /VITE_WS_BASE_URL:\s*\$\{\{\s*vars\.SUPREMEAI_BACKEND_WS_URL\s*\|\|\s*'([^']+)'\s*\}\}/
    );
    expect(configured).not.toBeNull();
    expect(configured?.[1]).toBe(DEFAULT_BACKEND_ORIGIN.replace(/^http/i, 'ws'));
  });
});
