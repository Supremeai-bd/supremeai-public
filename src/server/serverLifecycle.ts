import type http from 'http';
import type { ViteServerPromise } from './frontendServing';

/**
 * বাংলা মন্তব্য: server.ts থেকে আলাদা করা process/server lifecycle (আচরণ অপরিবর্তিত)।
 * listen error → exit(1); SIGTERM/SIGINT → graceful close (Vite সহ);
 * P1 #588 #10 — uncaughtException-এ graceful shutdown (exit 1; 3s পর force-exit),
 * shutdown hook তৈরি হওয়ার আগে হলে সরাসরি exit(1)।
 */
let fatalShutdown: ((exitCode: number) => void) | null = null;

/** Module load-এই ডাকতে হবে (startServer-এর আগে), যেন boot-কালীন exception-ও ধরা পড়ে। */
export function installProcessFailureHandlers(): void {
  process.on('unhandledRejection', (reason) => {
    console.error('[Process] Unhandled promise rejection:', reason);
  });

  process.on('uncaughtException', (error) => {
    console.error('[Process] Uncaught exception:', error);
    console.error('[Process] Graceful shutdown initiated after uncaught exception (exit code 1).');
    if (fatalShutdown) fatalShutdown(1);
    else process.exit(1);
  });
}

export function startServerLifecycle(
  server: http.Server,
  opts: { port: number; viteServerPromise: ViteServerPromise }
): void {
  // Long-task-safe HTTP timeouts: keepAlive exceeds typical 60s LB idle windows,
  // and requestTimeout allows up to 10m for SSE streams and deep autonomous runs.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  server.requestTimeout = 600_000;

  server.on('error', (err) => {
    console.error('SupremeAI Studio Server listen error:', err);
    process.exit(1);
  });

  server.listen(opts.port, '0.0.0.0', () => {
    console.log(`SupremeAI Studio Server listening on http://0.0.0.0:${opts.port}`);
  });

  const shutdown = async (exitCode = 0) => {
    try {
      server.close();
      if (opts.viteServerPromise) {
        const vite = await opts.viteServerPromise.catch(() => null);
        await vite?.close();
      }
    } finally {
      process.exit(exitCode);
    }
  };

  fatalShutdown = (exitCode) => {
    setTimeout(() => process.exit(exitCode), 3_000);
    void shutdown(exitCode);
  };

  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
}
