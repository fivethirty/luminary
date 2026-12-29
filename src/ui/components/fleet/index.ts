import html from './fleet.html' with { type: 'text' };
import './fleet.css';
import '../ship-type';
import '../ship-blueprint';
import type { ShipTypeElement } from '../ship-type';
import type { ShipBlueprintElement } from '../ship-blueprint';
import { isPlayerShipType } from '@calc/ship';
import type { FleetState } from '@ui/state';
import {
  isNpcFleet,
  removeFleet,
  setDefenderSide,
  setFleetFaction,
  toggleAntimatterSplitter,
  setFleetPlannerType,
} from '@ui/state';
import { ANCIENTS, FACTIONS, type FactionId } from '@game/factions';
import { fleetColor, fleetRoleName } from '@ui/fleet-metadata';

export class FleetElement extends HTMLElement {
  fleet!: FleetState;
  private fleetIndex = 0;

  connectedCallback() {
    this.innerHTML = html;

    this.fleetIndex = Number(this.getAttribute('fleet-index') ?? '0');
    this.bindFactionSelect();
    this.updateFaction();
    this.applyFleetColor();

    const removeBtn = this.querySelector('.remove-btn') as HTMLButtonElement;
    const canRemove = this.getAttribute('can-remove') !== 'false';
    removeBtn.setAttribute('aria-label', `Remove ${this.roleName()} fleet`);
    if (!canRemove) {
      removeBtn.disabled = true;
    } else {
      removeBtn.addEventListener('click', () => {
        removeFleet(this.fleet.id);
        this.dispatchEvent(
          new CustomEvent('fleet-removed', {
            bubbles: true,
            detail: { fleetId: this.fleet.id },
          })
        );
      });
    }

    const antimatterCheckbox = this.querySelector(
      '.antimatter-splitter-checkbox'
    ) as HTMLInputElement;
    antimatterCheckbox.checked = this.fleet.antimatterSplitter;
    antimatterCheckbox.addEventListener('change', () => {
      toggleAntimatterSplitter(this.fleet.id);
    });

    const plannerTypeSelect = this.querySelector(
      '.planner-type-select'
    ) as HTMLSelectElement;
    plannerTypeSelect.value = this.fleet.plannerType;
    plannerTypeSelect.addEventListener('change', () => {
      const value = plannerTypeSelect.value;
      if (value !== 'npc' && value !== 'dps' && value !== 'optimal') return;
      setFleetPlannerType(this.fleet.id, value);
    });

    this.updateTechControls();
    this.renderShips();
  }

  refreshMetadata() {
    this.updateFaction();
    this.applyFleetColor();
    this.renderShips();
    this.updateTechControls();
  }

  private applyFleetColor() {
    const fleetRoot = this.querySelector('.fleet') as HTMLElement | null;
    if (!fleetRoot) return;
    const color = fleetColor(this.fleetIndex);
    fleetRoot.style.setProperty('--fleet-accent-source', color.color);
  }

  private updateFaction() {
    const npc = this.isNpcSide();
    const select = this.querySelector('.faction-select') as HTMLSelectElement;
    select.value = npc ? ANCIENTS : (this.fleet.factionId ?? '');

    // NPC ships have no technologies or choice of targeting.
    (this.querySelector('.fleet-tech') as HTMLElement).hidden =
      npc || this.fleet.shipTypes.length === 0;
  }

  // A missing attribute defaults to defender (permissive).
  private isDefender(): boolean {
    return this.getAttribute('is-defender') !== 'false';
  }

  private isNpcSide(): boolean {
    return this.isDefender() && isNpcFleet(this.fleet);
  }

  private roleName(): string {
    const fleetCount = Number(this.getAttribute('fleet-count') ?? '2');
    return fleetRoleName(this.fleetIndex, fleetCount);
  }

  private bindFactionSelect() {
    const role = this.roleName();
    this.querySelector('.fleet-role')!.textContent = role;

    const select = this.querySelector('.faction-select') as HTMLSelectElement;
    select.setAttribute('aria-label', `${role} faction`);
    const addOption = (value: string, label: string) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
      return option;
    };
    addOption('', 'Faction').disabled = true;
    if (this.isDefender()) addOption(ANCIENTS, 'The Ancients');
    for (const { id, label } of FACTIONS) {
      if (id) addOption(id, label);
    }

    select.addEventListener('change', () => {
      if (select.value === ANCIENTS) {
        setDefenderSide(this.fleet.id, 'npc');
      } else {
        const factionId = select.value as FactionId;
        setDefenderSide(this.fleet.id, 'player');
        setFleetFaction(this.fleet.id, factionId);
      }
      this.refreshMetadata();
    });
  }

  private renderShips() {
    const shipsContainer = this.querySelector('.fleet-ships') as HTMLDivElement;
    shipsContainer.innerHTML = '';

    this.fleet.shipTypes.forEach((shipType) => {
      if (isPlayerShipType(shipType.type)) {
        const blueprintElement = document.createElement(
          'calc-ship-blueprint'
        ) as ShipBlueprintElement;
        blueprintElement.classList.add('ship-blueprint-card');
        blueprintElement.shipType = shipType;
        blueprintElement.fleetId = this.fleet.id;
        blueprintElement.factionId = this.fleet.factionId;
        shipsContainer.appendChild(blueprintElement);
        return;
      }
      const shipElement = document.createElement(
        'calc-ship-type'
      ) as ShipTypeElement;
      shipElement.classList.add('ship-blueprint-card');
      shipElement.shipType = shipType;
      shipElement.fleetId = this.fleet.id;
      shipsContainer.appendChild(shipElement);
    });
  }

  private updateTechControls() {
    const splitter = this.querySelector(
      '.antimatter-splitter-checkbox'
    ) as HTMLInputElement;
    splitter.checked = this.fleet.antimatterSplitter;
    const planner = this.querySelector(
      '.planner-type-select'
    ) as HTMLSelectElement;
    planner.value = this.fleet.plannerType;
  }
}

customElements.define('calc-fleet', FleetElement);
