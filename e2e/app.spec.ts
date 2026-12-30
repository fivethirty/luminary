import { expect, test, type Page } from '@playwright/test';

// Three interceptors against two Terran cruisers.
const BATTLE = '/#6IAQEAIQiA';
const INTERCEPTORS = '/#6IAQEAAQEA';
const UNARMED_MIDDLE_FLEET = '/#6MAQEAAQAgQEAAQEA';
const TWO_TERRAN_ATTACKERS = '/#6MAQEAIQEAIQEA';
const THREE_FULL_FLEETS = '/#6MBAOAJgBCABmAAgHAEwAhAAzAAQDgCYAQgAZgA';
const INNER = { useInnerText: true };

const fleet = (page: Page, position: number) =>
  page.locator('calc-fleet').nth(position - 1);
const ship = (page: Page, fleetPosition: number, shipPosition: number) =>
  fleet(page, fleetPosition)
    .locator('.fleet-ships > *')
    .nth(shipPosition - 1);
const faction = (page: Page, position: number) =>
  fleet(page, position).locator('.faction-select');
const quantities = (page: Page, position: number) =>
  fleet(page, position).locator('.selector-value');
const odds = (page: Page) => page.locator('.odds-list');

async function waitForOdds(page: Page) {
  await expect(page.locator('.results-section')).toHaveAttribute(
    'aria-busy',
    'false'
  );
  await expect(page.locator('.odds-segment').first()).toBeVisible();
}

let pageErrors: string[];

test.beforeEach(({ page }) => {
  pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

test('starts empty and adds up to seven fleets', async ({ page }) => {
  await page.goto('/');
  await expect(odds(page)).toHaveText('Defender – Attacker –', INNER);
  await expect(page.locator('.copy-summary-btn')).toBeDisabled();

  const add = page.locator('#add-fleet-btn');
  for (let i = 0; i < 5; i++) await add.click();
  await expect(page.locator('calc-fleet')).toHaveCount(7);
  await expect(add).toBeDisabled();

  await fleet(page, 7).locator('.remove-btn').click();
  await expect(page.locator('calc-fleet')).toHaveCount(6);
  await expect(fleet(page, 1).locator('.remove-btn')).toBeDisabled();
});

test('lists a fleet that never wins', async ({ page }) => {
  await page.goto(UNARMED_MIDDLE_FLEET);
  await waitForOdds(page);
  await expect(odds(page)).toHaveText(
    /^Defender\s+[\d.]+%\s+Attacker 1\s+0\.0%\s+Attacker 2\s+[\d.]+%$/,
    INNER
  );
  await expect(page.locator('.odds-segment')).toHaveCount(2);
  await expect(page.locator('.survivor-fleet-card').nth(1)).toHaveText(
    'Attacker 1 Interceptor –',
    INNER
  );
});

test('works out the odds as ships are entered, and keeps the battle in the address', async ({
  page,
}) => {
  await page.goto('/');
  await faction(page, 1).selectOption('terran');
  await faction(page, 2).selectOption('orion');
  await ship(page, 1, 1).locator('.selector-inc').click();
  await expect(page.locator('.odds-segment')).toHaveCount(0);
  const cruisers = ship(page, 2, 2);
  await cruisers.locator('.selector-inc').click();
  await waitForOdds(page);
  await expect(odds(page)).toHaveText(
    /^Terran\s+[\d.]+%\s+Orion Hegemony\s+[\d.]+%$/,
    INNER
  );
  await expect(page.locator('.method-note')).toHaveText(
    'Exact odds, using optimal targeting.'
  );

  const before = await odds(page).innerText();
  const battle = page.url();
  await page.reload();
  await waitForOdds(page);
  await expect(odds(page)).toHaveText(before, INNER);

  await cruisers.locator('.selector-inc').click();
  await expect(odds(page)).not.toHaveText(before, INNER);
  expect(page.url()).not.toBe(battle);

  for (let i = 0; i < 2; i++) await cruisers.locator('.selector-dec').click();
  await expect(odds(page)).toHaveText('Terran – Orion Hegemony –', INNER);
});

test('opens a shared battle, and goes back to it after a reset', async ({
  page,
}) => {
  await page.goto(BATTLE);
  await waitForOdds(page);
  await expect(quantities(page, 1).first()).toHaveText('3');
  await expect(quantities(page, 2).nth(1)).toHaveText('2');
  await expect(odds(page)).toContainText('Terran');

  await page.locator('#clear-all-btn').click();
  await expect(page).toHaveURL('/');
  await expect(quantities(page, 1)).toHaveCount(0);

  await page.goBack();
  await waitForOdds(page);
  await expect(page).toHaveURL(BATTLE);
  await expect(quantities(page, 1).first()).toHaveText('3');

  await page.goto(INTERCEPTORS);
  await expect(quantities(page, 2).first()).toHaveText('3');
});

test('opens empty for an address it cannot read', async ({ page }) => {
  await page.goto('/?utm_source=discord#results');
  await expect(page.locator('calc-fleet')).toHaveCount(2);
  await expect(quantities(page, 1)).toHaveCount(0);
  await expect(odds(page)).toHaveText('Defender – Attacker –', INNER);
});

test('moves between the home and about pages', async ({ page }) => {
  await page.goto(BATTLE);
  const selected = page.locator('.main-header [aria-current]');
  const about = page.getByRole('link', { name: 'About' });
  const home = page.getByRole('link', { name: 'Home' });
  await about.click();
  await expect(page).toHaveURL('/about');
  await expect(selected).toHaveText('About');
  await expect(page.locator('#home-content')).toBeHidden();

  for (const link of [home, page.getByRole('link', { name: 'Luminary' })]) {
    for (let i = 0; i < 2; i++) {
      await link.click();
      await expect(page).toHaveURL(BATTLE);
      await expect(selected).toHaveText('Home');
      await expect(quantities(page, 1).first()).toHaveText('3');
    }
    await about.click();
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'About' })).toBeVisible();

  await home.click();
  await expect(page).toHaveURL('/');
  await expect(selected).toHaveText('Home');
  await expect(quantities(page, 1)).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL('/about');
  await expect(selected).toHaveText('About');
});

