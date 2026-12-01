import { describe, expect, it, beforeEach } from 'vitest';
import {
  GIT_TOKENS_STORAGE_KEY,
  isTrustedOAuthMessageOrigin,
  loadGitTokens,
  saveGitTokens,
} from '../../services/gitExportService';
import { bundleMultiFileWebProject } from '../projectBundler';
import { executeVirtualPhpProject } from '../phpPreviewRuntime';
import { parseGitHubRepoSlug } from '../projectRepoUtils';
import { buildSrcdocRuntimeShims } from '../../shared/browserProxyHtml';
import { useCustomerStore } from '../../stores/useCustomerStore';

describe('CodeQL Security Remediations Regression Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    saveGitTokens({ githubToken: '', gitlabToken: '' });
  });

  it('never writes GitHub or GitLab personal access tokens to localStorage', () => {
    saveGitTokens({
      githubToken: 'gh_test_token_value_123',
      gitlabToken: 'gl_test_token_value_456',
      gitlabHost: 'https://gitlab.com',
      defaultGithubRepo: 'Supremeai-bd/supremeai-public',
      defaultGitlabProject: 'supremeai/public',
    });

    const rawStored = localStorage.getItem(GIT_TOKENS_STORAGE_KEY) || '';
    expect(rawStored).not.toContain('gh_test_token_value_123');
    expect(rawStored).not.toContain('gl_test_token_value_456');

    const loaded = loadGitTokens();
    expect(loaded.githubToken).toBe('gh_test_token_value_123');
    expect(loaded.gitlabToken).toBe('gl_test_token_value_456');
    expect(loaded.defaultGithubRepo).toBe('Supremeai-bd/supremeai-public');
  });

  it('validates OAuth postMessage origins using strict URL hostname parsing', () => {
    expect(isTrustedOAuthMessageOrigin(window.location.origin)).toBe(true);
    expect(
      isTrustedOAuthMessageOrigin('https://preview-123.supremeai-studio.pages.dev')
    ).toBe(true);
    expect(
      isTrustedOAuthMessageOrigin('https://supremeai-studio.pages.dev.evil.example')
    ).toBe(false);
    expect(isTrustedOAuthMessageOrigin('not-a-valid-url')).toBe(false);
  });

  it('escapes attribute-bearing closing </script ...> and </style ...> tags in preview bundlers', () => {
    const bundled = bundleMultiFileWebProject(
      [
        {
          path: 'index.html',
          content:
            '<!DOCTYPE html><html><head><link rel="stylesheet" href="styles.css"></head><body><div id="app"></div><script src="app.js"></script></body></html>',
        },
        {
          path: 'app.js',
          content: 'const x = "</script foo=\\"bar\\"><img src=x onerror=alert(1)>";',
        },
        {
          path: 'styles.css',
          content: 'body::after { content: "</style bar>"; }',
        },
      ],
      'index.html'
    );
    expect(bundled).not.toContain('</script foo=');
    expect(bundled).toContain('<\\/script foo=');
    expect(bundled).not.toContain('</style bar>');

    const phpRes = executeVirtualPhpProject({
      files: [
        {
          path: 'index.php',
          content:
            '<!DOCTYPE html><html><body><?php echo "hello"; ?><script src="inline.js"></script></body></html>',
        },
        {
          path: 'inline.js',
          content: 'const evil = "</script attr=1><img src=x>";',
        },
      ],
      entryPath: 'index.php',
    });
    expect(phpRes.html).not.toContain('</script attr=1>');
    expect(phpRes.html).toContain('<\\/script attr=1>');
  });

  it('rejects path-traversal and malformed segments in parseGitHubRepoSlug', () => {
    expect(parseGitHubRepoSlug('https://github.com/Supremeai-bd/supremeai-public')).toEqual({
      owner: 'Supremeai-bd',
      repo: 'supremeai-public',
      slug: 'Supremeai-bd/supremeai-public',
      normalizedUrl: 'https://github.com/Supremeai-bd/supremeai-public',
    });
    expect(parseGitHubRepoSlug('https://github.com/../admin')).toBeNull();
    expect(parseGitHubRepoSlug('https://github.com/owner/..')).toBeNull();
    expect(parseGitHubRepoSlug('https://evilgithub.com/owner/repo')).toBeNull();
    expect(parseGitHubRepoSlug('https://github.com/owner/repo%2f..')).toBeNull();
  });

  it('supports dedicated MessageChannel autofill-channel-init in wrapped proxy HTML', () => {
    const shims = buildSrcdocRuntimeShims('https://example.com/login', 'https://supremeai.bd');
    expect(shims.bodyInject).toContain('autofill-channel-init');
    expect(shims.bodyInject).toContain('autofill-credentials');
  });

  it('never writes plaintext user API keys into localStorage in useCustomerStore', async () => {
    await useCustomerStore.getState().addApiKey({
      name: 'Unit Test Key',
      provider: 'openai',
      maskedKey: 'sk-...9999',
      status: 'active',
      rawSecret: 'sk_test_example_placeholder',
    });
    expect(localStorage.getItem('supremeai_studio_api_keys')).toBeNull();
  });
});
