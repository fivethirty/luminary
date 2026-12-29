import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodedFleet } from '@ui/share-code';
import { battleLink } from '@ui/test-helpers';

// These run the built app in a real browser: WebKit on macOS, and an installed
// Chrome elsewhere. Logic that needs no page belongs in the faster tests.

const TIMEOUT = 20_000;
let dist: string;
let server: ReturnType<typeof Bun.serve>;
let view: Bun.WebView;
let pageErrors: string[] = [];

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), 'luminary-'));
  await Bun.build({ entrypoints: ['src/index.html'], outdir: dist });
  await Bun.build({ entrypoints: ['src/combat-worker.ts'], outdir: dist });
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const file = Bun.file(join(dist, new URL(request.url).pathname));
      // Unknown paths get the app, as they do in production.
      return new Response(
        (await file.exists()) ? file : Bun.file(join(dist, 'index.html'))
      );
    },
  });
  // Chrome can be slow to start on GitHub, so do it outside the first test.
  view = new Bun.WebView();
  await view.navigate(`http://localhost:${server.port}/`);
  view.close();
}, 60_000);

afterAll(async () => {
  await server.stop(true);
  await rm(dist, { recursive: true });
});

afterEach(() => {
  view.close();
  expect(pageErrors).toEqual([]);
});

async function open(path = '/') {
  pageErrors = [];
  view = new Bun.WebView({
    width: 1280,
    height: 4000,
    console: (type, ...args) => {
      if (type === 'error') pageErrors.push(args.join(' '));
    },
  });
  await view.navigate(`http://localhost:${server.port}${path}`);
  await waitFor(find('calc-results'));
}

const js = <T>(expression: string) => view.evaluate(expression) as Promise<T>;
const find = (selector: string) =>
  `document.querySelector(${JSON.stringify(selector)})`;
const text = (selector: string) =>
  js<string>(`${find(selector)}.innerText.replace(/\\s+/g, ' ').trim()`);
const count = (selector: string) =>
  js<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const address = () => js<string>('location.pathname + location.hash');

