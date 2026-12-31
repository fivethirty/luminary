import html from './results.html?raw';
import {
  setDetailedOutcomesExpanded,
  setSectorPopulation,
  state,
  type SimulationResults,
} from '@ui/state';
import { battleUrl, copyToClipboard, formatChatReport } from '@ui/share';
import { deriveShortFleetNames, fleetColor } from '@ui/fleet-metadata';
import {
  formatCompactFleetComposition,
  survivorsInFleetOrder,
} from '@ui/fleet-composition';
import { el } from '@ui/el';
import { isNpcComposition } from '@game/fleet-rules';
import { MAX_POPULATION_DAMAGE_BUCKET } from '@calc/population-bombardment';

export class ResultsElement extends HTMLElement {
  private copyFeedbackTimer?: ReturnType<typeof setTimeout>;

  connectedCallback() {
    this.innerHTML = html;
    this.bindShareActions();
    this.bindPopulationControl();
    this.bindDetailedOutcomes();
    this.render();
  }

  // Does not scroll, since results update while editing.
  render() {
    const results = state.simulationResults;
    const card = this.querySelector('.results-card')!;
    card.classList.toggle('results-card--empty', !results);
    this.querySelector<HTMLButtonElement>('.copy-summary-btn')!.disabled =
      !results;
    this.querySelector<HTMLDetailsElement>('.detailed-outcomes')!.hidden =
      !results;
    if (!results) {
      this.renderEmpty();
      return;
    }

    this.renderWinPercentages(results);
    const note = this.querySelector<HTMLElement>('.method-note')!;
    note.hidden = false;
    note.textContent = results.methodNote;
    this.renderDetailedOutcomes(results);
    this.renderSurvivors(results);
  }

  private renderEmpty() {
    this.querySelector('.odds-bar')!.replaceChildren();
    this.querySelector('.odds-list')!.replaceChildren(
      ...state.fleets.map((fleet) => this.createOddsItem(fleet.id, '–'))
    );
    this.querySelector('#survivors-grid')!.replaceChildren(
      ...state.fleets.map((fleet) => this.createSurvivorCard(fleet.id))
    );
  }

  private createOddsItem(fleetKey: string, text: string): HTMLElement {
    return this.applyResultColor(
      el(
        'li',
        { className: 'odds-item' },
        el('span', {}, this.fleetLabel(fleetKey)),
        ' ',
        el('strong', {}, text)
      ),
      fleetKey
    );
  }

  private bindShareActions() {
    const button = this.querySelector('.copy-summary-btn') as HTMLButtonElement;
    const label = button.textContent;
    button.addEventListener('click', async () => {
      const report = formatChatReport(
        state.fleets,
        state.simulationResults!,
        battleUrl(state.fleets)
      );
      this.flashCopyFeedback(button, label, await copyToClipboard(report));
    });
  }

  private bindPopulationControl() {
    const select = this.querySelector(
      '#sector-population'
    ) as HTMLSelectElement;

    for (
      let population = 1;
      population <= MAX_POPULATION_DAMAGE_BUCKET;
      population++
    ) {
      const value = population.toString();
      select.append(el('option', { value }, value));
    }
    select.value = state.sectorPopulation.toString();

    select.addEventListener('change', () => {
      const population = Number(select.value);
      if (
        !Number.isInteger(population) ||
        population < 1 ||
        population > MAX_POPULATION_DAMAGE_BUCKET
      ) {
        select.value = state.sectorPopulation.toString();
        return;
      }

      setSectorPopulation(population);
      this.renderPopulationImpact(state.simulationResults!);
    });
  }

  private bindDetailedOutcomes() {
    const details = this.querySelector(
      '.detailed-outcomes'
    ) as HTMLDetailsElement;
    details.open = state.detailedOutcomesExpanded;
    details.addEventListener('toggle', () => {
      setDetailedOutcomesExpanded(details.open);
    });
  }

