const isDevRuntime = (): boolean => {
  try {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    if (typeof metaEnv?.DEV === 'boolean') {
      return metaEnv.DEV;
    }
  } catch {
    // Ignore when evaluated outside Vite ESM
  }
  if (typeof process !== 'undefined' && process.env?.NODE_ENV) {
    return process.env.NODE_ENV !== 'production';
  }
  return false;
};

const runtimeConsole = globalThis.console;

export const log: (...args: unknown[]) => void = isDevRuntime()
  ? (...args: unknown[]) => runtimeConsole.info(...args)
  : () => {};

export const debug: (...args: unknown[]) => void = isDevRuntime()
  ? (...args: unknown[]) => runtimeConsole.debug(...args)
  : () => {};

export const warn = (...args: unknown[]): void => {
  runtimeConsole.warn(...args);
};

export const error = (...args: unknown[]): void => {
  runtimeConsole.error(...args);
};

export const logger = {
  log,
  debug,
  warn,
  error,
} as const;