async function waitFor(expression: string) {
  const deadline = Date.now() + TIMEOUT / 2;
  // A page that is being replaced cannot answer, so ask the next one.
  while (!(await js(`Boolean(${expression})`).catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Never true: ${expression}`);
    await Bun.sleep(20);
  }
}

async function reload() {
  await js('void (window.stale = true)');
  await view.reload();
  await waitFor(`!window.stale && ${find('calc-results')}`);
}

const waitForOdds = () =>
  waitFor(
    `${find('.results-section')}.getAttribute('aria-busy') === 'false' && ${find('.odds-segment')}`
  );

/** A native dropdown opens outside the page, so set it as a choice would. */
const choose = (selector: string, value: string) =>
  js(`(() => {
    const select = ${find(selector)};
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);

const fleet = (position: number) => `calc-fleet:nth-child(${position})`;
const ship = (fleetPosition: number, shipPosition: number) =>
  `${fleet(fleetPosition)} .fleet-ships > :nth-child(${shipPosition})`;
const quantities = (position: number) =>
  js<string>(
    `[...document.querySelectorAll('${fleet(position)} .selector-value')].map((e) => e.innerText).join('')`
  );

const DEFENDER: Partial<CodedFleet> = {
  ships: [{ preset: 'interceptor', quantity: 3 }],
};
const BATTLE = `/${battleLink(DEFENDER, {
  factionId: 'terran',
  ships: [{ preset: 'cruiser', quantity: 2 }],
})}`;

test(
  'starts empty and adds up to seven fleets',
  async () => {
    await open();
    expect(await text('.odds-list')).toBe('Defender – Attacker –');
    expect(await js(`${find('.copy-summary-btn')}.disabled`)).toBe(true);

    for (let i = 0; i < 5; i++) await view.click('#add-fleet-btn');
    expect(await count('calc-fleet')).toBe(7);
    expect(await js(`${find('#add-fleet-btn')}.disabled`)).toBe(true);

    await view.click(`${fleet(7)} .remove-btn`);
    expect(await count('calc-fleet')).toBe(6);
    expect(await js(`${find(`${fleet(1)} .remove-btn`)}.disabled`)).toBe(true);
  },
  TIMEOUT
);

test(
  'lists a fleet that never wins',
  async () => {
    const unarmed: Partial<CodedFleet> = {
      ships: [
        {
          preset: 'interceptor',
          quantity: 1,
          blueprint: { slots: [null, null, null, null], muonSource: false },
        },
      ],
    };
    await open(`/${battleLink(DEFENDER, unarmed, DEFENDER)}`);
    await waitForOdds();
    expect(await text('.odds-list')).toMatch(
      /^Defender [\d.]+% Attacker 1 0\.0% Attacker 2 [\d.]+%$/
    );
    expect(await count('.odds-segment')).toBe(2);
    expect(await text('.survivor-fleet-card:nth-child(2)')).toBe(
      'Attacker 1 Interceptor –'
    );
  },
  TIMEOUT
);

test(
  'works out the odds as ships are entered, and keeps the battle in the address',
  async () => {
    await open();
    await choose(`${fleet(1)} .faction-select`, 'terran');
    await choose(`${fleet(2)} .faction-select`, 'orion');
    await view.click(`${ship(1, 1)} .selector-inc`);
    expect(await count('.odds-segment')).toBe(0);
    await view.click(`${ship(2, 2)} .selector-inc`);
    await waitForOdds();
    const odds = await text('.odds-list');
    expect(odds).toMatch(/^Terran [\d.]+% Orion Hegemony [\d.]+%$/);
    expect(await text('.method-note')).toBe(
      'Exact odds, using optimal targeting.'
    );

    const battle = await address();
    await reload();
    await waitForOdds();
    expect(await text('.odds-list')).toBe(odds);

    await view.click(`${ship(2, 2)} .selector-inc`);
    await waitFor(
      `${find('.odds-list')}.innerText.replace(/\\s+/g, ' ').trim() !== ${JSON.stringify(odds)}`
    );
    expect(await address()).not.toBe(battle);

    for (let i = 0; i < 2; i++) {
      await view.click(`${ship(2, 2)} .selector-dec`);
    }
    expect(await text('.odds-list')).toBe('Terran – Orion Hegemony –');
  },
  TIMEOUT
);

test(
  'opens a shared battle, and goes back to it after a reset',
  async () => {
    await open(BATTLE);
    await waitForOdds();
    expect(await quantities(1)).toStartWith('3');
    expect(await quantities(2)).toStartWith('02');
    expect(await text('.odds-list')).toContain('Terran');

    await view.click('#clear-all-btn');
    expect(await address()).toBe('/');
    expect(await quantities(1)).toBe('');

    await js('history.back()');
    await waitForOdds();
    expect(await address()).toBe(BATTLE);
    expect(await quantities(1)).toStartWith('3');

    const other = battleLink(DEFENDER, DEFENDER);
    await js(`void (location.hash = ${JSON.stringify(other)})`);
    await waitFor(`${find(`${ship(2, 1)} .selector-value`)}.innerText === '3'`);
  },
  TIMEOUT
);

test(
  'opens empty for an address it cannot read',
  async () => {
    await open('/?utm_source=discord#results');
    expect(await count('calc-fleet')).toBe(2);
    expect(await quantities(1)).toBe('');
    expect(await text('.odds-list')).toBe('Defender – Attacker –');
  },
  TIMEOUT
);

test(
  'moves between the home and about pages',
  async () => {
    await open(BATTLE);
    const selected = () => text('.main-header [aria-current]');
    await view.click('.main-header a[href="/about"]');
    expect(await address()).toBe('/about');
    expect(await selected()).toBe('About');
    expect(await js(`${find('#home-content')}.offsetHeight`)).toBe(0);

    for (const home of ['.nav-link[href="/"]', 'h1 a']) {
      await view.click(home);
      expect(await address()).toBe(BATTLE);
      expect(await selected()).toBe('Home');
      expect(await quantities(1)).toStartWith('3');
      await view.click(home);
      expect(await address()).toBe(BATTLE);
      expect(await quantities(1)).toStartWith('3');
      await view.click('.main-header a[href="/about"]');
    }

    await reload();
    expect(await text('#about-content h2')).toBe('About');

    await view.click('.nav-link[href="/"]');
    expect(await address()).toBe('/');
    expect(await selected()).toBe('Home');
    expect(await quantities(1)).toBe('');

    await js('history.back()');
    await waitFor(`location.pathname === '/about'`);
    expect(await selected()).toBe('About');
  },
  TIMEOUT
);

test(
  'lets only the defender play the Ancients',
  async () => {
    await open();
    const option = (position: number) =>
      count(`${fleet(position)} option[value="ancients"]`);
    expect([await option(1), await option(2)]).toEqual([1, 0]);

    await choose(`${fleet(1)} .faction-select`, 'ancients');
    await choose(`${fleet(2)} .faction-select`, 'terran');
    expect(await quantities(1)).toBe('000');
    expect(await js(`${find(`${fleet(1)} .fleet-tech`)}.offsetHeight`)).toBe(0);
    await view.click(`${ship(1, 1)} .selector-inc`);
    await choose(`${ship(1, 1)} .version-select`, 'ancient-adv');
    await view.click(`${ship(2, 2)} .selector-inc`);
    await waitForOdds();
    expect(await text('.odds-list')).toContain('The Ancients');
    expect(await text('.method-note')).toContain('optimal and NPC');
  },
  TIMEOUT
);

test(
  'numbers fleets that share a faction and gives each its own color',
  async () => {
    const attacker: Partial<CodedFleet> = { ...DEFENDER, factionId: 'terran' };
    await open(`/${battleLink(DEFENDER, attacker, attacker)}`);
    await waitForOdds();
    expect(await text('.odds-list')).toMatch(/Terran 1 .* Terran 2 /);

    const colors = (selector: string) =>
      js<string[]>(
        `[...document.querySelectorAll('${selector}')].map((e) => getComputedStyle(e).backgroundColor)`
      );
    const segments = await colors('.odds-segment');
    expect(new Set(segments).size).toBe(3);
    expect(segments).toEqual(await colors('.fleet-header'));
  },
  TIMEOUT
);

test(
  'stops at the number of ships in the box',
  async () => {
    await open();
    await choose(`${fleet(1)} .faction-select`, 'terran');
    const more = `${ship(1, 3)} .selector-inc`;
    for (let i = 0; i < 2; i++) await view.click(more);
    expect(await text(`${ship(1, 3)} .selector-value`)).toBe('2');
    expect(await js(`${find(more)}.disabled`)).toBe(true);
  },
  TIMEOUT
);

test(
  'finds, fits and removes a ship part',
  async () => {
    await open();
    await choose(`${fleet(1)} .faction-select`, 'terran');
    const cruiser = ship(1, 2);
    const slot = `${cruiser} [data-slot="2"]`;
    const label = () => js(`${find(slot)}.getAttribute('aria-label')`);
    const dialogOpen = () => js(`${find(`${cruiser} dialog`)}.open`);
    expect(await label()).toBe('Slot 3: empty');

    await view.click(slot);
    expect(await text(`${cruiser} .part-dialog-title`)).toBe('Fill empty slot');
    await js(`${find(`${cruiser} .part-search`)}.focus()`);
    await view.type('plasma cannon');
    const visible = `[...document.querySelectorAll('${cruiser} .part-option')].filter((e) => e.offsetHeight).length`;
    expect(await js(visible)).toBe(1);
    await view.click(`${cruiser} .part-option[data-part-id="plc"]`);
    expect(await dialogOpen()).toBe(false);
    expect(await label()).toBe('Slot 3: Plasma Cannon');
    expect(await js(`document.activeElement === ${find(slot)}`)).toBe(true);

    await view.click(slot);
    await view.click(`${cruiser} .remove-part-btn`);
    expect(await label()).toBe('Slot 3: empty');
  },
  TIMEOUT
);

test(
  'adds a Muon Source and resets the parts',
  async () => {
    await open();
    await choose(`${fleet(1)} .faction-select`, 'terran');
    const interceptor = ship(1, 1);
    await waitFor(find(`${interceptor} .blueprint-canvas:not(.loading)`));
    const stat = (name: string) =>
      text(`${interceptor} [data-blueprint-stat="${name}"]`);
    const before = [await stat('energy'), await stat('initiative')];
    expect(before).toEqual(['2/3', '3']);

    await choose(`${interceptor} .extra-slot select`, 'mus');
    expect([await stat('energy'), await stat('initiative')]).toEqual([
      '2/5',
      '4',
    ]);
    await view.click(`${interceptor} .reset-parts-btn`);
    expect([await stat('energy'), await stat('initiative')]).toEqual(before);
    expect(
      await js(`${find(`${interceptor} .reset-parts-btn`)}.offsetHeight`)
    ).toBe(0);
  },
  TIMEOUT
);

test(
  'shows the details and keeps them open as the battle changes',
  async () => {
    await open(BATTLE);
    await waitForOdds();
    const details = `${find('.detailed-outcomes')}`;
    expect(await js(`${details}.open`)).toBe(false);
    await view.click('.detailed-outcomes summary');
    expect(await text('#material-impact-rows')).toMatch(
      /Defender 9 [\d.]+ Terran 10 [\d.]+/
    );
    expect(await count('#population-impact-rows > *')).toBe(1);
    expect(await count('#reputation-impact-rows > *')).toBe(2);
    expect(await count('#survivor-distribution-tbody tr')).toBeGreaterThan(2);

    const population = await text('#population-impact-rows');
    await choose('#sector-population', '1');
    expect(await text('#population-impact-rows')).not.toBe(population);

    const odds = await text('.odds-list');
    await view.click(`${ship(1, 1)} .selector-dec`);
    await waitFor(
      `${find('.odds-list')}.innerText.replace(/\\s+/g, ' ').trim() !== ${JSON.stringify(odds)}`
    );
    expect(await js(`${details}.open`)).toBe(true);
  },
  TIMEOUT
);

test(
  'copies a summary of the battle with its link',
  async () => {
    await open(BATTLE);
    await waitForOdds();
    await js(
      `void Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied = text; } } })`
    );
    await view.click('.copy-summary-btn');
    expect(await text('.copy-summary-btn')).toBe('Copied ✓');
    const copied = await js<string>('window.copied');
    expect(copied).toContain('3× Interceptor  vs  2× Cruiser');
    expect(copied).toEndWith(`http://localhost:${server.port}${BATTLE}`);
  },
  TIMEOUT
);

test(
  'says a big battle is running, then estimates its odds',
  async () => {
    const full: Partial<CodedFleet> = {
      ships: [
        { preset: 'interceptor', quantity: 8 },
        { preset: 'cruiser', quantity: 4 },
        { preset: 'dreadnought', quantity: 2 },
        { preset: 'starbase', quantity: 4 },
      ],
    };
    await open(`/${battleLink(full, full, full)}`);
    // The page only stays responsive if the battle runs in the worker.
    await js(`void (() => {
      let last = performance.now();
      window.longestFreeze = 0;
      setInterval(() => {
        const now = performance.now();
        window.longestFreeze = Math.max(window.longestFreeze, now - last);
        last = now;
      }, 10);
    })()`);
    await waitFor(
      `getComputedStyle(${find('.results-progress')}).visibility === 'visible'`
    );
    await waitForOdds();
    expect(await text('.method-note')).toMatch(
      /^Estimated from [\d,]+ simulated battles/
    );
    expect(await js('window.longestFreeze')).toBeLessThan(500);
  },
  TIMEOUT
);

test(
  'only works out the odds again when the battle changes',
  async () => {
    await open(BATTLE);
    await waitForOdds();
    const odds = await text('.odds-segment');
    await js(`void (() => {
      window.runs = 0;
      const { postMessage } = Worker.prototype;
      Worker.prototype.postMessage = function (...args) {
        window.runs++;
        postMessage.apply(this, args);
      };
    })()`);

    await view.click('#add-fleet-btn');
    await waitForOdds();
    await choose(`${fleet(3)} .faction-select`, 'orion');
    await waitForOdds();
    expect(await js('window.runs')).toBe(0);
    expect(await text('.odds-segment')).toBe(odds);

    await view.click(`${ship(3, 1)} .selector-inc`);
    await waitForOdds();
    // Solved and simulated.
    expect(await js('window.runs')).toBe(2);
  },
  TIMEOUT
);

test(
  'fits a phone without scrolling sideways',
  async () => {
    await open(BATTLE);
    await view.resize(390, 4000);
    await waitForOdds();
    expect(await js('innerWidth')).toBe(390);
    expect(
      await js('document.documentElement.scrollWidth')
    ).toBeLessThanOrEqual(390);
  },
  TIMEOUT
);
