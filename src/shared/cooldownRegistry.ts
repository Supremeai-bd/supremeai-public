export interface CooldownEntry<Reason> {
  untilMs: number;
  reason: Reason;
}

/** Shared time-window mechanics for engine/provider cooldown registries. */
export class TimedCooldownRegistry<Reason> {
  private readonly entries = new Map<string, CooldownEntry<Reason>>();

  isCoolingDown(key: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (nowMs >= entry.untilMs) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  remainingSeconds(key: string, nowMs: number = Date.now()): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    return Math.max(0, Math.ceil((entry.untilMs - nowMs) / 1000));
  }

  protected setCooldown(
    key: string,
    reason: Reason,
    cooldownSeconds: number,
    nowMs: number
  ): number {
    if (cooldownSeconds > 0) {
      this.entries.set(key, {
        untilMs: nowMs + cooldownSeconds * 1000,
        reason,
      });
    }
    return cooldownSeconds;
  }

  protected clearCooldown(key: string): void {
    this.entries.delete(key);
  }

  markSuccess(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
