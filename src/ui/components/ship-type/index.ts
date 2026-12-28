import html from './ship-type.html' with { type: 'text' };
import './ship-type.css';
import '../selector';

import ancientTileImage from '../../../assets/ship-tiles/ai-anc.webp';
import advancedAncientTileImage from '../../../assets/ship-tiles/ai-ancadv.webp';
import worldsAfarAncientTileImage from '../../../assets/ship-tiles/ai-ancwa.webp';
import guardianTileImage from '../../../assets/ship-tiles/ai-grd.webp';
import advancedGuardianTileImage from '../../../assets/ship-tiles/ai-grdadv.webp';
import worldsAfarGuardianTileImage from '../../../assets/ship-tiles/ai-grdwa.webp';
import gcdsTileImage from '../../../assets/ship-tiles/ai-gcds.webp';
import advancedGcdsTileImage from '../../../assets/ship-tiles/ai-gcdsadv.webp';
import worldsAfarGcdsTileImage from '../../../assets/ship-tiles/ai-gcdswa.webp';

import type { SelectorElement } from '../selector';
import { removeShipType, updateShipType, type ShipTypeConfig } from '@ui/state';
import {
  matchShipPreset,
  SHIP_NAMES,
  SHIP_QUANTITY_LIMITS,
  type ShipDropdownOption,
} from '@ui/ship-presets';

const SHIP_TILE_IMAGES: Partial<Record<ShipDropdownOption, string>> = {
  ancient: ancientTileImage,
  'ancient-adv': advancedAncientTileImage,
  'ancient-wa': worldsAfarAncientTileImage,
  guardian: guardianTileImage,
  'guardian-adv': advancedGuardianTileImage,
  'guardian-wa': worldsAfarGuardianTileImage,
  gcds: gcdsTileImage,
  'gcds-adv': advancedGcdsTileImage,
  'gcds-wa': worldsAfarGcdsTileImage,
};

/** An NPC ship: fixed tile artwork plus quantity. Player ships use blueprints. */
export class ShipTypeElement extends HTMLElement {
  shipType!: ShipTypeConfig;
  fleetId!: string;

  connectedCallback() {
    this.innerHTML = html;
    const preset = matchShipPreset(this.shipType.type, this.shipType.config);
    const shipName = SHIP_NAMES[preset];

    const removeBtn = this.querySelector('.remove-btn') as HTMLButtonElement;
    removeBtn.setAttribute('aria-label', `Remove ${shipName}`);
    removeBtn.addEventListener('click', () => {
      removeShipType(this.fleetId, this.shipType.id);
      this.dispatchEvent(new Event('ship-removed', { bubbles: true }));
      this.remove();
    });

    const nameSpan = this.querySelector('.ship-type-name') as HTMLSpanElement;
    nameSpan.textContent = shipName;

    this.renderShipTile(preset, shipName);
    this.bindQuantity(shipName);
  }

  private renderShipTile(preset: ShipDropdownOption, shipName: string) {
    const image = this.querySelector('.ship-tile-image') as HTMLImageElement;
    image.src = SHIP_TILE_IMAGES[preset] ?? '';
    image.alt = `${shipName} ship tile`;
    image.width = 256;
    image.height = 256;
    image.loading = 'lazy';
    image.decoding = 'async';
  }

  private bindQuantity(shipName: string) {
    const quantity = this.querySelector('calc-selector') as SelectorElement;
    quantity.label = `${shipName} quantity`;
    quantity.min = 1;
    quantity.max = SHIP_QUANTITY_LIMITS[this.shipType.type];
    quantity.value = this.shipType.quantity;
    quantity.addEventListener('change', () => {
      updateShipType(this.fleetId, this.shipType.id, {
        quantity: quantity.value,
      });
    });
  }
}

customElements.define('calc-ship-type', ShipTypeElement);
