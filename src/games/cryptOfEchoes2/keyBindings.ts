import type { InputState } from '../../engine/input';

/**
 * ============================================================================
 * CRYPT OF ECHOES II — UNIFIED KEY BINDING AUDIT TABLE
 * Single source of truth for every keyboard binding across all game contexts.
 * Rules:
 * - event.code only (Shift allowed as modifier)
 * - Arrow keys + Enter + Esc (+ Tab where present) for navigation & movement
 * - Zero WASD movement/menu bindings; zero F-keys; zero punctuation hotkeys
 * - Hungarian Apple keyboard safe (no AltGr / layout-dependent characters)
 * - Load-time conflict check verifies at most 1 action per (context, code, shift)
 * ============================================================================
 */

export type InputContext =
  | 'EXPLORE'
  | 'BATTLE'
  | 'BATTLE_TARGET'
  | 'INVENTORY'
  | 'CHARACTER'
  | 'JOURNAL'
  | 'SHOP'
  | 'GUILD'
  | 'INN'
  | 'MAP_SELECTOR'
  | 'SKILL_MENU'
  | 'PAUSE'
  | 'DIALOGUE'
  | 'LOAD_SAVE'
  | 'TITLE'
  | 'FULL_MAP'
  | 'HELP'
  | 'CHAR_CREATE';

export interface KeyBindingEntry {
  code: string;
  shift?: boolean;
  context: InputContext;
  action: string;
  label: string;
}

const EXPLORE_AND_BATTLE_SHARED: readonly Omit<KeyBindingEntry, 'context'>[] = [
  { code: 'ArrowUp', action: 'moveForward', label: 'UP: Move forward' },
  { code: 'ArrowDown', action: 'moveBack', label: 'DOWN: Step back' },
  { code: 'ArrowLeft', action: 'turnLeft', label: 'LEFT: Turn left' },
  { code: 'ArrowRight', action: 'turnRight', label: 'RIGHT: Turn right' },
  { code: 'KeyQ', action: 'strafeLeft', label: 'Q: Strafe left' },
  { code: 'KeyE', action: 'strafeRight', label: 'E: Strafe right' },
  { code: 'Space', action: 'attack', label: 'SPACE: Attack ahead' },
  { code: 'Enter', action: 'interact', label: 'ENTER: Interact / Stairs / Attack' },
  { code: 'NumpadEnter', action: 'interact', label: 'NUM ENTER: Interact / Stairs / Attack' },
  { code: 'KeyF', action: 'flee', label: 'F: Flee nearby foes' },
  { code: 'KeyS', action: 'openSkills', label: 'S: Skills & Spells' },
  { code: 'KeyC', action: 'openChar', label: 'C: Character & Stats' },
  { code: 'KeyI', action: 'openInv', label: 'I: Inventory & Gear' },
  { code: 'KeyJ', action: 'openJournal', label: 'J: Quest Journal' },
  { code: 'KeyM', action: 'openMapSelect', label: 'M: World Map Gate' },
  { code: 'KeyT', action: 'townPortal', label: 'T: Town Recall Portal' },
  { code: 'KeyV', action: 'toggleLayout', label: 'V: Toggle Map/View Layout' },
  { code: 'KeyH', action: 'openHelp', label: 'H: Help Manual (Hold: Debug)' },
  { code: 'Tab', action: 'openFullMap', label: 'TAB: Full Explored Map' },
  { code: 'Escape', action: 'openPause', label: 'ESC: Pause / Save Menu' },
  { code: 'Digit1', action: 'quickSlot1', label: '1: Quick Slot 1 (Weapon)' },
  { code: 'Digit2', action: 'quickSlot2', label: '2: Quick Slot 2 (Weapon)' },
  { code: 'Digit3', action: 'quickSlot3', label: '3: Quick Slot 3 (Weapon)' },
  { code: 'Digit4', action: 'quickSlot4', label: '4: Quick Slot 4 (Potion)' },
  { code: 'Digit5', action: 'quickSlot5', label: '5: Quick Slot 5 (Potion)' },
  { code: 'Digit6', action: 'quickSlot6', label: '6: Quick Slot 6 (Skill/Spell)' },
  { code: 'Digit7', action: 'quickSlot7', label: '7: Quick Slot 7 (Skill/Spell)' },
  { code: 'Digit8', action: 'quickSlot8', label: '8: Quick Slot 8 (Skill/Spell)' },
  { code: 'Digit9', action: 'quickSlot9', label: '9: Quick Slot 9 (Skill/Spell)' },
];

