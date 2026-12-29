import html from './ship-blueprint.html' with { type: 'text' };
import './ship-blueprint.css';
import '../selector';

import interceptorBlueprintImage from '../../../assets/ship-blueprints/blueprint_interceptor.webp';
import cruiserBlueprintImage from '../../../assets/ship-blueprints/blueprint_cruiser.webp';
import dreadnoughtBlueprintImage from '../../../assets/ship-blueprints/blueprint_dreadnought.webp';
import starbaseBlueprintImage from '../../../assets/ship-blueprints/blueprint_starbase.webp';
import orbitalBlueprintImage from '../../../assets/ship-blueprints/blueprint_orbital.webp';

import { ShipType } from '@calc/ship';
import type { FactionId } from '@game/factions';
import {
  addOrSwapShipPreset,
  replaceBlueprintPart,
  setBlueprintMuonSource,
  shipBlueprintsEqual,
  updateShipType,
  type ShipTypeConfig,
} from '@ui/state';
import {
  BLUEPRINT_LAYOUTS,
  calculateBlueprint,
  createStartingBlueprint,
  isBlueprintSlotBlocked,
  isBlueprintShipType,
  PART_BY_ID,
  partGroups,
  type BlueprintShipType,
  type ShipPart,
} from '@game/ship-parts';
import {
  matchShipPreset,
  presetKeysForType,
  SHIP_NAMES,
  SHIP_QUANTITY_LIMITS,
} from '@game/ship-presets';
import type { SelectorElement } from '../selector';
import { preloadImages } from '@ui/preload-images';

const BLUEPRINT_IMAGES: Record<BlueprintShipType, string> = {
  [ShipType.Interceptor]: interceptorBlueprintImage,
  [ShipType.Cruiser]: cruiserBlueprintImage,
  [ShipType.Dreadnought]: dreadnoughtBlueprintImage,
  [ShipType.Starbase]: starbaseBlueprintImage,
  [ShipType.Orbital]: orbitalBlueprintImage,
};
preloadImages(Object.values(BLUEPRINT_IMAGES));
preloadImages(Array.from(PART_BY_ID.values(), (part) => part.image));

// Focusing the search on a touch screen would cover the parts with a keyboard.
const KEYBOARD_QUERY = '(hover: hover) and (pointer: fine)';

function formatSignedStat(value: number, sign: '+' | '−'): string {
  return value === 0 ? '0' : `${sign}${value}`;
}

function partSearchText(entry: ShipPart, groupLabel: string): string {
  return [
    entry.name,
    groupLabel,
    entry.cannons ? 'cannon' : '',
    entry.missiles ? 'missile' : '',
  ]
    .join(' ')
    .toLowerCase();
}

export class ShipBlueprintElement extends HTMLElement {
  shipType!: ShipTypeConfig;
  fleetId!: string;
  factionId?: FactionId;

  private selectedSlot: number | null = null;
  private shipName = '';

  connectedCallback() {
    this.innerHTML = html;
    if (!isBlueprintShipType(this.shipType.type)) return;

    this.shipName =
      SHIP_NAMES[matchShipPreset(this.shipType.type, this.shipType.config)];
    this.querySelector('.ship-name')!.textContent = this.shipName;

    const quantity = this.querySelector('calc-selector') as SelectorElement;
    quantity.label = `${this.shipName} quantity`;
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

    this.querySelector('.remove-part-btn')?.addEventListener('click', () =>
      this.removeSelectedPart()
    );
    this.bindReset();
    this.bindExtraSlot();
    this.bindDialog();
    this.renderEditor();
  }

  private renderFielded() {
    this.classList.toggle('ship--unfielded', this.shipType.quantity === 0);
  }

  private get blueprintType(): BlueprintShipType {
    return this.shipType.type as BlueprintShipType;
  }

  private renderEditor() {
    const editor = this.querySelector('.blueprint-editor') as HTMLElement;
    if (!this.shipType.blueprint) {
      editor.hidden = true;
      return;
    }
    editor.hidden = false;
    this.renderCanvas();
    this.renderExtraSlot();
    this.renderReset();
  }

