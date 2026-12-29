import html from './ship-type.html' with { type: 'text' };
import '../ship-blueprint/ship-blueprint.css';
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
import { preloadImages } from '@ui/preload-images';
import {
  addOrSwapShipPreset,
  updateShipType,
  type ShipTypeConfig,
} from '@ui/state';
import {
  matchShipPreset,
  presetKeysForType,
  SHIP_NAMES,
  SHIP_QUANTITY_LIMITS,
  type ShipDropdownOption,
} from '@game/ship-presets';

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
preloadImages(Object.values(SHIP_TILE_IMAGES));

/** An NPC ship: fixed tile artwork plus quantity and version. Player ships use blueprints. */
export class ShipTypeElement extends HTMLElement {
  shipType!: ShipTypeConfig;
  fleetId!: string;

  connectedCallback() {
    this.innerHTML = html;
    // The base version, whose name is the ship's own.
    const shipName = SHIP_NAMES[presetKeysForType(this.shipType.type)[0]];

    this.querySelector('.ship-name')!.textContent = shipName;
    this.renderShipTile();
    this.bindVersion(shipName);
    this.bindQuantity(shipName);
  }

  private renderFielded() {
    this.classList.toggle('ship--unfielded', this.shipType.quantity === 0);
  }

  private renderShipTile() {
    const preset = matchShipPreset(this.shipType.type, this.shipType.config);
    const image = this.querySelector('.ship-tile-image') as HTMLImageElement;
    image.src = SHIP_TILE_IMAGES[preset] ?? '';
    image.alt = `${SHIP_NAMES[preset]} ship tile`;
    image.width = 256;
    image.height = 256;
    image.decoding = 'sync';
  }

  // The options are in the order of each type's presets.
  private bindVersion(shipName: string) {
    const presets = presetKeysForType(this.shipType.type);
    const select = this.querySelector('.version-select') as HTMLSelectElement;
    select.setAttribute('aria-label', `${shipName} version`);
    select.title = 'Version';
    Array.from(select.options).forEach((option, index) => {
      option.value = presets[index];
    });
    select.value = matchShipPreset(this.shipType.type, this.shipType.config);
    select.addEventListener('change', () => {
      addOrSwapShipPreset(this.fleetId, select.value as ShipDropdownOption);
      this.renderShipTile();
    });
  }

  private bindQuantity(shipName: string) {
    const quantity = this.querySelector('calc-selector') as SelectorElement;
    quantity.label = `${shipName} quantity`;
    quantity.min = 0;
    quantity.max = SHIP_QUANTITY_LIMITS[this.shipType.type];
    quantity.value = this.shipType.quantity;
    quantity.addEventListener('change', () => {
      updateShipType(this.fleetId, this.shipType.id, {
        quantity: quantity.value,
      });
      this.renderFielded();
    });
    this.renderFielded();
  }
}

customElements.define('calc-ship-type', ShipTypeElement);