export const KEY_BINDINGS: readonly KeyBindingEntry[] = [
  // EXPLORE (Town plaza, Emberfall Region, Dungeon roaming)
  ...EXPLORE_AND_BATTLE_SHARED.map((e) => ({ ...e, context: 'EXPLORE' as const })),

  // BATTLE (Active fight in Dungeon or Overworld)
  ...EXPLORE_AND_BATTLE_SHARED.map((e) => ({ ...e, context: 'BATTLE' as const })),

  // BATTLE_TARGET (Picking target for ranged/melee Quick Slot skill/spell)
  { code: 'ArrowLeft', context: 'BATTLE_TARGET', action: 'targetPrev', label: 'LEFT: Previous target' },
  { code: 'ArrowRight', context: 'BATTLE_TARGET', action: 'targetNext', label: 'RIGHT: Next target' },
  { code: 'Enter', context: 'BATTLE_TARGET', action: 'confirmTarget', label: 'ENTER: Confirm target' },
  { code: 'NumpadEnter', context: 'BATTLE_TARGET', action: 'confirmTarget', label: 'NUM ENTER: Confirm target' },
  { code: 'Escape', context: 'BATTLE_TARGET', action: 'cancelTarget', label: 'ESC: Cancel targeting' },

  // SKILL_MENU ([S] DOS EDIT-style Skills & Spells window)
  { code: 'ArrowUp', context: 'SKILL_MENU', action: 'selectPrev', label: 'UP: Previous skill/spell' },
  { code: 'ArrowDown', context: 'SKILL_MENU', action: 'selectNext', label: 'DOWN: Next skill/spell' },
  { code: 'Enter', context: 'SKILL_MENU', action: 'useSkill', label: 'ENTER: Use / Cast selected' },
  { code: 'NumpadEnter', context: 'SKILL_MENU', action: 'useSkill', label: 'NUM ENTER: Use / Cast selected' },
  { code: 'Digit1', shift: true, context: 'SKILL_MENU', action: 'assignSlot1', label: 'SHIFT+1: Slot 1 (Weapons only)' },
  { code: 'Digit2', shift: true, context: 'SKILL_MENU', action: 'assignSlot2', label: 'SHIFT+2: Slot 2 (Weapons only)' },
  { code: 'Digit3', shift: true, context: 'SKILL_MENU', action: 'assignSlot3', label: 'SHIFT+3: Slot 3 (Weapons only)' },
  { code: 'Digit4', shift: true, context: 'SKILL_MENU', action: 'assignSlot4', label: 'SHIFT+4: Slot 4 (Potions only)' },
  { code: 'Digit5', shift: true, context: 'SKILL_MENU', action: 'assignSlot5', label: 'SHIFT+5: Slot 5 (Potions only)' },
  { code: 'Digit6', shift: true, context: 'SKILL_MENU', action: 'assignSlot6', label: 'SHIFT+6: Assign to Slot 6' },
  { code: 'Digit7', shift: true, context: 'SKILL_MENU', action: 'assignSlot7', label: 'SHIFT+7: Assign to Slot 7' },
  { code: 'Digit8', shift: true, context: 'SKILL_MENU', action: 'assignSlot8', label: 'SHIFT+8: Assign to Slot 8' },
  { code: 'Digit9', shift: true, context: 'SKILL_MENU', action: 'assignSlot9', label: 'SHIFT+9: Assign to Slot 9' },
  { code: 'Delete', context: 'SKILL_MENU', action: 'clearQuickSlot', label: 'DEL: Clear assigned slot' },
  { code: 'Backspace', context: 'SKILL_MENU', action: 'clearQuickSlot', label: 'BKSP: Clear assigned slot' },
  { code: 'KeyS', context: 'SKILL_MENU', action: 'closeSkills', label: 'S: Close Skills & Spells' },
  { code: 'Escape', context: 'SKILL_MENU', action: 'closeSkills', label: 'ESC: Close Skills & Spells' },

  // INVENTORY ([I])
  { code: 'ArrowUp', context: 'INVENTORY', action: 'selectPrev', label: 'UP: Previous item' },
  { code: 'ArrowDown', context: 'INVENTORY', action: 'selectNext', label: 'DOWN: Next item' },
  { code: 'Tab', context: 'INVENTORY', action: 'toggleFocus', label: 'TAB: Switch Pack / Equipped' },
  { code: 'Enter', context: 'INVENTORY', action: 'useOrEquip', label: 'ENTER: Use / Equip / Unequip' },
  { code: 'NumpadEnter', context: 'INVENTORY', action: 'useOrEquip', label: 'NUM ENTER: Use / Equip / Unequip' },
  { code: 'KeyX', context: 'INVENTORY', action: 'dropItem', label: 'X: Drop item (moved from D)' },
  { code: 'KeyL', context: 'INVENTORY', action: 'sellItem', label: 'L: Sell item in town (moved from S)' },
  { code: 'Digit1', shift: true, context: 'INVENTORY', action: 'assignSlot1', label: 'SHIFT+1: Assign weapon to Slot 1' },
  { code: 'Digit2', shift: true, context: 'INVENTORY', action: 'assignSlot2', label: 'SHIFT+2: Assign weapon to Slot 2' },
  { code: 'Digit3', shift: true, context: 'INVENTORY', action: 'assignSlot3', label: 'SHIFT+3: Assign weapon to Slot 3' },
  { code: 'Digit4', shift: true, context: 'INVENTORY', action: 'assignSlot4', label: 'SHIFT+4: Assign potion to Slot 4' },
  { code: 'Digit5', shift: true, context: 'INVENTORY', action: 'assignSlot5', label: 'SHIFT+5: Assign potion to Slot 5' },
  { code: 'Digit6', shift: true, context: 'INVENTORY', action: 'assignSlot6', label: 'SHIFT+6: Slot 6 (Skills only)' },
  { code: 'Digit7', shift: true, context: 'INVENTORY', action: 'assignSlot7', label: 'SHIFT+7: Slot 7 (Skills only)' },
  { code: 'Digit8', shift: true, context: 'INVENTORY', action: 'assignSlot8', label: 'SHIFT+8: Slot 8 (Skills only)' },
  { code: 'Digit9', shift: true, context: 'INVENTORY', action: 'assignSlot9', label: 'SHIFT+9: Slot 9 (Skills only)' },
  { code: 'Delete', context: 'INVENTORY', action: 'clearQuickSlot', label: 'DEL: Clear quick slot' },
  { code: 'Backspace', context: 'INVENTORY', action: 'clearQuickSlot', label: 'BKSP: Clear quick slot' },
  { code: 'KeyI', context: 'INVENTORY', action: 'closeInv', label: 'I: Close Inventory' },
  { code: 'Escape', context: 'INVENTORY', action: 'closeInv', label: 'ESC: Close Inventory' },

  // CHARACTER ([C])
  { code: 'ArrowUp', context: 'CHARACTER', action: 'selectPrev', label: 'UP: Previous stat' },
  { code: 'ArrowDown', context: 'CHARACTER', action: 'selectNext', label: 'DOWN: Next stat' },
  { code: 'ArrowLeft', context: 'CHARACTER', action: 'decreaseStat', label: 'LEFT: Remove pending point' },
  { code: 'ArrowRight', context: 'CHARACTER', action: 'increaseStat', label: 'RIGHT: Spend stat point' },
  { code: 'Enter', context: 'CHARACTER', action: 'confirmStats', label: 'ENTER: Apply / Close' },
  { code: 'NumpadEnter', context: 'CHARACTER', action: 'confirmStats', label: 'NUM ENTER: Apply / Close' },
  { code: 'KeyC', context: 'CHARACTER', action: 'closeChar', label: 'C: Cancel & Close' },
  { code: 'Escape', context: 'CHARACTER', action: 'closeChar', label: 'ESC: Cancel & Close' },

  // JOURNAL ([J])
  { code: 'ArrowUp', context: 'JOURNAL', action: 'selectPrev', label: 'UP: Previous quest' },
  { code: 'ArrowDown', context: 'JOURNAL', action: 'selectNext', label: 'DOWN: Next quest' },
  { code: 'Enter', context: 'JOURNAL', action: 'closeJournal', label: 'ENTER: Close Journal' },
  { code: 'NumpadEnter', context: 'JOURNAL', action: 'closeJournal', label: 'NUM ENTER: Close Journal' },
  { code: 'KeyJ', context: 'JOURNAL', action: 'closeJournal', label: 'J: Close Journal' },
  { code: 'Escape', context: 'JOURNAL', action: 'closeJournal', label: 'ESC: Close Journal' },

  // SHOP (Blacksmith & Alchemist)
  { code: 'ArrowUp', context: 'SHOP', action: 'selectPrev', label: 'UP: Previous item' },
  { code: 'ArrowDown', context: 'SHOP', action: 'selectNext', label: 'DOWN: Next item' },
  { code: 'ArrowLeft', context: 'SHOP', action: 'toggleMode', label: 'LEFT: Toggle Buy / Sell' },
  { code: 'ArrowRight', context: 'SHOP', action: 'toggleMode', label: 'RIGHT: Toggle Buy / Sell' },
  { code: 'Tab', context: 'SHOP', action: 'toggleMode', label: 'TAB: Toggle Buy / Sell' },
  { code: 'Enter', context: 'SHOP', action: 'trade', label: 'ENTER: Buy / Sell selected' },
  { code: 'NumpadEnter', context: 'SHOP', action: 'trade', label: 'NUM ENTER: Buy / Sell selected' },
  { code: 'KeyL', context: 'SHOP', action: 'sellModeOrSell', label: 'L: Sell mode / Sell item (moved from S)' },
  { code: 'Escape', context: 'SHOP', action: 'closeShop', label: 'ESC: Leave shop' },

  // GUILD (Adventurers Guild)
  { code: 'ArrowUp', context: 'GUILD', action: 'selectPrev', label: 'UP: Previous quest' },
  { code: 'ArrowDown', context: 'GUILD', action: 'selectNext', label: 'DOWN: Next quest' },
  { code: 'ArrowLeft', context: 'GUILD', action: 'prevCategory', label: 'LEFT: Previous category' },
  { code: 'ArrowRight', context: 'GUILD', action: 'nextCategory', label: 'RIGHT: Next category' },
  { code: 'Tab', context: 'GUILD', action: 'nextCategory', label: 'TAB: Next category' },
  { code: 'Enter', context: 'GUILD', action: 'acceptOrClaim', label: 'ENTER: Accept / Claim quest' },
  { code: 'NumpadEnter', context: 'GUILD', action: 'acceptOrClaim', label: 'NUM ENTER: Accept / Claim quest' },
  { code: 'Escape', context: 'GUILD', action: 'closeGuild', label: 'ESC: Leave Guild' },

  // INN (The Hearth Inn)
  { code: 'ArrowUp', context: 'INN', action: 'selectPrev', label: 'UP: Previous option' },
  { code: 'ArrowDown', context: 'INN', action: 'selectNext', label: 'DOWN: Next option' },
  { code: 'Enter', context: 'INN', action: 'confirm', label: 'ENTER: Select option' },
  { code: 'NumpadEnter', context: 'INN', action: 'confirm', label: 'NUM ENTER: Select option' },
  { code: 'Escape', context: 'INN', action: 'closeInn', label: 'ESC: Leave Inn' },

  // MAP_SELECTOR ([M] World Map Gate)
  { code: 'ArrowUp', context: 'MAP_SELECTOR', action: 'selectPrev', label: 'UP: Previous realm' },
  { code: 'ArrowDown', context: 'MAP_SELECTOR', action: 'selectNext', label: 'DOWN: Next realm' },
  { code: 'KeyR', context: 'MAP_SELECTOR', action: 'resetRealm', label: 'R: Reset realm floors' },
  { code: 'Enter', context: 'MAP_SELECTOR', action: 'travel', label: 'ENTER: Travel to selected' },
  { code: 'NumpadEnter', context: 'MAP_SELECTOR', action: 'travel', label: 'NUM ENTER: Travel to selected' },
  { code: 'KeyM', context: 'MAP_SELECTOR', action: 'closeMapSelect', label: 'M: Close Map Gate' },
  { code: 'Escape', context: 'MAP_SELECTOR', action: 'closeMapSelect', label: 'ESC: Close Map Gate' },

  // PAUSE ([ESC] Pause & Save Management Menu)
  { code: 'ArrowUp', context: 'PAUSE', action: 'selectPrev', label: 'UP: Previous option' },
  { code: 'ArrowDown', context: 'PAUSE', action: 'selectNext', label: 'DOWN: Next option' },
  { code: 'Enter', context: 'PAUSE', action: 'confirm', label: 'ENTER: Select option' },
  { code: 'NumpadEnter', context: 'PAUSE', action: 'confirm', label: 'NUM ENTER: Select option' },
  { code: 'Escape', context: 'PAUSE', action: 'resume', label: 'ESC: Resume game' },

  // LOAD_SAVE (Export / Import sub-screens inside Pause Menu)
  { code: 'Enter', context: 'LOAD_SAVE', action: 'confirm', label: 'ENTER: Download / Import save' },
  { code: 'NumpadEnter', context: 'LOAD_SAVE', action: 'confirm', label: 'NUM ENTER: Download / Import save' },
  { code: 'KeyC', context: 'LOAD_SAVE', action: 'copyExport', label: 'C: Copy JSON (Export)' },
  { code: 'KeyF', context: 'LOAD_SAVE', action: 'pickFile', label: 'F: Pick .json file (Import)' },
  { code: 'KeyV', context: 'LOAD_SAVE', action: 'pasteClipboard', label: 'V: Paste clipboard (Import)' },
  { code: 'Backspace', context: 'LOAD_SAVE', action: 'backOrDelete', label: 'BKSP: Delete char / Back' },
  { code: 'Escape', context: 'LOAD_SAVE', action: 'cancel', label: 'ESC: Back to Pause menu' },

  // DIALOGUE (Confirm prompts: dungeon entrance, map leave/reset, death/intro)
  { code: 'KeyY', context: 'DIALOGUE', action: 'confirm', label: 'Y: Yes / Confirm' },
  { code: 'Enter', context: 'DIALOGUE', action: 'confirm', label: 'ENTER: Confirm' },
  { code: 'NumpadEnter', context: 'DIALOGUE', action: 'confirm', label: 'NUM ENTER: Confirm' },
  { code: 'KeyN', context: 'DIALOGUE', action: 'cancel', label: 'N: No / Cancel' },
  { code: 'Escape', context: 'DIALOGUE', action: 'cancel', label: 'ESC: Cancel / Close' },

  // TITLE
  { code: 'ArrowUp', context: 'TITLE', action: 'selectPrev', label: 'UP: Previous option' },
  { code: 'ArrowDown', context: 'TITLE', action: 'selectNext', label: 'DOWN: Next option' },
  { code: 'Enter', context: 'TITLE', action: 'confirm', label: 'ENTER: Confirm' },
  { code: 'NumpadEnter', context: 'TITLE', action: 'confirm', label: 'NUM ENTER: Confirm' },
  { code: 'KeyV', context: 'TITLE', action: 'toggleLayout', label: 'V: Toggle HUD Layout' },
  { code: 'KeyH', context: 'TITLE', action: 'openHelp', label: 'H: Help Manual' },

  // FULL_MAP ([TAB])
  { code: 'ArrowLeft', context: 'FULL_MAP', action: 'prevQuest', label: 'LEFT: Previous quest marker' },
  { code: 'ArrowRight', context: 'FULL_MAP', action: 'nextQuest', label: 'RIGHT: Next quest marker' },
  { code: 'Tab', context: 'FULL_MAP', action: 'closeFullMap', label: 'TAB: Return' },
  { code: 'Enter', context: 'FULL_MAP', action: 'closeFullMap', label: 'ENTER: Return' },
  { code: 'NumpadEnter', context: 'FULL_MAP', action: 'closeFullMap', label: 'NUM ENTER: Return' },
  { code: 'Escape', context: 'FULL_MAP', action: 'closeFullMap', label: 'ESC: Return' },

  // HELP ([H])
  { code: 'KeyH', context: 'HELP', action: 'closeHelp', label: 'H: Close Help' },
  { code: 'Enter', context: 'HELP', action: 'closeHelp', label: 'ENTER: Close Help' },
  { code: 'NumpadEnter', context: 'HELP', action: 'closeHelp', label: 'NUM ENTER: Close Help' },
  { code: 'Escape', context: 'HELP', action: 'closeHelp', label: 'ESC: Close Help' },

  // CHAR_CREATE
  { code: 'Tab', context: 'CHAR_CREATE', action: 'nextField', label: 'TAB: Next field' },
  { code: 'ArrowDown', context: 'CHAR_CREATE', action: 'nextField', label: 'DOWN: Next field' },
  { code: 'ArrowUp', context: 'CHAR_CREATE', action: 'prevField', label: 'UP: Previous field' },
  { code: 'ArrowLeft', context: 'CHAR_CREATE', action: 'prevChoice', label: 'LEFT: Previous style' },
  { code: 'ArrowRight', context: 'CHAR_CREATE', action: 'nextChoice', label: 'RIGHT: Next style' },
  { code: 'Enter', context: 'CHAR_CREATE', action: 'confirmField', label: 'ENTER: Next / Begin' },
  { code: 'NumpadEnter', context: 'CHAR_CREATE', action: 'confirmField', label: 'NUM ENTER: Next / Begin' },
  { code: 'Backspace', context: 'CHAR_CREATE', action: 'backspace', label: 'BKSP: Delete name char' },
  { code: 'Escape', context: 'CHAR_CREATE', action: 'cancel', label: 'ESC: Back' },
];

