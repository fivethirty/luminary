import { runCombat, type CombatRunResult } from '@calc/combat-runner';
import { buildEngineFleets, type CombatFleetInput } from '@ui/combat-fleets';

export interface CombatClient {
  run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult>;
  cancel(): void;
  dispose(): void;
}

export type CombatEngine = 'solve' | 'estimate';

export type CombatWorkerRequest = {
  engine: CombatEngine;
  requestId: number;
  fleets: CombatFleetInput[];
};

export type CombatWorkerResponse =
  | {
      type: 'result';
      requestId: number;
      result: CombatRunResult | null;
    }
  | {
      type: 'error';
      requestId: number;
      message: string;
    };

class CombatCancelledError extends Error {
  constructor() {
    super('Combat calculation cancelled');
    this.name = 'CombatCancelledError';
  }
}

export function isCombatCancelledError(
  error: unknown
): error is CombatCancelledError {
  return error instanceof CombatCancelledError;
}

class WorkerUnavailableError extends Error {}

type ActiveRequest = {
  requestId: number;
  reject: (reason: unknown) => void;
};

// Starts both at once, so a battle too big to solve does not wait to be
// simulated.
export class BrowserCombatClient implements CombatClient {
  private readonly solver = new EngineWorker('solve');
  private readonly simulator = new EngineWorker('estimate');
  private readonly inlineFallback = new InlineCombatClient();
  private workersUnavailable = false;

  async run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult> {
    this.cancel();
    if (this.workersUnavailable) return this.inlineFallback.run(fleets);

    const solved = this.solver.run(fleets);
    const estimated = this.simulator.run(fleets);
    // The estimate only matters if solving fails.
    estimated.catch(() => {});
    try {
      return (await solved) ?? (await estimated)!;
    } catch (error) {
      if (!(error instanceof WorkerUnavailableError)) throw error;
      this.workersUnavailable = true;
      return this.inlineFallback.run(fleets);
    }
  }

  cancel() {
    this.solver.cancel();
    this.simulator.cancel();
    this.inlineFallback.cancel();
  }

  dispose() {
    this.cancel();
    this.solver.discard();
    this.simulator.discard();
  }
}

// Kept between requests so later ones run on warm code. Cancelling has to
// discard it.
class EngineWorker {
  private nextRequestId = 0;
  private worker?: Worker;
  // A script that cannot load may throw or send an error event. An error before
  // any answer is taken as that.
  private hasAnswered = false;
  private active?: ActiveRequest;

  constructor(private readonly engine: CombatEngine) {}

  run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult | null> {
    const requestId = ++this.nextRequestId;
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.worker ??= new Worker(
          new URL('../combat-worker.js', import.meta.url),
          { type: 'module' }
        );
      } catch {
        reject(new WorkerUnavailableError());
        return;
      }
      this.active = { requestId, reject };

      worker.onmessage = (event: MessageEvent<CombatWorkerResponse>) => {
        if (event.data.requestId !== requestId) return;
        this.active = undefined;
        this.hasAnswered = true;
        if (event.data.type === 'result') {
          resolve(event.data.result);
        } else {
          reject(new Error(event.data.message));
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (this.active?.requestId !== requestId) return;
        this.discard();
        reject(
          this.hasAnswered
            ? new Error(event.message || 'Combat worker failed')
            : new WorkerUnavailableError()
        );
      };

      const request: CombatWorkerRequest = {
        engine: this.engine,
        requestId,
        fleets: Array.from(fleets),
      };
      try {
        worker.postMessage(request);
      } catch (error) {
        this.discard();
        reject(error);
      }
    });
  }

  cancel() {
    const active = this.active;
    if (!active) return;
    this.discard();
    active.reject(new CombatCancelledError());
  }

  discard() {
    this.active = undefined;
    this.worker?.terminate();
    this.worker = undefined;
  }
}

// For tests, and browsers without workers.
export class InlineCombatClient implements CombatClient {
  private generation = 0;

  async run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult> {
    const generation = ++this.generation;
    const result = runCombat(buildEngineFleets(fleets));
    if (generation !== this.generation) throw new CombatCancelledError();
    return result;
  }

  cancel() {
    this.generation++;
  }

  dispose() {
    this.cancel();
  }
}