test('lets only the defender play the Ancients', async ({ page }) => {
  await page.goto('/');
  const ancients = (position: number) =>
    fleet(page, position).locator('option[value="ancients"]');
  await expect(ancients(1)).toHaveCount(1);
  await expect(ancients(2)).toHaveCount(0);

  await faction(page, 1).selectOption('ancients');
  await faction(page, 2).selectOption('terran');
  await expect(quantities(page, 1)).toHaveText(['0', '0', '0']);
  await expect(fleet(page, 1).locator('.fleet-tech')).toBeHidden();
  await ship(page, 1, 1).locator('.selector-inc').click();
  await ship(page, 1, 1).locator('.version-select').selectOption('ancient-adv');
  await ship(page, 2, 2).locator('.selector-inc').click();
  await waitForOdds(page);
  await expect(odds(page)).toContainText('The Ancients');
  await expect(page.locator('.method-note')).toContainText('optimal and NPC');
});

test('numbers fleets that share a faction and gives each its own color', async ({
  page,
}) => {
  await page.goto(TWO_TERRAN_ATTACKERS);
  await waitForOdds(page);
  await expect(odds(page)).toHaveText(/Terran 1\s.*Terran 2\s/s, INNER);

  const colors = (selector: string) =>
    page
      .locator(selector)
      .evaluateAll((all) =>
        all.map((e) => getComputedStyle(e).backgroundColor)
      );
  const segments = await colors('.odds-segment');
  expect(new Set(segments).size).toBe(3);
  expect(segments).toEqual(await colors('.fleet-header'));
});

test('stops at the number of ships in the box', async ({ page }) => {
  await page.goto('/');
  await faction(page, 1).selectOption('terran');
  const dreadnought = ship(page, 1, 3);
  const more = dreadnought.locator('.selector-inc');
  for (let i = 0; i < 2; i++) await more.click();
  await expect(dreadnought.locator('.selector-value')).toHaveText('2');
  await expect(more).toBeDisabled();
});

test('finds, fits and removes a ship part', async ({ page }) => {
  await page.goto('/');
  await faction(page, 1).selectOption('terran');
  const cruiser = ship(page, 1, 2);
  const slot = cruiser.locator('[data-slot="2"]');
  await expect(slot).toHaveAttribute('aria-label', 'Slot 3: empty');

  await slot.click();
  await expect(cruiser.locator('.part-dialog-title')).toHaveText(
    'Fill empty slot'
  );
  await cruiser.locator('.part-search').fill('plasma cannon');
  await expect(
    cruiser.locator('.part-option').filter({ visible: true })
  ).toHaveCount(1);
  await cruiser.getByRole('button', { name: 'Plasma Cannon' }).click();
  await expect(cruiser.getByRole('dialog')).toBeHidden();
  await expect(slot).toHaveAttribute('aria-label', 'Slot 3: Plasma Cannon');
  await expect(slot).toBeFocused();

  await slot.click();
  await cruiser.locator('.remove-part-btn').click();
  await expect(slot).toHaveAttribute('aria-label', 'Slot 3: empty');
});