export function validateKeyBindings(bindings: readonly KeyBindingEntry[]): string[] {
  const seen = new Map<string, KeyBindingEntry>();
  const conflicts: string[] = [];

  for (const entry of bindings) {
    const shiftFlag = entry.shift ? 'SHIFT+' : '';
    const key = `${entry.context}::${shiftFlag}${entry.code}`;
    const prev = seen.get(key);
    if (prev && prev.action !== entry.action) {
      const msg = `[KEY CONFLICT] ${entry.context}: ${shiftFlag}${entry.code} is bound to both "${prev.action}" and "${entry.action}"`;
      conflicts.push(msg);
      console.error(msg);
    } else if (!prev) {
      seen.set(key, entry);
    }
  }

  return conflicts;
}

export const KEY_BINDING_CONFLICTS: readonly string[] = validateKeyBindings(KEY_BINDINGS);

export function hasNonShiftModifierHeld(input: InputState): boolean {
  return (
    input.isCodeHeld('ControlLeft') ||
    input.isCodeHeld('ControlRight') ||
    input.isCodeHeld('AltLeft') ||
    input.isCodeHeld('AltRight') ||
    input.isCodeHeld('MetaLeft') ||
    input.isCodeHeld('MetaRight')
  );
}

export function isShiftHeldForCode(input: InputState, code: string): boolean {
  return Boolean(
    input.wasCodeShifted?.(code) ||
      input.isCodeHeld('ShiftLeft') ||
      input.isCodeHeld('ShiftRight')
  );
}

