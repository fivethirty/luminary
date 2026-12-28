import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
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
  terminate() {}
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
    expect(FakeWorker.created).toHaveLength(1);
  });

  test('reports an error from a worker that has worked before', async () => {
    const client = new BrowserCombatClient();
    const result = await new InlineCombatClient().run(fleets());
    const first = client.run(fleets());
    const [worker] = FakeWorker.created;
    worker.onmessage?.({
      data: {
        type: 'result',
        requestId: worker.requests[0].requestId,
        result,
      },
    });
    await first;

    const second = client.run(fleets());
    worker.fail();
    await expect(second).rejects.toThrow('Combat worker failed');

    // A fresh worker handles the next request.
    void client.run(fleets()).catch(() => {});
    expect(FakeWorker.created).toHaveLength(2);
    client.dispose();
  });
});