  private flashCopyFeedback(
    button: HTMLButtonElement,
    label: string,
    copied: boolean
  ) {
    button.textContent = copied ? 'Copied ✓' : 'Copy failed';
    clearTimeout(this.copyFeedbackTimer);
    this.copyFeedbackTimer = setTimeout(() => {
      button.textContent = label;
    }, 1500);
  }

  private renderWinPercentages(results: SimulationResults) {
    const outcomes = this.orderedByFleet(results.victoryProbability);
    if (results.drawProbability > 0) {
      outcomes.push(['Draw', results.drawProbability]);
    }
    this.querySelector('.odds-list')!.replaceChildren(
      ...outcomes.map(([fleetKey, probability]) =>
        this.createOddsItem(fleetKey, `${(probability * 100).toFixed(1)}%`)
      )
    );
    this.querySelector('.odds-bar')!.replaceChildren(
      ...outcomes
        .filter(([, probability]) => probability > 0)
        .map(([fleetKey, probability]) => {
          const segment = el('i', { className: 'odds-segment' });
          segment.style.flexGrow = String(probability);
          return this.applyResultColor(segment, fleetKey);
        })
    );
  }

  private renderSurvivorDistribution(results: SimulationResults): boolean {
    const entries = this.aggregateSurvivorCompositions(
      results.survivorDistribution
    ).filter((entry) => entry.probability > 0);
    const visibleEntries = entries.slice(0, 8);
    const rows = visibleEntries.map((entry) =>
      this.createCompositionRow(entry.probability, entry.survivors)
    );

    if (entries.length > visibleEntries.length) {
      const remainingProbability = entries
        .slice(visibleEntries.length)
        .reduce((sum, entry) => sum + entry.probability, 0);
      rows.push(this.createMessageRow('Other outcomes', remainingProbability));
    }

    return this.showRows(
      '#survivor-distribution-section',
      '#survivor-distribution-tbody',
      rows
    );
  }

  private aggregateSurvivorCompositions(
    entries: SimulationResults['survivorDistribution']
  ): SimulationResults['survivorDistribution'] {
    const aggregated = new Map<
      string,
      SimulationResults['survivorDistribution'][number]
    >();

    for (const entry of entries) {
      const key = JSON.stringify(
        Object.entries(entry.survivors)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([fleetKey, ships]) => [
            fleetKey,
            Object.entries(ships)
              .filter(([, count]) => count > 0)
              .sort(([left], [right]) => left.localeCompare(right)),
          ])
      );
      const existing = aggregated.get(key);
      if (existing) {
        existing.probability += entry.probability;
      } else {
        aggregated.set(key, {
          probability: entry.probability,
          survivors: entry.survivors,
        });
      }
    }

