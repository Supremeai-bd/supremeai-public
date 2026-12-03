// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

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
    expect(windows.indexOf('cargo test')).toBeLessThan(
      windows.indexOf('run: npm run tauri -- build')
    );
    expect(workflow).toContain('decision=OWNER_REVIEW');
  });
});
