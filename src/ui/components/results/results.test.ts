import { test, expect, beforeEach, describe } from 'bun:test';
import './index';
import type { ResultsElement } from './index';
import { addFleet, resetFleets, setSimulationResults, state } from '@ui/state';
import { simulationResults } from '@ui/test-helpers';

function oddsText(element: HTMLElement): (string | null)[] {
  return Array.from(element.querySelectorAll('.odds-item')).map(
    (item) => item.textContent
  );
}

describe('Results', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetFleets();
    setSimulationResults(null);
  });

  test('displays percentages correctly', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.753,
          'fleet-1': 0.247,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    expect(oddsText(element)).toEqual(['Defender 75.3%', 'Attacker 24.7%']);
  });

  test('omits zero-probability fleets from victory odds', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.7,
          'fleet-1': 0.3,
          'fleet-2': 0,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    expect(oddsText(element)).toEqual(['Defender 70.0%', 'Attacker 30.0%']);
  });

  test('names every outcome with an exact percentage, however small', () => {
    addFleet();
    state.fleets[2].name = 'Attacker 2';
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.93,
          'fleet-1': 0.06,
          'fleet-2': 0.004,
        },
        drawProbability: 0.006,
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    expect(oddsText(element)).toEqual([
      'Defender 93.0%',
      'Attacker 6.0%',
      'Attacker 2 0.4%',
      'Draw 0.6%',
    ]);
    const widths = Array.from(
      element.querySelectorAll<HTMLElement>('.odds-bar .odds-segment')
    ).map((segment) => Number(segment.style.flexGrow));
    expect(widths).toEqual([0.93, 0.06, 0.004, 0.006]);
  });

  test('uses stable IDs and distinct colors when display names collide', () => {
    addFleet();
    state.fleets[1].name = 'Terran';
    state.fleets[2].name = 'Terran';
    const [defenderId, firstAttackerId, secondAttackerId] = state.fleets.map(
      (fleet) => fleet.id
    );
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          [defenderId]: 0.25,
          [firstAttackerId]: 0.35,
          [secondAttackerId]: 0.4,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const segments = element.querySelectorAll('.odds-item');
    const colors = Array.from(segments, (segment) =>
      (segment as HTMLElement).style.getPropertyValue('--fleet-result')
    );
    expect(new Set(colors).size).toBe(3);
    expect(segments[1].querySelector('span')?.textContent).toBe('Terran');
    expect(segments[2].querySelector('span')?.textContent).toBe('Terran');
  });

  test('colors outcomes to match the fleet cards', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.25,
          'fleet-1': 0.75,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const attackerSegment = element.querySelectorAll(
      '.odds-item'
    )[1] as HTMLElement;
    expect(attackerSegment.style.getPropertyValue('--fleet-result')).toBe(
      '#6183bb'
    );
  });

  test('displays draw probability when present', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.4,
          'fleet-1': 0.35,
        },
        drawProbability: 0.25,
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const oddsItems = element.querySelectorAll('.odds-item');
    expect(oddsItems.length).toBe(3); // 2 fleets + draw

    const drawItem = element.querySelector('.odds-item.draw-result');
    expect(drawItem).not.toBeNull();

    expect(drawItem!.textContent).toBe('Draw 25.0%');
  });

  test('lists the defender first even when results arrive attacker-first', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-1': 0.55,
          'fleet-0': 0.45,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const names = Array.from(element.querySelectorAll('.odds-item')).map(
      (item) => item.querySelector('span')?.textContent
    );
    expect(names).toEqual(['Defender', 'Attacker']);
  });

  test('hides draw when probability is 0', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          'fleet-0': 0.6,
          'fleet-1': 0.4,
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const drawItem = element.querySelector('.odds-item.draw-result');
    expect(drawItem).toBeNull();
  });

  test('displays expected survivors', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: { 'fleet-0': 1.0 },
        expectedSurvivors: {
          'fleet-0': {
            Interceptor: 2.5,
            Cruiser: 1.2,
            Dreadnought: 0.8,
          },
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const survivorsSection = element.querySelector(
      '#survivors-section'
    ) as HTMLElement;
    expect(survivorsSection.style.display).toBe('block');

    const fleetSurvivors = element.querySelectorAll('.survivor-fleet-card');
    expect(fleetSurvivors.length).toBe(1);

    const shipItems = element.querySelectorAll('.survivor-ships-tbody tr');
    expect(shipItems.length).toBe(3);

    // Check ship counts are formatted correctly
    const shipCounts = Array.from(
      element.querySelectorAll('.survivor-ships-tbody td:nth-child(2)')
    ).map((el) => el.textContent);
    expect(shipCounts).toEqual(['2.5', '1.2', '0.8']);
  });

  test('displays survivor composition distribution', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: { 'fleet-0': 0.35, 'fleet-1': 0.65 },
        survivorDistribution: [
          {
            probability: 0.42,
            survivors: {
              'fleet-0': {},
              'fleet-1': {
                Interceptor: 2,
                Starbase: 1,
                Cruiser: 1,
                Orbital: 1,
                Dreadnought: 1,
              },
            },
          },
          {
            probability: 0.24,
            survivors: {
              'fleet-0': { Ancient: 1 },
              'fleet-1': {},
            },
          },
        ],
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const rows = element.querySelectorAll('#survivor-distribution-tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('td:nth-child(1)')?.textContent).toBe(
      'Attacker'
    );
    expect(rows[0].querySelector('td:nth-child(2)')?.textContent).toBe(
      'D,C,2I,O,S'
    );
    expect(rows[0].querySelector('td:nth-child(3)')?.textContent).toBe('42.0%');
    expect(
      Array.from(
        element.querySelectorAll('.composition-table thead th'),
        (heading) => heading.textContent
      )
    ).toEqual(['Faction', 'Ship', 'Odds']);
    expect(rows[0].textContent).not.toContain('Interceptor');
    expect(rows[0].textContent).not.toContain('Cruiser');
    expect(rows[0].textContent).toContain('42.0%');
    expect(rows[1].textContent).toContain('Anc');
    expect(rows[1].textContent).toContain('24.0%');
  });

  test('colors survivor composition attackers by fleet', () => {
    addFleet();
    state.fleets[2].name = 'Attacker 2';
    const [defenderId, firstAttackerId, secondAttackerId] = state.fleets.map(
      (fleet) => fleet.id
    );
    setSimulationResults(
      simulationResults({
        victoryProbability: {
          [defenderId]: 0.2,
          [firstAttackerId]: 0.3,
          [secondAttackerId]: 0.5,
        },
        survivorDistribution: [
          {
            probability: 0.5,
            survivors: {
              [defenderId]: {},
              [firstAttackerId]: {},
              [secondAttackerId]: { Cruiser: 1 },
            },
          },
        ],
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const row = element.querySelector('#survivor-distribution-tbody tr')!;
    const attackerLabel = row.querySelector('.composition-fleet-label')!;
    const shipLabel = row.querySelector('.composition-ship-label')!;
    for (const element of [row, attackerLabel, shipLabel]) {
      expect(
        (element as HTMLElement).style.getPropertyValue('--fleet-result')
      ).toBe('#9ece6a');
    }
    expect(
      attackerLabel.querySelector('.composition-fleet-name')?.textContent
    ).toBe('Attacker');
    expect(
      attackerLabel.querySelector('.composition-fleet-suffix')?.textContent
    ).toBe(' 2');
  });

  test('uses shortened faction names in survivor compositions', () => {
    const attacker = state.fleets[1];
    attacker.factionId = 'eridani';
    attacker.name = 'Eridani Empire';
    setSimulationResults(
      simulationResults({
        survivorDistribution: [
          {
            probability: 1,
            survivors: {
              [state.fleets[0].id]: {},
              [attacker.id]: { Cruiser: 1 },
            },
          },
        ],
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    expect(element.querySelector('.composition-fleet-label')?.textContent).toBe(
      'Eridani'
    );
  });

  test('merges outcomes with the same survivors into one row', () => {
    const [defenderId, attackerId] = state.fleets.map((fleet) => fleet.id);
    setSimulationResults(
      simulationResults({
        survivorDistribution: [
          {
            probability: 0.3,
            survivors: {
              [defenderId]: {},
              [attackerId]: { Cruiser: 1 },
            },
          },
          {
            probability: 0.2,
            survivors: {
              [defenderId]: {},
              [attackerId]: { Cruiser: 1 },
            },
          },
        ],
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const rows = element.querySelectorAll('#survivor-distribution-tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('50.0%');
  });

  test('summarizes material, population, and reputation impact compactly', () => {
    const [defenderId, attackerId] = state.fleets.map((fleet) => fleet.id);
    setSimulationResults(
      simulationResults({
        materialLosses: {
          [defenderId]: {
            totalCost: 13,
            expectedRemainingCost: 4.75,
            expectedLostCost: 8.25,
            lossDistribution: [],
          },
          [attackerId]: {
            totalCost: 10,
            expectedRemainingCost: 6,
            expectedLostCost: 4,
            lossDistribution: [],
          },
        },
        populationBombardment: {
          byAttacker: {
            [attackerId]: Array.from({ length: 8 }, (_, damage) => ({
              damage,
              exactProbability: damage === 0 ? 0.5 : 0,
              atLeastProbability:
                damage === 0 ? 1 : Math.max(0, 0.6 - damage / 10),
            })),
          },
        },
        reputationDraws: {
          available: true,
          byFleet: {
            [defenderId]: {
              probabilityByDrawCount: {
                1: 0,
                2: 0.5,
                3: 0.5,
                4: 0,
                5: 0,
              },
              expectedDraws: 2.5,
            },
            [attackerId]: {
              probabilityByDrawCount: {
                1: 0.25,
                2: 0,
                3: 0,
                4: 0,
                5: 0.75,
              },
              expectedDraws: 4,
            },
          },
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const materialRows = element.querySelectorAll('#material-impact-rows tr');
    expect(materialRows).toHaveLength(2);
    expect(materialRows[0].textContent).toBe('Defender138.3');
    expect(materialRows[1].textContent).toBe('Attacker104');

    const populationSelect = element.querySelector(
      '#sector-population'
    ) as HTMLSelectElement;
    expect(populationSelect.value).toBe('2');
    expect(
      element.querySelector('.population-attacker-label')?.textContent
    ).toBe('Attacker');
    expect(
      element.querySelector('.population-destroyed-value')?.textContent
    ).toBe('40.0%');
    expect(element.querySelector('#population-impact-note')).toBeNull();

    populationSelect.value = '4';
    populationSelect.dispatchEvent(new Event('change'));
    expect(
      element.querySelector('.population-destroyed-value')?.textContent
    ).toBe('20.0%');

    element.remove();
    const refreshedElement = document.createElement(
      'calc-results'
    ) as ResultsElement;
    document.body.appendChild(refreshedElement);
    expect(
      (
        refreshedElement.querySelector(
          '#sector-population'
        ) as HTMLSelectElement
      ).value
    ).toBe('4');
    expect(
      refreshedElement.querySelector('.population-destroyed-value')?.textContent
    ).toBe('20.0%');

    const reputation = refreshedElement.querySelectorAll(
      '.reputation-impact-row'
    );
    expect(reputation).toHaveLength(2);
    expect(reputation[0].textContent).toBe('Defender2.5');
    expect(reputation[1].textContent).toBe('Attacker4');
  });

  test('keeps lower-priority outcomes collapsed by default', () => {
    setSimulationResults(
      simulationResults({
        survivorDistribution: [
          {
            probability: 1,
            survivors: { 'fleet-1': { Interceptor: 1 } },
          },
        ],
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const details = element.querySelector('.detailed-outcomes')!;
    expect(details.hasAttribute('open')).toBe(false);
    const summary = details.querySelector('summary')!;
    expect(summary.textContent).toBe('Detailed outcomes');
    expect(details.contains(element.querySelector('#material-impact'))).toBe(
      true
    );
    expect(details.contains(element.querySelector('#population-impact'))).toBe(
      true
    );
    expect(details.contains(element.querySelector('#survivors-section'))).toBe(
      false
    );
    expect(details.contains(element.querySelector('#reputation-impact'))).toBe(
      true
    );
  });

  test('remembers whether detailed outcomes is expanded across results', () => {
    setSimulationResults(simulationResults());
    const firstElement = document.createElement(
      'calc-results'
    ) as ResultsElement;
    document.body.appendChild(firstElement);

    const firstDetails = firstElement.querySelector(
      '.detailed-outcomes'
    ) as HTMLDetailsElement;
    firstDetails.open = true;
    firstDetails.dispatchEvent(new Event('toggle'));

    setSimulationResults(simulationResults({ drawProbability: 0.1 }));
    firstElement.remove();
    const nextElement = document.createElement(
      'calc-results'
    ) as ResultsElement;
    document.body.appendChild(nextElement);

    const nextDetails = nextElement.querySelector(
      '.detailed-outcomes'
    ) as HTMLDetailsElement;
    expect(nextDetails.open).toBe(true);

    nextDetails.open = false;
    nextDetails.dispatchEvent(new Event('toggle'));
    nextElement.remove();
    const finalElement = document.createElement(
      'calc-results'
    ) as ResultsElement;
    document.body.appendChild(finalElement);

    expect(
      (finalElement.querySelector('.detailed-outcomes') as HTMLDetailsElement)
        .open
    ).toBe(false);
  });

  test('shows one selected population-destruction chance per attacker', () => {
    addFleet();
    state.fleets[2].name = 'Attacker 2';
    const [, firstAttackerId, secondAttackerId] = state.fleets.map(
      (fleet) => fleet.id
    );
    const buckets = (chance: number) =>
      Array.from({ length: 8 }, (_, damage) => ({
        damage,
        exactProbability: damage === 0 ? 1 - chance : 0,
        atLeastProbability: damage === 0 ? 1 : chance,
      }));

    setSimulationResults(
      simulationResults({
        populationBombardment: {
          byAttacker: {
            [firstAttackerId]: buckets(0.2),
            [secondAttackerId]: buckets(0.35),
          },
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const rows = element.querySelectorAll('.population-attacker-row');
    expect(rows).toHaveLength(2);
    expect(
      rows[0].querySelector('.population-attacker-label')?.textContent
    ).toBe('Attacker');
    expect(
      rows[0].querySelector('.population-destroyed-value')?.textContent
    ).toBe('20.0%');
    expect(rows[0].getAttribute('aria-label')).toBe(
      'Attacker: 20.0% chance to destroy all 2 population'
    );
    expect(
      rows[1].querySelector('.population-attacker-label')?.textContent
    ).toBe('Attacker 2');
    expect(
      rows[1].querySelector('.population-destroyed-value')?.textContent
    ).toBe('35.0%');
    expect(rows[1].getAttribute('aria-label')).toBe(
      'Attacker 2: 35.0% chance to destroy all 2 population'
    );
  });

  test('hides survivors section when no survivors', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: { 'fleet-0': 0.5, 'fleet-1': 0.5 },
        expectedSurvivors: {
          'fleet-0': {},
          'fleet-1': {},
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const survivorsSection = element.querySelector(
      '#survivors-section'
    ) as HTMLElement;
    expect(survivorsSection.style.display).toBe('none');
  });

  test('filters out ships with 0 survivors', () => {
    setSimulationResults(
      simulationResults({
        victoryProbability: { 'fleet-0': 1.0 },
        expectedSurvivors: {
          'fleet-0': {
            Interceptor: 2.0,
            Cruiser: 0,
            Dreadnought: 1.0,
          },
        },
      })
    );

    const element = document.createElement('calc-results') as ResultsElement;
    document.body.appendChild(element);

    const shipItems = element.querySelectorAll('.survivor-ships-tbody tr');
    expect(shipItems.length).toBe(2);

    const shipTypes = Array.from(
      element.querySelectorAll('.survivor-ships-tbody td:nth-child(1)')
    ).map((el) => el.textContent);
    expect(shipTypes).toEqual(['Interceptor', 'Dreadnought']);
  });
});
