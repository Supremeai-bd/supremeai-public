// @vitest-environment node
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/unified-pipeline.yml', 'utf8');
const updater = workflow.split('  auto-update-open-prs:')[1].split('  warning-summary:')[0];

describe('Rank-one branch update workflow safety', () => {
  it('runs the hermetic Python mutation-contract suite in the PR test gate', () => {
    const result = spawnSync(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-m', 'unittest', 'discover', '-s', 'ops/ci', '-p', 'test_update_rank_one_pr.py'],
      { encoding: 'utf8', timeout: 15_000 }
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toMatch(/Ran [1-9]\d* tests/);
  });

  it('runs only on main pushes and serializes only the updater job', () => {
    expect(updater).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(updater).toContain('group: rank-one-branch-update-${{ github.repository }}');
    expect(updater).toContain('cancel-in-progress: false');
  });

  it('uses tested trusted code instead of a blanket update loop that swallows errors', () => {
    // বাংলা মন্তব্য: checkout এখন SHA-pinned (# v5 comment সহ) — tag literal নয়;
    // pinning guard: ops/ci/test_workflow_action_pinning.py
    expect(updater).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v5/);
    expect(updater).toContain('persist-credentials: false');
    expect(updater).toContain(
      'python3 -m unittest discover -s ops/ci -p test_update_rank_one_pr.py'
    );
    expect(updater).toContain('python3 ops/ci/update_rank_one_pr.py');
    expect(updater).not.toContain('gh pr update-branch');
    expect(updater).not.toContain('|| true');
    expect(updater).toContain('issues: write');
  });
});
