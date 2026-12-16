import { describe, expect, it } from 'vitest';
import { executeVirtualPhpProject } from './phpPreviewRuntime';

describe('executeVirtualPhpProject', () => {
  it('returns 404 when no PHP or project files exist', () => {
    const res = executeVirtualPhpProject({ files: [], entryPath: 'index.php' });
    expect(res.statusCode).toBe(404);
    expect(res.html).toContain('No PHP entry file found');
  });

  it('renders PHP echo expressions, $_GET query params, and htmlspecialchars escaping', () => {
    const res = executeVirtualPhpProject({
      files: [
        {
          path: 'index.php',
          language: 'php',
          content:
            '<?php $name = $_GET["name"] ?? "World"; echo "<h1>Hello " . htmlspecialchars($name) . "</h1>"; ?>',
        },
      ],
      entryPath: 'index.php',
      routeUrl: '/?name=<script>alert(1)</script>',
      method: 'GET',
    });

    expect(res.statusCode).toBe(200);
    expect(res.rawOutput).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.rawOutput).not.toContain('<script>alert(1)</script>');
  });

  it('dispatches POST form data via $_POST and routes to matching PHP files', () => {
    const res = executeVirtualPhpProject({
      files: [
        {
          path: 'index.php',
          language: 'php',
          content: '<?php echo "Home"; ?>',
        },
        {
          path: 'submit.php',
          language: 'php',
          content: '<?php $user = $_POST["user"] ?? "guest"; echo "Saved:" . $user; ?>',
        },
      ],
      entryPath: 'index.php',
      routeUrl: '/submit.php',
      method: 'POST',
      formData: { user: 'rakib' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.rawOutput).toContain('Saved:rakib');
  });
});