  private bindReset() {
    const button = this.querySelector('.reset-parts-btn') as HTMLButtonElement;
    button.setAttribute(
      'aria-label',
      `Reset ${this.shipName} to starting parts`
    );
    button.addEventListener('click', () => {
      // Applying a ship's own preset restores its parts and keeps its count.
      const [preset] = presetKeysForType(this.blueprintType);
      addOrSwapShipPreset(this.fleetId, preset);
      this.renderEditor();
      // The button hides itself, so keep keyboard users on this ship.
      this.querySelector<HTMLButtonElement>('.blueprint-slot')?.focus({
        preventScroll: true,
      });
    });
  }

  private renderReset() {
    (this.querySelector('.reset-parts-btn') as HTMLButtonElement).hidden =
      shipBlueprintsEqual(
        this.shipType.blueprint!,
        createStartingBlueprint(this.blueprintType, this.factionId)
      );
  }

  private renderCanvas() {
    const layout = BLUEPRINT_LAYOUTS[this.blueprintType];
    const dreadnoughtAspectRatio =
      BLUEPRINT_LAYOUTS[ShipType.Dreadnought].aspectRatio;
    const canvas = this.querySelector('.blueprint-canvas') as HTMLElement;
    canvas.classList.toggle(
      'blueprint-canvas-dreadnought',
      this.blueprintType === ShipType.Dreadnought
    );
    canvas.style.aspectRatio = String(layout.aspectRatio);
    canvas.style.width = `${(layout.aspectRatio / dreadnoughtAspectRatio) * 100}%`;
    const background = this.querySelector(
      '.blueprint-background'
    ) as HTMLImageElement;
    background.src = BLUEPRINT_IMAGES[this.blueprintType];
    background.alt = `${this.shipName} blueprint layout`;
    background.decoding = 'sync';
    this.renderBlueprintReadouts();

    const slots = this.querySelector('.blueprint-slots') as HTMLElement;
    slots.innerHTML = '';
    this.shipType.blueprint!.slots.forEach((partId, index) => {
      const position = layout.positions[index];
      const blocked = isBlueprintSlotBlocked(
        this.blueprintType,
        index,
        this.factionId
      );
      const entry = partId ? PART_BY_ID.get(partId) : undefined;
      if (blocked) {
        const cover = document.createElement('span');
        cover.className = 'blueprint-slot blueprint-slot-blocked';
        cover.dataset.slot = String(index);
        cover.style.left = `${position.left}%`;
        cover.style.top = `${position.top}%`;
        cover.style.width = `${position.width}%`;
        cover.style.height = `${position.height}%`;
        cover.setAttribute('aria-hidden', 'true');
        slots.appendChild(cover);
        return;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'blueprint-slot';
      button.dataset.slot = String(index);
      button.dataset.row = String(position.row);
      button.style.left = `${position.left}%`;
      button.style.top = `${position.top}%`;
      button.style.width = `${position.width}%`;
      button.style.height = `${position.height}%`;
      button.classList.toggle('selected', index === this.selectedSlot);
      button.setAttribute('aria-pressed', String(index === this.selectedSlot));
      button.setAttribute(
        'aria-label',
        `Slot ${index + 1}: ${entry?.name ?? 'empty'}${entry?.tier === 'homebrew' ? ' (homebrew)' : ''}`
      );

      if (entry) {
        const image = document.createElement('img');
        image.src = entry.image;
        image.alt = '';
        image.width = 128;
        image.height = 128;
        image.decoding = 'sync';
        button.appendChild(image);
      }
      button.addEventListener('click', () => {
        this.selectedSlot = index;
        slots.querySelectorAll('.blueprint-slot').forEach((slot) => {
          const selected = slot === button;
          slot.classList.toggle('selected', selected);
          slot.setAttribute('aria-pressed', String(selected));
        });
        this.openPartDialog();
      });
      slots.appendChild(button);
    });
  }

  private canRemoveSelectedPart(): boolean {
    if (this.selectedSlot === null || !this.shipType.blueprint) return false;
    const partId = this.shipType.blueprint.slots[this.selectedSlot];
    return (
      partId !== null &&
      partId !==
        createStartingBlueprint(this.blueprintType, this.factionId).slots[
          this.selectedSlot
        ]
    );
  }

  private startingPartId(slot: number): string | null {
    return createStartingBlueprint(this.blueprintType, this.factionId).slots[
      slot
    ];
  }

  // Lists the parts that don't use a slot, of which Muon Source is the only one.
  private bindExtraSlot() {
    const select = this.querySelector(
      '.extra-slot select'
    ) as HTMLSelectElement;
    select.setAttribute('aria-label', `${this.shipName} extra upgrade`);
    const option = document.createElement('option');
    option.value = 'mus';
    option.textContent = PART_BY_ID.get('mus')!.name;
    select.appendChild(option);
    select.addEventListener('change', () => {
      setBlueprintMuonSource(
        this.fleetId,
        this.shipType.id,
        select.value === 'mus'
      );
      this.renderEditor();
    });
  }

  private renderExtraSlot() {
    const slot = this.querySelector('.extra-slot') as HTMLElement;
    const installed = this.shipType.blueprint!.muonSource;
    slot.classList.toggle('installed', installed);
    slot.title = installed ? 'Muon Source' : 'Add an extra upgrade';
    slot.querySelector('select')!.value = installed ? 'mus' : '';
    const image = slot.querySelector('img') as HTMLImageElement;
    image.hidden = !installed;
    if (installed) image.src = PART_BY_ID.get('mus')!.image;
  }

  private renderBlueprintReadouts() {
    if (!this.shipType.blueprint) return;
    const readout = calculateBlueprint(
      this.blueprintType,
      this.shipType.blueprint,
      this.factionId
    );
    const stats: Record<string, { label: string; value: string }> = {
      initiative: {
        label: 'Initiative',
        value: String(readout.config.initiative),
      },
      energy: {
        label: 'Energy',
        value: `${readout.energyUse}/${readout.energySource}`,
      },
      movement: {
        label: 'Movement',
        value: readout.movement === 0 ? '—' : String(readout.movement),
      },
      computer: {
        label: 'Computer',
        value: formatSignedStat(readout.config.computers, '+'),
      },
      hull: {
        label: 'Hull',
        value: String(readout.config.hull),
      },
      shield: {
        label: 'Shield',
        value: formatSignedStat(readout.config.shields, '−'),
      },
    };
    const target = this.querySelector('.blueprint-readouts') as HTMLElement;
    target.setAttribute('aria-label', `${this.shipName} blueprint stats`);
    const stationary =
      this.blueprintType === ShipType.Starbase ||
      this.blueprintType === ShipType.Orbital;
    Object.entries(stats).forEach(([key, stat]) => {
      const element = target.querySelector(
        `[data-blueprint-stat="${key}"]`
      ) as HTMLElement;
      element.hidden = stationary && key === 'movement';
      if (element.hidden) {
        element.textContent = '';
        element.removeAttribute('aria-label');
        return;
      }
      element.textContent = stat.value;
      element.setAttribute('aria-label', `${stat.label}: ${stat.value}`);
    });
    target
      .querySelector('[data-blueprint-stat="energy"]')
      ?.classList.toggle('invalid', readout.energyBalance < 0);
  }

  private bindDialog() {
    const dialog = this.querySelector('.part-dialog') as HTMLDialogElement;
    this.querySelector('.dialog-close')?.addEventListener('click', () =>
      this.closeDialog()
    );
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) this.closeDialog();
    });
    dialog.addEventListener('close', () => {
      const selectedSlot = this.clearSelectedSlot();
      this.focusSlot(selectedSlot);
    });
    const search = this.querySelector('.part-search') as HTMLInputElement;
    search.addEventListener('input', () => this.filterParts(search.value));
  }

  private removeSelectedPart() {
    if (!this.canRemoveSelectedPart() || this.selectedSlot === null) return;
    const editedSlot = this.selectedSlot;
    if (
      replaceBlueprintPart(
        this.fleetId,
        this.shipType.id,
        this.selectedSlot,
        this.startingPartId(this.selectedSlot)
      )
    ) {
      this.closeDialog();
      this.renderEditor();
      this.focusSlot(editedSlot);
    }
  }

  private installSelectedPart(partId: string) {
    if (this.selectedSlot === null) return;
    const editedSlot = this.selectedSlot;
    if (
      replaceBlueprintPart(
        this.fleetId,
        this.shipType.id,
        this.selectedSlot,
        partId
      )
    ) {
      this.closeDialog();
      this.renderEditor();
      this.focusSlot(editedSlot);
    }
  }

  private focusSlot(slot: number | null) {
    if (slot === null) return;
    this.querySelector<HTMLButtonElement>(
      `.blueprint-slot[data-slot="${slot}"]`
    )?.focus();
  }

  private openPartDialog() {
    if (this.selectedSlot === null || !this.shipType.blueprint) return;
    const partId = this.shipType.blueprint.slots[this.selectedSlot];
    const partName = partId ? PART_BY_ID.get(partId)?.name : undefined;
    const title = this.querySelector('.part-dialog-title') as HTMLElement;
    title.textContent = partName ? `Replace ${partName}` : 'Fill empty slot';
    const remove = this.querySelector('.remove-part-btn') as HTMLButtonElement;
    remove.hidden = !this.canRemoveSelectedPart();
    remove.setAttribute('aria-label', `Remove ${partName}`);
    const search = this.querySelector('.part-search') as HTMLInputElement;
    search.value = '';
    this.renderPartGroups();
    const dialog = this.querySelector('.part-dialog') as HTMLDialogElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    if (window.matchMedia(KEYBOARD_QUERY).matches) search.focus();
  }

  private closeDialog() {
    const selectedSlot = this.clearSelectedSlot();
    const dialog = this.querySelector('.part-dialog') as HTMLDialogElement;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    this.focusSlot(selectedSlot);
  }

  private clearSelectedSlot(): number | null {
    const selectedSlot = this.selectedSlot;
    this.selectedSlot = null;
    this.querySelectorAll('.blueprint-slot').forEach((slot) => {
      slot.classList.remove('selected');
      slot.setAttribute('aria-pressed', 'false');
    });
    return selectedSlot;
  }

  private renderPartGroups() {
    const target = this.querySelector('.part-groups') as HTMLElement;
    target.replaceChildren(
      ...partGroups(this.blueprintType).map(({ label, parts }) => {
        const section = document.createElement('section');
        section.className = 'part-group';
        const heading = document.createElement('h4');
        heading.className = 'ui-eyebrow';
        heading.textContent = label;
        const grid = document.createElement('div');
        grid.className = 'part-grid';
        grid.append(...parts.map((entry) => this.partButton(entry, label)));
        section.append(heading, grid);
        return section;
      })
    );
    this.querySelector('.part-dialog-body')!.scrollTop = 0;
    this.filterParts('');
  }

  private partButton(entry: ShipPart, groupLabel: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'part-option';
    button.dataset.partId = entry.id;
    button.dataset.search = partSearchText(entry, groupLabel);
    const currentPartId =
      this.selectedSlot === null
        ? undefined
        : this.shipType.blueprint?.slots[this.selectedSlot];
    const alreadyInstalled = currentPartId === entry.id;
    button.disabled = alreadyInstalled;
    if (alreadyInstalled) button.title = 'Already installed in this slot';

    // The artwork has the part's name printed on it.
    const image = document.createElement('img');
    image.src = entry.image;
    image.alt = entry.name;
    image.width = 128;
    image.height = 128;
    image.decoding = 'sync';
    button.append(image);
    button.addEventListener('click', () => this.installSelectedPart(entry.id));
    return button;
  }

  private filterParts(rawQuery: string) {
    const query = rawQuery.trim().toLowerCase();
    let anyVisible = false;
    this.querySelectorAll<HTMLElement>('.part-group').forEach((section) => {
      let groupVisible = false;
      section
        .querySelectorAll<HTMLElement>('.part-option')
        .forEach((option) => {
          option.hidden = !option.dataset.search!.includes(query);
          if (!option.hidden) groupVisible = true;
        });
      section.hidden = !groupVisible;
      if (groupVisible) anyVisible = true;
    });
    const empty = this.querySelector('.part-search-empty') as HTMLElement;
    empty.hidden = anyVisible;
  }
}

if (!customElements.get('calc-ship-blueprint')) {
  customElements.define('calc-ship-blueprint', ShipBlueprintElement);
}
