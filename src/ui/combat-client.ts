import type { CombatRunResult } from '@calc/combat-runner';
import type { CombatFleetInput } from '@ui/combat-fleets';

type CombatEngine = 'solve' | 'estimate';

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

type ActiveRequest = {
  requestId: number;
  reject: (reason: unknown) => void;
};

// Starts both at once, so a battle too big to solve does not wait to be
// simulated.
export class CombatClient {
  private readonly solver = new EngineWorker('solve');
  private readonly simulator = new EngineWorker('estimate');

  async run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult> {
    this.cancel();
    const solved = this.solver.run(fleets);
    const estimated = this.simulator.run(fleets);
    // The estimate only matters if solving fails.
    estimated.catch(() => {});
    return (await solved) ?? (await estimated)!;
  }

  cancel() {
    this.solver.cancel();
    this.simulator.cancel();
  }
}

// Kept between requests so later ones run on warm code. Cancelling has to
// discard it.
class EngineWorker {
  private nextRequestId = 0;
  private worker?: Worker;
  private active?: ActiveRequest;

  constructor(private readonly engine: CombatEngine) {}

  run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult | null> {
    const requestId = ++this.nextRequestId;
    return new Promise((resolve, reject) => {
      const worker = (this.worker ??= new Worker(
        new URL('../combat-worker.ts', import.meta.url),
        { type: 'module' }
      ));
      this.active = { requestId, reject };

      worker.onmessage = (event: MessageEvent<CombatWorkerResponse>) => {
        if (event.data.requestId !== requestId) return;
        this.active = undefined;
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
        reject(new Error(event.message || 'Combat worker failed'));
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

  private discard() {
    this.active = undefined;
    this.worker?.terminate();
    this.worker = undefined;
  }
}