test('adds a Muon Source and resets the parts', async ({ page }) => {
  await page.goto('/');
  await faction(page, 1).selectOption('terran');
  const interceptor = ship(page, 1, 1);
  const energy = interceptor.locator('[data-blueprint-stat="energy"]');
  const initiative = interceptor.locator('[data-blueprint-stat="initiative"]');
  const reset = interceptor.locator('.reset-parts-btn');
  await expect(energy).toBeVisible();
  await expect(energy).toHaveText('2/3');
  await expect(initiative).toHaveText('3');

  await interceptor.locator('.extra-slot select').selectOption('mus');
  await expect(energy).toHaveText('2/5');
  await expect(initiative).toHaveText('4');
  await reset.click();
  await expect(energy).toHaveText('2/3');
  await expect(initiative).toHaveText('3');
  await expect(reset).toBeHidden();
});

test('shows the details and keeps them open as the battle changes', async ({
  page,
}) => {
  await page.goto(BATTLE);
  await waitForOdds(page);
  const details = page.locator('.detailed-outcomes');
  await expect(details).not.toHaveAttribute('open');
  await details.locator('summary').click();
  await expect(page.locator('#material-impact-rows')).toHaveText(
    /Defender\s+9\s+[\d.]+\s+Terran\s+10\s+[\d.]+/,
    INNER
  );
  const populations = page.locator('#population-impact-rows');
  await expect(populations.locator('> *')).toHaveCount(1);
  await expect(page.locator('#reputation-impact-rows > *')).toHaveCount(2);
  expect(
    await page.locator('#survivor-distribution-tbody tr').count()
  ).toBeGreaterThan(2);

  const population = await populations.innerText();
  await page.locator('#sector-population').selectOption('1');
  await expect(populations).not.toHaveText(population, INNER);

  const before = await odds(page).innerText();
  await ship(page, 1, 1).locator('.selector-dec').click();
  await expect(odds(page)).not.toHaveText(before, INNER);
  await expect(details).toHaveAttribute('open');
});

test('copies a summary of the battle with its link', async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copied = text;
        },
      },
    });
  });
  await page.goto(BATTLE);
  await waitForOdds(page);
  const copy = page.locator('.copy-summary-btn');
  await copy.click();
  await expect(copy).toHaveText('Copied ✓');
  const copied = await page.locator('html').getAttribute('data-copied');
  expect(copied).toContain('3× Interceptor  vs  2× Cruiser');
  expect(copied!.endsWith(baseURL + BATTLE)).toBe(true);
});

test('says a big battle is running, then estimates its odds', async ({
  page,
}) => {
  await page.goto(THREE_FULL_FLEETS);
  // The page only stays responsive if the battle runs in the worker.
  const longestFreeze = await page.evaluateHandle(() => {
    const longest = { millis: 0 };
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      longest.millis = Math.max(longest.millis, now - last);
      last = now;
    }, 10);
    return longest;
  });
  await expect(page.locator('.results-progress')).toBeVisible();
  await waitForOdds(page);
  await expect(page.locator('.method-note')).toHaveText(
    /^Estimated from [\d,]+ simulated battles/
  );
  expect((await longestFreeze.jsonValue()).millis).toBeLessThan(500);
});

test('only works out the odds again when the battle changes', async ({
  page,
}) => {
  await page.goto(BATTLE);
  await waitForOdds(page);
  const before = await odds(page).innerText();
  const runs = await page.evaluateHandle(() => {
    const counter = { count: 0 };
    const { postMessage } = Worker.prototype;
    Worker.prototype.postMessage = function (...args: unknown[]) {
      counter.count++;
      Reflect.apply(postMessage, this, args);
    };
    return counter;
  });
  const count = async () => (await runs.jsonValue()).count;

  await page.locator('#add-fleet-btn').click();
  await waitForOdds(page);
  await faction(page, 3).selectOption('orion');
  await waitForOdds(page);
  expect(await count()).toBe(0);
  await expect(odds(page)).toContainText(before.split('\n')[0]);

  await ship(page, 3, 1).locator('.selector-inc').click();
  await waitForOdds(page);
  // Solved and simulated.
  expect(await count()).toBe(2);
});

test('fits a phone without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BATTLE);
  await waitForOdds(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390);
});
