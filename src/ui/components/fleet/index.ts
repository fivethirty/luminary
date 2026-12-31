import html from './fleet.html?raw';
import '../ship-type';
import '../ship-blueprint';
import { isPlayerShipType } from '@calc/ship';
import type { FleetState } from '@ui/state';
import {
  isNpcFleet,
  removeFleet,
  setDefenderSide,
  setFleetFaction,
  toggleAntimatterSplitter,
} from '@ui/state';
import { ANCIENTS, FACTIONS, type FactionId } from '@game/factions';
import { el } from '@ui/el';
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

    // NPC ships have no technologies.
    (this.querySelector('.fleet-tech') as HTMLElement).hidden =
      npc || this.fleet.shipTypes.length === 0;
  }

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
      const option = el('option', { value }, label);
      select.append(option);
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
    this.querySelector('.fleet-ships')!.replaceChildren(
      ...this.fleet.shipTypes.map((shipType) =>
        isPlayerShipType(shipType.type)
          ? el('calc-ship-blueprint', {
              shipType,
              fleetId: this.fleet.id,
              factionId: this.fleet.factionId,
            })
          : el('calc-ship-type', { shipType, fleetId: this.fleet.id })
      )
    );
  }

  private updateTechControls() {
    const splitter = this.querySelector(
      '.antimatter-splitter-checkbox'
    ) as HTMLInputElement;
    splitter.checked = this.fleet.antimatterSplitter;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'calc-fleet': FleetElement;
  }
}

customElements.define('calc-fleet', FleetElement);
