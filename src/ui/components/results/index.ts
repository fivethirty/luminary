import html from './results.html' with { type: 'text' };
import './results.css';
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
import { isNpcComposition } from '@ui/fleet-rules';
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

  // No scrolling here: results re-render on every auto-simulate, and yanking
  // the viewport mid-edit would fight the user.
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
    const note = this.querySelector<HTMLElement>('.fallback-note')!;
    note.hidden = !results.fallbackNote;
    note.textContent = results.fallbackNote;
    this.renderDetailedOutcomes(results);
    this.renderSurvivors(results);
  }

  // The same card before there are odds: every fleet, with dashes for numbers.
  private renderEmpty() {
    const list = this.querySelector('.odds-list')!;
    const grid = this.querySelector('#survivors-grid')!;
    this.querySelector('.odds-bar')!.innerHTML = '';
    list.innerHTML = '';
    grid.innerHTML = '';

    for (const fleet of state.fleets) {
      list.appendChild(this.createOddsItem(fleet.id, '–'));
      const ships = fleet.shipTypes
        .filter((ship) => ship.quantity > 0)
        .map((ship): [string, string] => [ship.type, '–']);
      grid.appendChild(
        this.createSurvivorCard(
          fleet.id,
          ships.length > 0 ? ships : [['–', '']]
        )
      );
    }
  }

  private createOddsItem(fleetKey: string, text: string): HTMLElement {
    const item = document.createElement('li');
    item.className = 'odds-item';
    const name = document.createElement('span');
    name.textContent = this.fleetLabel(fleetKey);
    const value = document.createElement('strong');
    value.textContent = text;
    item.append(name, ' ', value);
    this.applyResultColor(item, fleetKey);
    return item;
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
      const option = document.createElement('option');
      option.value = population.toString();
      option.textContent = population.toString();
      select.appendChild(option);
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

  // A stacked bar with every outcome named underneath, so small chances keep
  // their label and the same layout works at any width.
  private renderWinPercentages(results: SimulationResults) {
    const bar = this.querySelector('.odds-bar')!;
    const list = this.querySelector('.odds-list')!;
    bar.innerHTML = '';
    list.innerHTML = '';

    const outcomes = this.orderedByFleet(results.victoryProbability);
    outcomes.push(['Draw', results.drawProbability]);
    for (const [fleetKey, probability] of outcomes) {
      if (probability <= 0) continue;

      const segment = document.createElement('i');
      segment.className = 'odds-segment';
      segment.style.flexGrow = String(probability);

      this.applyResultColor(segment, fleetKey);

      bar.appendChild(segment);
      list.appendChild(
        this.createOddsItem(fleetKey, `${(probability * 100).toFixed(1)}%`)
      );
    }
  }

  private renderSurvivorDistribution(results: SimulationResults): boolean {
    const section = this.querySelector(
      '#survivor-distribution-section'
    ) as HTMLElement;
    const tbody = this.querySelector('#survivor-distribution-tbody')!;
    tbody.innerHTML = '';

    const entries = this.aggregateSurvivorCompositions(
      results.survivorDistribution
    ).filter((entry) => entry.probability > 0);
    if (entries.length === 0) {
      section.style.display = 'none';
      return false;
    }

    const visibleEntries = entries.slice(0, 8);
    for (const entry of visibleEntries) {
      tbody.appendChild(
        this.createCompositionRow(entry.probability, entry.survivors)
      );
    }

    if (entries.length > visibleEntries.length) {
      const remainingProbability = entries
        .slice(visibleEntries.length)
        .reduce((sum, entry) => sum + entry.probability, 0);
      tbody.appendChild(this.createOtherCompositionRow(remainingProbability));
    }

    section.style.display = 'block';
    return true;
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
    const materialVisible = this.renderMaterialImpact(results);
    const populationVisible = this.renderPopulationImpact(results);
    const reputationVisible = this.renderReputationImpact(results);
    const survivorDistributionVisible =
      this.renderSurvivorDistribution(results);
    const detailedSection = this.querySelector(
      '#detailed-impact-section'
    ) as HTMLElement;
    detailedSection.style.display =
      materialVisible ||
      populationVisible ||
      reputationVisible ||
      survivorDistributionVisible
        ? 'block'
        : 'none';
  }

  private renderMaterialImpact(results: SimulationResults): boolean {
    const section = this.querySelector('#material-impact') as HTMLElement;
    const rows = this.querySelector('#material-impact-rows')!;
    rows.innerHTML = '';

    for (const fleet of state.fleets) {
      const material = results.materialLosses[fleet.id];
      if (!material) continue;

      const row = document.createElement('tr');
      this.applyResultColor(row, fleet.id);

      const fleetCell = document.createElement('th');
      fleetCell.scope = 'row';
      fleetCell.textContent = fleet.name;

      const costCell = document.createElement('td');
      costCell.textContent = this.formatImpactNumber(material.totalCost);

      const lossCell = document.createElement('td');
      lossCell.textContent =
        material.expectedLostCost === null
          ? '—'
          : this.formatImpactNumber(material.expectedLostCost);

      row.appendChild(fleetCell);
      row.appendChild(costCell);
      row.appendChild(lossCell);
      rows.appendChild(row);
    }

    const visible = rows.children.length > 0;
    section.style.display = visible ? 'block' : 'none';
    return visible;
  }

  private renderPopulationImpact(results: SimulationResults): boolean {
    const section = this.querySelector('#population-impact') as HTMLElement;
    const rows = this.querySelector('#population-impact-rows')!;
    rows.innerHTML = '';

    const defender = state.fleets[0];
    const visible =
      Boolean(defender) &&
      !isNpcComposition(defender.shipTypes) &&
      Object.keys(results.populationBombardment.byAttacker).length > 0;
    if (!visible) {
      section.style.display = 'none';
      return false;
    }

    for (const fleet of state.fleets.slice(1)) {
      const bombardment = results.populationBombardment.byAttacker[fleet.id];
      if (!bombardment) continue;

      const row = document.createElement('div');
      row.className = 'population-attacker-row';
      this.applyResultColor(row, fleet.id);

      const label = document.createElement('div');
      label.className = 'population-attacker-label';
      label.textContent = fleet.name;

      const selectedBucket = bombardment.find(
        (bucket) => bucket.damage === state.sectorPopulation
      );
      if (!selectedBucket) continue;

      const probability = document.createElement('strong');
      probability.className = 'population-destroyed-value';
      probability.textContent = this.formatPercent(
        selectedBucket.atLeastProbability
      );
      row.setAttribute(
        'aria-label',
        `${fleet.name}: ${probability.textContent} chance to destroy all ${state.sectorPopulation} population`
      );

      row.appendChild(label);
      row.appendChild(probability);
      rows.appendChild(row);
    }

    section.style.display = 'block';
    return true;
  }

  private renderReputationImpact(results: SimulationResults): boolean {
    const section = this.querySelector('#reputation-impact') as HTMLElement;
    const rows = this.querySelector('#reputation-impact-rows')!;
    rows.innerHTML = '';

    if (!results.reputationDraws.available) {
      section.style.display = 'none';
      return false;
    }

    for (const fleet of state.fleets) {
      if (isNpcComposition(fleet.shipTypes)) continue;
      const reputation = results.reputationDraws.byFleet[fleet.id];
      if (!reputation) continue;

      const row = document.createElement('div');
      row.className = 'reputation-impact-row';
      this.applyResultColor(row, fleet.id);

      const label = document.createElement('span');
      label.textContent = fleet.name;
      const value = document.createElement('strong');
      value.textContent = this.formatImpactNumber(reputation.expectedDraws);

      const distribution = Object.entries(reputation.probabilityByDrawCount)
        .map(
          ([draws, probability]) =>
            `${draws} draw${draws === '1' ? '' : 's'}: ${this.formatPercent(probability)}`
        )
        .join('; ');
      row.title = distribution;
      row.setAttribute(
        'aria-label',
        `${fleet.name}: ${value.textContent} expected reputation draws. ${distribution}`
      );

      row.appendChild(label);
      row.appendChild(value);
      rows.appendChild(row);
    }

    const visible = rows.children.length > 0;
    section.style.display = visible ? 'block' : 'none';
    return visible;
  }

  private renderSurvivors(results: SimulationResults) {
    const survivorsSection = this.querySelector(
      '#survivors-section'
    ) as HTMLElement;
    const grid = this.querySelector('#survivors-grid')!;
    grid.innerHTML = '';

    let hasSurvivors = false;

    for (const [fleetKey, survivors] of this.orderedByFleet(
      results.expectedSurvivors
    )) {
      const survivorEntries = survivorsInFleetOrder(
        state.fleets[this.fleetIndex(fleetKey)],
        survivors as Record<string, number>
      );

      if (survivorEntries.length > 0) {
        hasSurvivors = true;
        grid.appendChild(
          this.createSurvivorCard(
            fleetKey,
            survivorEntries.map(([type, count]) => [type, count.toFixed(1)])
          )
        );
      }
    }

    survivorsSection.style.display = hasSurvivors ? 'block' : 'none';
  }

  // Orders entries by the fleets' on-screen order (defender is fleet 0, so it
  // always lists first), regardless of the order the result producer used.
  // Keys not found in the fleet list keep their insertion order at the end.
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
    const row = document.createElement('tr');
    const shortFleetNames = deriveShortFleetNames(state.fleets);
    const survivingFleets = state.fleets
      .map((fleet, index) => ({
        key: fleet.id,
        label: shortFleetNames[index],
        text: formatCompactFleetComposition(survivors[fleet.id]),
      }))
      .filter((entry) => entry.text !== '—');

    if (survivingFleets.length === 1) {
      this.applyResultColor(row, survivingFleets[0].key);
    } else if (survivingFleets.length === 0) {
      row.classList.add('draw-result');
    }

    const factionCell = document.createElement('td');
    const shipsCell = document.createElement('td');
    if (survivingFleets.length === 0) {
      factionCell.colSpan = 2;
      factionCell.textContent = 'No surviving ships';
    } else {
      survivingFleets.forEach((entry, index) => {
        if (index > 0) {
          shipsCell.appendChild(document.createElement('br'));
        }
        const label = document.createElement('span');
        label.className = 'composition-fleet-label';
        this.applyResultColor(label, entry.key);
        label.title = entry.label;

        const suffixMatch = entry.label.match(/^(.*?)(\s+\d+)$/);
        const name = document.createElement('span');
        name.className = 'composition-fleet-name';
        name.textContent = suffixMatch?.[1] ?? entry.label;
        label.appendChild(name);

        if (suffixMatch) {
          const suffix = document.createElement('span');
          suffix.className = 'composition-fleet-suffix';
          suffix.textContent = suffixMatch[2];
          label.appendChild(suffix);
        }

        factionCell.appendChild(label);
        const ships = document.createElement('span');
        ships.className = 'composition-ship-label';
        this.applyResultColor(ships, entry.key);
        ships.textContent = entry.text;
        shipsCell.appendChild(ships);
      });
    }

    const probabilityCell = document.createElement('td');
    probabilityCell.className = 'composition-probability';
    probabilityCell.textContent = this.formatPercent(probability);

    row.appendChild(factionCell);
    if (survivingFleets.length > 0) {
      row.appendChild(shipsCell);
    }
    row.appendChild(probabilityCell);
    return row;
  }

  private createOtherCompositionRow(probability: number): HTMLElement {
    const row = document.createElement('tr');

    const outcomesCell = document.createElement('td');
    outcomesCell.colSpan = 2;
    outcomesCell.textContent = 'Other outcomes';

    const probabilityCell = document.createElement('td');
    probabilityCell.className = 'composition-probability';
    probabilityCell.textContent = this.formatPercent(probability);

    row.appendChild(outcomesCell);
    row.appendChild(probabilityCell);
    return row;
  }

  private createSurvivorCard(
    fleetKey: string,
    survivors: [string, string][]
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = 'survivor-fleet-card ui-panel';
    this.applyResultColor(card, fleetKey);

    const nameDiv = document.createElement('div');
    nameDiv.className = 'survivor-fleet-name';
    nameDiv.textContent = this.fleetLabel(fleetKey);

    const table = document.createElement('table');
    table.className = 'survivor-ships-table';

    const tbody = document.createElement('tbody');
    tbody.className = 'survivor-ships-tbody';

    survivors.forEach(([type, count]) => {
      const row = document.createElement('tr');

      const typeCell = document.createElement('td');
      typeCell.textContent = type;

      const countCell = document.createElement('td');
      countCell.textContent = count;

      row.appendChild(typeCell);
      row.appendChild(countCell);
      tbody.appendChild(row);
    });

    table.appendChild(tbody);
    card.appendChild(nameDiv);
    card.appendChild(table);

    return card;
  }

  private formatPercent(value: number): string {
    return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;
  }

  private formatImpactNumber(value: number): string {
    return Number.isInteger(value) ? value.toString() : value.toFixed(1);
  }

  private applyResultColor(element: HTMLElement, fleetKey: string) {
    if (fleetKey === 'Draw') {
      element.classList.add('draw-result');
      return;
    }
    const fleetIndex = this.fleetIndex(fleetKey);
    if (fleetIndex === Number.MAX_SAFE_INTEGER) return;
    element.classList.add('fleet-result');
    element.style.setProperty('--fleet-result', fleetColor(fleetIndex).color);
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

customElements.define('calc-results', ResultsElement);
