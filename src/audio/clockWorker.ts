/**
 * Inline Blob Web Worker scheduler clock (25 ms default tick).
 * Prevents browser background-tab timer throttling from stuttering audio lookahead scheduling.
 */

const WORKER_SOURCE = `
let started = false;
self.onmessage = function(e) {
  const data = e.data;
  if (started || !data || data.type !== 'start') return;
  started = true;
  const intervalMs = typeof data.intervalMs === 'number' && data.intervalMs >= 10 ? data.intervalMs : 25;
  setInterval(function() {
    self.postMessage('tick');
  }, intervalMs);
};
`;

export class SchedulerClock {
  private readonly intervalMs: number;
  private worker: Worker | null = null;
  private blobUrl: string | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private tickCallback: (() => void) | null = null;
  private running = false;
  private workerUnavailable = false;

  constructor(intervalMs = 25) {
    this.intervalMs = Math.max(10, intervalMs);
  }

  private initWorker(): void {
    if (
      this.workerUnavailable ||
      typeof Worker === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }

    try {
      const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
      this.blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(this.blobUrl);
      worker.onmessage = () => {
        if (this.running && this.tickCallback) {
          this.tickCallback();
        }
      };
      worker.onerror = () => {
        this.workerUnavailable = true;
        // Gracefully degrade to main-thread interval if worker errors out
        this.teardownWorker();
        if (this.running) {
          this.startFallback();
        }
      };
      this.worker = worker;
    } catch {
      this.workerUnavailable = true;
      this.teardownWorker();
    }
  }

  private teardownWorker(): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  }

  private startFallback(): void {
    if (this.fallbackTimer !== null) return;
    this.fallbackTimer = setInterval(() => {
      if (this.running && this.tickCallback) {
        this.tickCallback();
      }
    }, this.intervalMs);
  }

  private stopFallback(): void {
    if (this.fallbackTimer !== null) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  start(onTick: () => void): void {
    this.tickCallback = onTick;
    if (this.running) return;
    this.running = true;
    this.initWorker();

    if (this.worker) {
      this.worker.postMessage({ type: 'start', intervalMs: this.intervalMs });
    } else {
      this.startFallback();
    }
  }

  stop(): void {
    this.running = false;
    this.teardownWorker();
    this.stopFallback();
  }

  dispose(): void {
    this.stop();
    this.tickCallback = null;
  }
}