export function isActionJustPressed(
  input: InputState,
  context: InputContext,
  action: string
): boolean {
  if (hasNonShiftModifierHeld(input)) return false;
  for (const entry of KEY_BINDINGS) {
    if (entry.context !== context || entry.action !== action) continue;
    if (!input.wasCodeJustPressed(entry.code)) continue;
    const shifted = isShiftHeldForCode(input, entry.code);
    if (Boolean(entry.shift) === shifted) {
      return true;
    }
  }
  return false;
}

export function isActionHeld(
  input: InputState,
  context: InputContext,
  action: string
): boolean {
  if (hasNonShiftModifierHeld(input)) return false;
  for (const entry of KEY_BINDINGS) {
    if (entry.context !== context || entry.action !== action) continue;
    if (!input.isCodeHeld(entry.code)) continue;
    const shifted = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
    if (Boolean(entry.shift) === shifted) {
      return true;
    }
  }
  return false;
}

export function getQuickSlotKeyEvent(
  input: InputState
): { slotIndex: number; shift: boolean } | null {
  if (hasNonShiftModifierHeld(input)) return null;
  for (let i = 0; i < 9; i++) {
    const code = `Digit${i + 1}`;
    if (input.wasCodeJustPressed(code)) {
      return {
        slotIndex: i,
        shift: isShiftHeldForCode(input, code),
      };
    }
  }
  return null;
}
