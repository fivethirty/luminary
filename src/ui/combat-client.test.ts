import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { CombatRunResult } from '@calc/combat-runner';
import { BrowserCombatClient, InlineCombatClient } from './combat-client';
import { snapshotCombatFleets } from './combat-fleets';
import { addOrSwapShipPreset, resetFleets, state } from './state';

const realWorker = globalThis.Worker;

class FakeWorker {
  static created: FakeWorker[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string; preventDefault(): void }) => void;
  requests: { requestId: number }[] = [];

  constructor() {
    FakeWorker.created.push(this);
  }
  postMessage(request: { requestId: number }) {
    this.requests.push(request);
  }
  terminated = false;
  terminate() {
    this.terminated = true;
  }
  answer(result: CombatRunResult | null) {
    const { requestId } = this.requests.at(-1)!;
    this.onmessage?.({ data: { type: 'result', requestId, result } });
  }
  fail() {
    this.onerror?.({ message: '', preventDefault() {} });
  }
}

describe('BrowserCombatClient', () => {
  beforeEach(() => {
    FakeWorker.created = [];
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    resetFleets();
    addOrSwapShipPreset('fleet-0', 'interceptor');
    addOrSwapShipPreset('fleet-1', 'cruiser');
  });

  afterEach(() => {
    globalThis.Worker = realWorker;
  });

  const fleets = () => snapshotCombatFleets(state.fleets);

  test('calculates inline when the worker script cannot load', async () => {
    const client = new BrowserCombatClient();
    const run = client.run(fleets());
    FakeWorker.created[0].fail();

    const expected = await new InlineCombatClient().run(fleets());
    expect((await run).lastFleetStanding).toEqual(expected.lastFleetStanding);

    // The broken worker is not retried on the next edit.
    await client.run(fleets());
    expect(FakeWorker.created).toHaveLength(2);
  });

  const result = (tier: CombatRunResult['tier']) =>
    ({ tier }) as CombatRunResult;

  test('shows the solved odds without waiting for the estimate', async () => {
    const client = new BrowserCombatClient();
    const run = client.run(fleets());
    const [solver] = FakeWorker.created;
    solver.answer(result('exact-dps'));
    expect((await run).tier).toBe('exact-dps');
    client.dispose();
  });

  test('waits for solving to fail before showing the estimate', async () => {
    const client = new BrowserCombatClient();
    let shown: CombatRunResult | undefined;
    const run = client.run(fleets()).then((odds) => (shown = odds));
    const [solver, simulator] = FakeWorker.created;
    simulator.answer(result('monte-carlo-dps'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shown).toBeUndefined();
    solver.answer(null);
    expect((await run).tier).toBe('monte-carlo-dps');
  });

  test('cancelling stops both workers', async () => {
    const client = new BrowserCombatClient();
    const run = client.run(fleets());
    client.cancel();
    await expect(run).rejects.toThrow('Combat calculation cancelled');
    expect(FakeWorker.created.map((worker) => worker.terminated)).toEqual([
      true,
      true,
    ]);
  });

  test('reports an error from a worker that has worked before', async () => {
    const client = new BrowserCombatClient();
    const first = client.run(fleets());
    const [solver, simulator] = FakeWorker.created;
    solver.answer(result('exact-dps'));
    simulator.answer(result('monte-carlo-dps'));
    await first;

    const second = client.run(fleets());
    solver.fail();
    await expect(second).rejects.toThrow('Combat worker failed');

    // Fresh workers handle the next request.
    void client.run(fleets()).catch(() => {});
    expect(FakeWorker.created).toHaveLength(4);
    client.dispose();
  });
});
