/**
 * LAYER 2: GLOBAL INPUT HANDLER
 * Normalizes arrow keys, WASD/QE, Enter, Esc, and number keys into
 * frame-scoped edge-triggered actions with focus-loss cleanup, while also
 * exposing raw keyboard codes for games like NES Player.
 */

export type InputAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'strafeLeft'
  | 'strafeRight'
  | 'confirm'
  | 'cancel'
  | 'num1'
  | 'num2'
  | 'num3'
  | 'num4'
  | 'num5'
  | 'num6'
  | 'num7'
  | 'num8'
  | 'num9'
  | 'toggleColor'
  | 'toggleMute'
  | 'toggleOsd';

export interface InputState {
  justPressed: Set<InputAction>;
  held: Set<InputAction>;
  heldCodes: Set<string>;
  justPressedCodes: Set<string>;
  anyKeyJustPressed: boolean;
  typedKeys?: string[];
  has(action: InputAction): boolean;
  isHeld(action: InputAction): boolean;
  isCodeHeld(code: string): boolean;
  wasCodeJustPressed(code: string): boolean;
  wasCodeShifted?(code: string): boolean;
}

const KEY_TO_ACTION: Record<string, InputAction> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  KeyQ: 'strafeLeft',
  KeyE: 'strafeRight',
  Enter: 'confirm',
  NumpadEnter: 'confirm',
  Space: 'confirm',
  Escape: 'cancel',
  Digit1: 'num1',
  Numpad1: 'num1',
  Digit2: 'num2',
  Numpad2: 'num2',
  Digit3: 'num3',
  Numpad3: 'num3',
  Digit4: 'num4',
  Numpad4: 'num4',
  Digit5: 'num5',
  Numpad5: 'num5',
  Digit6: 'num6',
  Numpad6: 'num6',
  Digit7: 'num7',
  Numpad7: 'num7',
  Digit8: 'num8',
  Numpad8: 'num8',
  Digit9: 'num9',
  Numpad9: 'num9',
  KeyC: 'toggleColor',
  F2: 'toggleColor',
  KeyM: 'toggleMute',
  F10: 'toggleOsd',
};

const PREVENT_DEFAULT_CODES = new Set<string>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'Tab',
  'Backspace',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'F1',
  'F2',
  'F10',
]);

export class InputManager {
  private heldCodes = new Set<string>();
  private queuedActions = new Set<InputAction>();
  private queuedCodes = new Set<string>();
  private queuedShiftedCodes = new Set<string>();
  private queuedTypedKeys: string[] = [];
  private anyKeyQueued = false;
  private onFirstGesture?: () => void;

  private isMetaEvent(e: KeyboardEvent): boolean {
    return e.key === 'Meta' || e.code === 'MetaLeft' || e.code === 'MetaRight';
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.onFirstGesture?.();

    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    // macOS drops keyup events while Cmd (Meta) is held — clear all pressed keys
    if (this.isMetaEvent(e) || e.metaKey) {
      this.heldCodes.clear();
      return;
    }

    if (PREVENT_DEFAULT_CODES.has(e.code) && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
    }

    // Ignore IME composition & dead keys for text entry
    if (!e.isComposing && e.key !== 'Dead' && e.key !== 'Process' && !e.ctrlKey && !e.altKey) {
      if (e.key.length === 1) {
        this.queuedTypedKeys.push(e.key);
      }
    }

    if (!e.repeat) {
      this.queuedCodes.add(e.code);
      const isShiftedChar =
        e.shiftKey ||
        e.key === '*' ||
        e.key === '?' ||
        e.key === '+' ||
        e.key === '_' ||
        e.key === '>' ||
        e.key === '<' ||
        e.key === ':' ||
        (e.key.length === 1 && e.key >= 'A' && e.key <= 'Z');
      if (isShiftedChar) {
        this.queuedShiftedCodes.add(e.code);
      }
    }

    const action = KEY_TO_ACTION[e.code];
    if (action) {
      if (!e.repeat || action === 'up' || action === 'down' || action === 'left' || action === 'right') {
        this.queuedActions.add(action);
      }
    }

    this.heldCodes.add(e.code);

    if (!e.repeat && !e.ctrlKey && !e.altKey) {
      this.anyKeyQueued = true;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.isMetaEvent(e)) {
      this.heldCodes.clear();
      return;
    }
    this.heldCodes.delete(e.code);
  };

  private handleBlur = (): void => {
    this.heldCodes.clear();
    this.queuedActions.clear();
    this.queuedCodes.clear();
    this.queuedShiftedCodes.clear();
    this.queuedTypedKeys.length = 0;
    this.anyKeyQueued = false;
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.handleBlur();
    }
  };

  private handlePointerDown = (): void => {
    this.onFirstGesture?.();
  };

  public attach(onFirstGesture?: () => void): void {
    this.onFirstGesture = onFirstGesture;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerdown', this.handlePointerDown);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }

  public trigger(action: InputAction): void {
    this.queuedActions.add(action);
    this.anyKeyQueued = true;
  }

  public consumeFrame(): InputState {
    const justPressed = new Set<InputAction>(this.queuedActions);
    this.queuedActions.clear();

    const justPressedCodes = new Set<string>(this.queuedCodes);
    this.queuedCodes.clear();

    const shiftedCodes = new Set<string>(this.queuedShiftedCodes);
    this.queuedShiftedCodes.clear();

    const typedKeys = this.queuedTypedKeys.splice(0, this.queuedTypedKeys.length);

    const heldCodes = new Set<string>(this.heldCodes);

    const held = new Set<InputAction>();
    for (const code of this.heldCodes) {
      const action = KEY_TO_ACTION[code];
      if (action) held.add(action);
    }

    const anyKeyJustPressed = this.anyKeyQueued;
    this.anyKeyQueued = false;

    return {
      justPressed,
      held,
      heldCodes,
      justPressedCodes,
      anyKeyJustPressed,
      typedKeys,
      has: (action: InputAction) => justPressed.has(action),
      isHeld: (action: InputAction) => held.has(action),
      isCodeHeld: (code: string) => heldCodes.has(code),
      wasCodeJustPressed: (code: string) => justPressedCodes.has(code),
      wasCodeShifted: (code: string) => shiftedCodes.has(code),
    };
  }
}
