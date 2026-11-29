import * as Comlink from 'comlink';
import type { SimApi } from './worker.ts';

/** A small pool of simulation workers. Jobs run in submission order, one per idle worker. */
class Pool {
  private workers: { w: Worker; api: Comlink.Remote<SimApi>; busy: boolean }[] = [];
  private queue: { job: (api: Comlink.Remote<SimApi>) => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  private generation = 0;
  private size: number;

  constructor(size: number) {
    this.size = size;
  }

  private ensure() {
    while (this.workers.length < this.size) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.workers.push({ w, api: Comlink.wrap<SimApi>(w), busy: false });
    }
  }

  run<T>(job: (api: Comlink.Remote<SimApi>) => Promise<T>): Promise<T> {
    this.ensure();
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ job, resolve: resolve as (v: unknown) => void, reject });
      this.pump();
    });
  }

  private pump() {
    for (const slot of this.workers) {
      if (slot.busy) continue;
      const next = this.queue.shift();
      if (!next) return;
      slot.busy = true;
      const gen = this.generation;
      next
        .job(slot.api)
        .then(next.resolve, next.reject)
        .finally(() => {
          if (gen === this.generation) slot.busy = false;
          this.pump();
        });
    }
  }

  /** Drop queued jobs and restart workers (used by Cancel). */
  cancel() {
    this.generation++;
    for (const q of this.queue) q.reject(new DOMException('Cancelled', 'AbortError'));
    this.queue = [];
    for (const s of this.workers) s.w.terminate();
    this.workers = [];
  }
}

const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
/** One worker for the run you're watching, so it never waits behind a haunting. */
export const mainPool = new Pool(1);
/** Two to six workers for hauntings and the poltergeist's search, leaving cores for the page and the main run. */
export const batchPool = new Pool(Math.max(2, Math.min(6, cores - 2)));
