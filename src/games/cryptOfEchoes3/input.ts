/**
 * ============================================================================
 * CRYPT OF ECHOES III — KEYBOARD & TEXT ENTRY LAYER
 * Physical event.code bindings for all gameplay (Apple A1048 & Hungarian QWERTZ
 * safe), plus safe event.key text entry with Hungarian accents, cursor control,
 * dead-key/IME filtering, and Meta/blur stuck-key protection.
 * ============================================================================
 */

import type { InputState } from '../../engine/input';
import { KEY_BINDINGS } from './config';
import { isAllowedNameChar } from './prng';

export function anyCodeJustPressed(input: InputState, codes: readonly string[]): boolean {
  for (const c of codes) {
    if (input.wasCodeJustPressed(c)) return true;
  }
  return false;
}

export function anyCodeHeld(input: InputState, codes: readonly string[]): boolean {
  for (const c of codes) {
    if (input.isCodeHeld(c)) return true;
  }
  return false;
}

export function getMoveVectorHeld(input: InputState): { dx: number; dy: number } {
  let dx = 0;
  let dy = 0;
  if (anyCodeHeld(input, KEY_BINDINGS.moveUp)) dy -= 1;
  if (anyCodeHeld(input, KEY_BINDINGS.moveDown)) dy += 1;
  if (anyCodeHeld(input, KEY_BINDINGS.moveLeft)) dx -= 1;
  if (anyCodeHeld(input, KEY_BINDINGS.moveRight)) dx += 1;
  return { dx, dy };
}

export function getMenuNavJustPressed(input: InputState): { dx: number; dy: number } {
  let dx = 0;
  let dy = 0;
  if (anyCodeJustPressed(input, ['ArrowUp', 'KeyW'])) dy -= 1;
  if (anyCodeJustPressed(input, ['ArrowDown', 'KeyS'])) dy += 1;
  if (anyCodeJustPressed(input, ['ArrowLeft', 'KeyA'])) dx -= 1;
  if (anyCodeJustPressed(input, ['ArrowRight', 'KeyD'])) dx += 1;
  return { dx, dy };
}

export function getArrowAttackJustPressed(input: InputState): { dx: number; dy: number } | null {
  if (anyCodeJustPressed(input, KEY_BINDINGS.attackUp)) return { dx: 0, dy: -1 };
  if (anyCodeJustPressed(input, KEY_BINDINGS.attackDown)) return { dx: 0, dy: 1 };
  if (anyCodeJustPressed(input, KEY_BINDINGS.attackLeft)) return { dx: -1, dy: 0 };
  if (anyCodeJustPressed(input, KEY_BINDINGS.attackRight)) return { dx: 1, dy: 0 };
  return null;
}

export function getDigitJustPressed(input: InputState): number | null {
  for (let i = 0; i < KEY_BINDINGS.digits.length; i++) {
    if (anyCodeJustPressed(input, KEY_BINDINGS.digits[i]!)) {
      return i + 1;
    }
  }
  return null;
}

export interface TextEditField {
  value: string;
  cursor: number;
  maxLen: number;
  digitsOnly?: boolean;
}

export function processTextEditInput(field: TextEditField, input: InputState): boolean {
  let changed = false;

  if (anyCodeJustPressed(input, KEY_BINDINGS.home)) {
    field.cursor = 0;
  }
  if (anyCodeJustPressed(input, KEY_BINDINGS.end)) {
    field.cursor = field.value.length;
  }
  if (anyCodeJustPressed(input, ['ArrowLeft'])) {
    field.cursor = Math.max(0, field.cursor - 1);
  }
  if (anyCodeJustPressed(input, ['ArrowRight'])) {
    field.cursor = Math.min(field.value.length, field.cursor + 1);
  }
  if (anyCodeJustPressed(input, KEY_BINDINGS.backspace)) {
    if (field.cursor > 0 && field.value.length > 0) {
      field.value =
        field.value.slice(0, field.cursor - 1) + field.value.slice(field.cursor);
      field.cursor -= 1;
      changed = true;
    }
  }
  if (anyCodeJustPressed(input, KEY_BINDINGS.forwardDelete)) {
    if (field.cursor < field.value.length) {
      field.value =
        field.value.slice(0, field.cursor) + field.value.slice(field.cursor + 1);
      changed = true;
    }
  }

  const typed = input.typedKeys ?? [];
  for (const ch of typed) {
    if (field.value.length >= field.maxLen) break;
    if (field.digitsOnly) {
      if (ch < '0' || ch > '9') continue;
    } else if (!isAllowedNameChar(ch)) {
      continue;
    }
    field.value =
      field.value.slice(0, field.cursor) + ch + field.value.slice(field.cursor);
    field.cursor += 1;
    changed = true;
  }

  return changed;
}
