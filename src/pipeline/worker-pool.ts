import { Worker } from 'node:worker_threads';
import { executeWorkerTask } from './worker.ts';
import type { WorkerTask, WorkerTaskResult, WorkerTaskResultMap } from './worker.ts';

interface PendingJob {
  readonly resolve: (value: WorkerTaskResult) => void;
  readonly reject: (reason: unknown) => void;
}

export class WorkerPool {
  private readonly workers: Worker[] = [];
  private readonly idleWorkers: Worker[] = [];
  private readonly queue: {
    readonly id: number;
    readonly task: WorkerTask;
    readonly job: PendingJob;
  }[] = [];
  private readonly inFlight = new Map<number, PendingJob>();
  private readonly workerActiveJob = new Map<Worker, number>();
  private nextId = 1;
  private closed = false;
  private fatalError: Error | null = null;
  private readonly inlineMode: boolean;

  constructor(size: number, workerUrl: URL = new URL('./worker.ts', import.meta.url)) {
    const count = Math.max(1, Math.floor(size));
    this.inlineMode = count === 1;
    if (!this.inlineMode) {
      for (let i = 0; i < count; i++) {
        const w = new Worker(workerUrl);
        w.on(
          'message',
          (msg: {
            readonly id: number;
            readonly result?: WorkerTaskResult;
            readonly error?: string;
          }) => {
            this.workerActiveJob.delete(w);
            const pending = this.inFlight.get(msg.id);
            this.inFlight.delete(msg.id);
            if (pending) {
              if (msg.error !== undefined) {
                pending.reject(new Error(msg.error));
              } else {
                pending.resolve(msg.result!);
              }
            }
            if (!this.closed && !this.fatalError) {
              this.idleWorkers.push(w);
              this.drain();
            }
          },
        );
        w.on('error', (err) => {
          this.handleWorkerFailure(w, err instanceof Error ? err : new Error(String(err)));
        });
        w.on('exit', (code) => {
          const activeId = this.workerActiveJob.get(w);
          this.removeWorker(w);
          if (!this.closed && (code !== 0 || activeId !== undefined)) {
            this.handleWorkerFailure(
              w,
              new Error(`Worker exited unexpectedly with code ${code}`),
            );
          }
        });
        this.workers.push(w);
        this.idleWorkers.push(w);
      }
    }
  }

  private removeWorker(w: Worker): void {
    const idx = this.workers.indexOf(w);
    if (idx !== -1) this.workers.splice(idx, 1);
    const idleIdx = this.idleWorkers.indexOf(w);
    if (idleIdx !== -1) this.idleWorkers.splice(idleIdx, 1);
  }

  private rejectAllQueued(err: Error): void {
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next.job.reject(err);
    }
  }

  private handleWorkerFailure(w: Worker, err: Error): void {
    this.removeWorker(w);
    const activeId = this.workerActiveJob.get(w);
    this.workerActiveJob.delete(w);
    if (activeId !== undefined) {
      const pending = this.inFlight.get(activeId);
      this.inFlight.delete(activeId);
      pending?.reject(err);
    }

    // Fail-fast queued tasks (and mark pool unhealthy if no workers remain)
    if (!this.fatalError) {
      this.fatalError = err;
    }
    this.rejectAllQueued(err);

    // If no workers remain at all, reject any orphaned inFlight entries as well
    if (this.workers.length === 0) {
      for (const [, pending] of this.inFlight) {
        pending.reject(err);
      }
      this.inFlight.clear();
    }
  }

  run<T extends WorkerTask>(task: T): Promise<WorkerTaskResultMap[T['kind']]> {
    if (this.closed) {
      return Promise.reject(new Error('WorkerPool is closed'));
    }
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }
    if (this.inlineMode) {
      return Promise.resolve(executeWorkerTask(task) as WorkerTaskResultMap[T['kind']]);
    }
    if (this.workers.length === 0) {
      return Promise.reject(new Error('WorkerPool has no active workers'));
    }
    return new Promise<WorkerTaskResultMap[T['kind']]>((resolve, reject) => {
      const id = this.nextId++;
      this.queue.push({
        id,
        task,
        job: {
          resolve: resolve as (v: WorkerTaskResult) => void,
          reject,
        },
      });
      this.drain();
    });
  }

  async runBatch<T extends WorkerTask>(
    tasks: readonly T[],
  ): Promise<WorkerTaskResultMap[T['kind']][]> {
    return Promise.all(tasks.map((t) => this.run(t)));
  }

  private drain(): void {
    if (this.closed || this.fatalError) return;
    while (this.idleWorkers.length > 0 && this.queue.length > 0) {
      const worker = this.idleWorkers.pop()!;
      const next = this.queue.shift()!;
      this.inFlight.set(next.id, next.job);
      this.workerActiveJob.set(worker, next.id);
      try {
        worker.postMessage({ id: next.id, task: next.task });
      } catch (err) {
        this.handleWorkerFailure(
          worker,
          err instanceof Error ? err : new Error(String(err)),
        );
        return;
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const closeErr = new Error('WorkerPool closed before task completed');
    this.rejectAllQueued(closeErr);
    for (const [, pending] of this.inFlight) {
      pending.reject(closeErr);
    }
    this.inFlight.clear();
    this.workerActiveJob.clear();

    const toTerminate = [...this.workers];
    this.workers.length = 0;
    this.idleWorkers.length = 0;
    await Promise.all(toTerminate.map((w) => w.terminate()));
  }
}

export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}
