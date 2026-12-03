// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
  publishRelease = true
) {
  // বাংলা মন্তব্য: অ্যাপ নয়—স্থির workflow condition-এর প্রকৃত event/input truth table যাচাই।
  return Boolean(
    runInNewContext(expression, {
      github: { event_name: event, ref },
      inputs: {
        verification_only: verificationOnly,
        build_native: true,
        publish_release: publishRelease,
      },
      env: { CLOUDFLARE_API_TOKEN: 'test', CLOUDFLARE_ACCOUNT_ID: 'test' },
      startsWith: (value: string, prefix: string) => value.startsWith(prefix),
    })
  );
}

describe('Native verification-only workflow safety', () => {
  it('keeps the committed Tauri config parseable by strict Node JSON consumers', () => {
    // বাংলা মন্তব্য: PowerShell UTF-8 BOM যেন preflight parser ভেঙে না দেয়।
    const raw = readFileSync('src-tauri/tauri.conf.json', 'utf8');
    const config = JSON.parse(raw);
    expect(raw.charCodeAt(0)).not.toBe(0xfeff);
    expect(config.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
  });

  it('passes the actual version/contract preflight with the committed native config', () => {
    const result = spawnSync(process.execPath, ['scripts/sync-versions.mjs', '--check'], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr || result.stdout).toBe(0);
  });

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

  it('declares an explicit boolean dispatch input', () => {
    const input = section('      verification_only:', '      build_native:');
    expect(input).toContain('type: boolean');
    expect(input).toContain('default: false');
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

  it('keeps both native jobs available for verification and runs Rust polling tests before installers', () => {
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
      'cargo test --manifest-path src-tauri/Cargo.toml --lib polling_tests -- --nocapture'
    );
    expect(windows.indexOf('cargo test')).toBeLessThan(windows.indexOf('npm run tauri -- build'));
    expect(workflow).toContain('decision=OWNER_REVIEW');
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
    const codeql = section('  codeql:', '  build-web:');
    expect(codeql).toContain('github/codeql-action/init@v4');
    expect(codeql).toContain('github/codeql-action/analyze@v4');
    expect(codeql).toContain('queries: security-extended');
    expect(codeql).toContain("name: 'Analyze (javascript-typescript)'");
  });

  it('keeps PR, main-push, scheduled and manual scans but excludes non-main pushes', () => {
    const expression = condition(section('  codeql:', '  build-web:'));
    for (const event of ['pull_request', 'schedule', 'workflow_dispatch', 'push']) {
      expect(allowed(expression, event, 'refs/heads/main', false)).toBe(true);
    }
    expect(allowed(expression, 'push', 'refs/heads/feature', false)).toBe(false);
    expect(allowed(expression, 'push', 'refs/tags/v2.5.1', false)).toBe(false);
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