    return [...aggregated.values()].sort(
      (left, right) => right.probability - left.probability
    );
  }

  private renderDetailedOutcomes(results: SimulationResults) {
    const visible = [
      this.renderMaterialImpact(results),
      this.renderPopulationImpact(results),
      this.renderReputationImpact(results),
      this.renderSurvivorDistribution(results),
    ];
    this.querySelector<HTMLElement>('#detailed-impact-section')!.hidden =
      !visible.includes(true);
  }

  // Hides the section when it has no rows.
  private showRows(
    sectionSelector: string,
    rowsSelector: string,
    rows: HTMLElement[]
  ): boolean {
    this.querySelector(rowsSelector)!.replaceChildren(...rows);
    const visible = rows.length > 0;
    this.querySelector<HTMLElement>(sectionSelector)!.hidden = !visible;
    return visible;
  }

  private renderMaterialImpact(results: SimulationResults): boolean {
    const rows: HTMLElement[] = [];
    for (const fleet of state.fleets) {
      const material = results.materialLosses[fleet.id];
      if (!material) continue;

      const row = el(
        'tr',
        {},
        el('th', { scope: 'row' }, fleet.name),
        el('td', {}, this.formatImpactNumber(material.totalCost)),
        el(
          'td',
          {},
          material.expectedLostCost === null
            ? '—'
            : this.formatImpactNumber(material.expectedLostCost)
        )
      );
      rows.push(this.applyResultColor(row, fleet.id));
    }
    return this.showRows('#material-impact', '#material-impact-rows', rows);
  }

  private renderPopulationImpact(results: SimulationResults): boolean {
    const rows: HTMLElement[] = [];
    const [defender, ...attackers] = state.fleets;
    const canBombard = defender && !isNpcComposition(defender.shipTypes);
    for (const fleet of canBombard ? attackers : []) {
      const bucket = results.populationBombardment.byAttacker[fleet.id]?.find(
        ({ damage }) => damage === state.sectorPopulation
      );
      if (!bucket) continue;

      const probability = this.formatPercent(bucket.atLeastProbability);
      const row = el(
        'div',
        {
          className: 'population-attacker-row',
          ariaLabel: `${fleet.name}: ${probability} chance to destroy all ${state.sectorPopulation} population`,
        },
        el('div', { className: 'population-attacker-label' }, fleet.name),
        el('strong', { className: 'population-destroyed-value' }, probability)
      );
      rows.push(this.applyResultColor(row, fleet.id));
    }
    return this.showRows('#population-impact', '#population-impact-rows', rows);
  }

  private renderReputationImpact(results: SimulationResults): boolean {
    const rows: HTMLElement[] = [];
    const draws = results.reputationDraws;
    const byFleet = draws.available ? draws.byFleet : undefined;
    for (const fleet of state.fleets) {
      if (isNpcComposition(fleet.shipTypes)) continue;
      const reputation = byFleet?.[fleet.id];
      if (!reputation) continue;

      const expected = this.formatImpactNumber(reputation.expectedDraws);
      const distribution = Object.entries(reputation.probabilityByDrawCount)
        .map(
          ([draws, probability]) =>
            `${draws} draw${draws === '1' ? '' : 's'}: ${this.formatPercent(probability)}`
        )
        .join('; ');
      const row = el(
        'div',
        {
          className: 'reputation-impact-row',
          title: distribution,
          ariaLabel: `${fleet.name}: ${expected} expected reputation draws. ${distribution}`,
        },
        el('span', {}, fleet.name),
        el('strong', {}, expected)
      );
      rows.push(this.applyResultColor(row, fleet.id));
    }
    return this.showRows('#reputation-impact', '#reputation-impact-rows', rows);
  }

  private renderSurvivors(results: SimulationResults) {
    this.querySelector('#survivors-grid')!.replaceChildren(
      ...this.orderedByFleet(results.expectedSurvivors).map(
        ([fleetKey, survivors]) => this.createSurvivorCard(fleetKey, survivors)
      )
    );
  }

  // In on-screen order, with unknown fleets last.
  private orderedByFleet<T>(byFleet: Record<string, T>): [string, T][] {
    return Object.entries(byFleet)
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => {
        const positionDelta =
          this.fleetIndex(a.entry[0]) - this.fleetIndex(b.entry[0]);
        return positionDelta || a.index - b.index;
      })
      .map(({ entry }) => entry);
  }

  private createCompositionRow(
    probability: number,
    survivors: Record<string, Record<string, number>>
  ): HTMLElement {
    const shortFleetNames = deriveShortFleetNames(state.fleets);
    const survivingFleets = state.fleets
      .map((fleet, index) => ({
        key: fleet.id,
        label: shortFleetNames[index],
        text: formatCompactFleetComposition(survivors[fleet.id]),
      }))
      .filter((entry) => entry.text !== '—');

    if (survivingFleets.length === 0) {
      const row = this.createMessageRow('No surviving ships', probability);
      return this.applyResultColor(row, 'Draw');
    }

    const factionCell = el('td');
    const shipsCell = el('td');
    survivingFleets.forEach(({ key, label, text }, index) => {
      if (index > 0) shipsCell.append(el('br'));
      factionCell.append(this.createCompositionLabel(key, label));
      const ships = el('span', { className: 'composition-ship-label' }, text);
      shipsCell.append(this.applyResultColor(ships, key));
    });

    const row = el(
      'tr',
      {},
      factionCell,
      shipsCell,
      this.createProbabilityCell(probability)
    );
    return survivingFleets.length === 1
      ? this.applyResultColor(row, survivingFleets[0].key)
      : row;
  }

  // Keeps the number in view when a long name is cut off.
  private createCompositionLabel(fleetKey: string, text: string): HTMLElement {
    const [, name, suffix] = text.match(/^(.*?)(\s+\d+)?$/)!;
    const label = el(
      'span',
      { className: 'composition-fleet-label', title: text },
      el('span', { className: 'composition-fleet-name' }, name)
    );
    if (suffix) {
      label.append(
        el('span', { className: 'composition-fleet-suffix' }, suffix)
      );
    }
    return this.applyResultColor(label, fleetKey);
  }

  private createMessageRow(message: string, probability: number): HTMLElement {
    return el(
      'tr',
      {},
      el('td', { colSpan: 2 }, message),
      this.createProbabilityCell(probability)
    );
  }

  private createProbabilityCell(probability: number): HTMLElement {
    return el(
      'td',
      { className: 'composition-probability' },
      this.formatPercent(probability)
    );
  }

  private createSurvivorCard(
    fleetKey: string,
    survivors: Record<string, number> = {}
  ): HTMLElement {
    const fleet = state.fleets[this.fleetIndex(fleetKey)];
    let rows = survivorsInFleetOrder(fleet, survivors).map(
      ([type, count]): [string, string] => [type, count.toFixed(1)]
    );
    if (rows.length === 0) {
      rows = fleet.shipTypes
        .filter((ship) => ship.quantity > 0)
        .map((ship) => [ship.type, '–']);
    }
    if (rows.length === 0) rows = [['–', '']];

    const card = el(
      'div',
      { className: 'survivor-fleet-card ui-panel' },
      el(
        'div',
        { className: 'survivor-fleet-name' },
        this.fleetLabel(fleetKey)
      ),
      el(
        'table',
        { className: 'survivor-ships-table' },
        el(
          'tbody',
          { className: 'survivor-ships-tbody' },
          ...rows.map(([type, count]) =>
            el('tr', {}, el('td', {}, type), el('td', {}, count))
          )
        )
      )
    );
    return this.applyResultColor(card, fleetKey);
  }

  private formatPercent(value: number): string {
    return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;
  }

  private formatImpactNumber(value: number): string {
    return Number.isInteger(value) ? value.toString() : value.toFixed(1);
  }

  private applyResultColor<T extends HTMLElement>(
    element: T,
    fleetKey: string
  ): T {
    if (fleetKey === 'Draw') {
      element.classList.add('draw-result');
      return element;
    }
    const fleetIndex = this.fleetIndex(fleetKey);
    if (fleetIndex === Number.MAX_SAFE_INTEGER) return element;
    element.classList.add('fleet-result');
    element.style.setProperty('--fleet-result', fleetColor(fleetIndex).color);
    return element;
  }

  private fleetIndex(fleetKey: string): number {
    const index = state.fleets.findIndex((fleet) => fleet.id === fleetKey);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  }

  private fleetLabel(fleetKey: string): string {
    if (fleetKey === 'Draw') return 'Draw';
    const index = this.fleetIndex(fleetKey);
    return index === Number.MAX_SAFE_INTEGER
      ? fleetKey
      : state.fleets[index].name;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'calc-results': ResultsElement;
  }
}

customElements.define('calc-results', ResultsElement);
