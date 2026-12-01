// Scheduling policy: retry backoff, adaptive connections per transfer,
// provider cooldowns (Google Drive), folder concurrency and connection budgets.
import {setTimeout as delay} from 'node:timers/promises';

export const LIMITS = {
  normalConnections: 8, brutalConnections: 16, maxConnections: 16,
  folderFiles: {normal: 3, brutal: 4}, folderBudget: {normal: 16, brutal: 24},
  drive: {files: 2, connections: 2},
  stepUpMs: 60000, backoffCapS: 60
};

export function backoffSeconds(attempt, wait = 0, random = Math.random) {
  const base = Math.min(LIMITS.backoffCapS, 3 * 2 ** Math.min(attempt, 6));
  return Math.min(Math.max(wait, base), Math.max(wait, LIMITS.backoffCapS)) + Math.floor(random() * 3);
}

// Adaptive connections (plan 5.3): halve on 429/503/refused bursts (never
// below 2 unless the target itself is lower), step back up by 2 after 60 s
// without errors. Never permanently pinned to 1.
export class Adaptive {
  constructor(target, {now = Date.now, stepUpMs = LIMITS.stepUpMs} = {}) {
    this.target = Math.max(1, target);
    this.current = this.target;
    this.now = now;
    this.stepUpMs = stepUpMs;
    this.calmSince = now();
  }
  floor() { return Math.min(2, this.target); }
  error() {
    this.current = Math.max(this.floor(), Math.floor(this.current / 2));
    this.calmSince = this.now();
    return this.current;
  }
  // Returns the new connection count when it changed, otherwise 0.
  tick() {
    if (this.current >= this.target || this.now() - this.calmSince < this.stepUpMs) return 0;
    this.current = Math.min(this.target, this.current + 2);
    this.calmSince = this.now();
    return this.current;
  }
  retarget(target) {
    this.target = Math.max(1, target);
    if (this.current > this.target) this.current = this.target;
  }
}

// Google Drive cooldown: when Google rate-limits, pause only Drive jobs for
// 2 -> 5 -> 15 -> 30 minutes, then resume from checkpoints. After 6 cooldowns
// in a row, jobs stop with "Paused by Google".
export class ProviderGate {
  constructor({steps = [2, 5, 15, 30], unitMs = 60000, maxInARow = 6, spacing = [1000, 3000], now = Date.now, sleep = delay} = {}) {
    Object.assign(this, {steps, unitMs, maxInARow, spacing, now, sleep});
    this.until = 0;
    this.inARow = 0;
    this.lastStart = 0;
    this.listeners = new Set();
  }
  get coolingDown() { return this.now() < this.until; }
  get remainingMs() { return Math.max(0, this.until - this.now()); }
  get exhausted() { return this.inARow >= this.maxInARow; }
  trip() {
    // Several jobs hitting the same block at once count as one cooldown.
    if (this.coolingDown) return this.until;
    const minutes = this.steps[Math.min(this.inARow, this.steps.length - 1)];
    this.inARow++;
    this.until = this.now() + minutes * this.unitMs;
    for (const fn of this.listeners) fn();
    return this.until;
  }
  success() { this.inARow = 0; }
  reset() { this.until = 0; this.inARow = 0; }
  async wait(signal, onTick = () => {}) {
    while (this.coolingDown) {
      onTick(this.remainingMs);
      await this.sleep(Math.min(1000, this.remainingMs + 5), undefined, {signal});
    }
  }
  // Space out Drive transfer starts by 1-3 s.
  async pace(signal, random = Math.random) {
    const gap = this.spacing[0] + random() * (this.spacing[1] - this.spacing[0]);
    const wait = this.lastStart + gap - this.now();
    this.lastStart = Math.max(this.now(), this.lastStart + gap);
    if (wait > 0) await this.sleep(wait, undefined, {signal});
  }
}

// Connections for one folder file given the shared budget.
export function folderAllocation({brutal, perFile, active}) {
  const budget = brutal ? LIMITS.folderBudget.brutal : LIMITS.folderBudget.normal;
  return Math.max(1, Math.min(perFile, Math.floor(budget / Math.max(1, active))));
}

export function folderParallel({brutal, provider, files = LIMITS.folderFiles.normal}) {
  if (provider === 'google-drive') return LIMITS.drive.files;
  return brutal ? files + 1 : files;
}

export const formatCountdown = ms => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
