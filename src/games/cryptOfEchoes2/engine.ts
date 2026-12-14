  private updateSaveMenu(input: InputState): void {
    if (input.wasCodeJustPressed('Backspace') || input.wasCodeJustPressed('Escape')) {
      if (this.importExportMode !== 'none') {
        this.importExportMode = 'none';
        this.queueSound('menuMove');
      } else {
        this.screen = this.returnScreen;
        this.queueSound('menuMove');
      }
      return;
    }

    if (this.importExportMode === 'export') {
      if (input.has('confirm') || input.wasCodeJustPressed('KeyE')) {
        this.importExportMode = 'none';
        this.addLog('Save data exported.');
        this.queueSound('select');
      }
      return;
    }

    if (this.importExportMode === 'import') {
      const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
      const addChar = (ch: string) => {
        this.importExportText += ch;
        this.queueSound('turn');
      };
      for (const code of input.justPressedCodes) {
        if (code === 'Enter' || code === 'NumpadEnter') {
          try {
            const parsed = JSON.parse(this.importExportText);
            if (parsed && typeof parsed.level === 'number') {
              writeSaveData(parsed);
              this.loadFromSave();
              this.addLog('Save successfully imported!');
              this.townNotice = 'Save successfully imported!';
              this.importExportMode = 'none';
              this.queueSound('select');
            } else {
              this.addLog('Invalid save JSON format.');
              this.queueSound('blocked');
            }
          } catch {
            this.addLog('Failed to parse save JSON.');
            this.queueSound('blocked');
          }
          return;
        }
        if (code.startsWith('Key') && code.length === 4) {
          const letter = code[3]!;
          addChar(shift ? letter.toUpperCase() : letter.toLowerCase());
        } else if (code.startsWith('Digit') && code.length === 6) {
          addChar(code[5]!);
        } else if (code === 'Space') {
          addChar(' ');
        } else if (code === 'BracketLeft') {
          addChar(shift ? '{' : '[');
        } else if (code === 'BracketRight') {
          addChar(shift ? '}' : ']');
        } else if (code === 'Quote') {
          addChar(shift ? '"' : "'");
        } else if (code === 'Comma') {
          addChar(shift ? '<' : ',');
        } else if (code === 'Period') {
          addChar(shift ? '>' : '.');
        } else if (code === 'Semicolon') {
          addChar(shift ? ':' : ';');
        } else if (code === 'Minus') {
          addChar(shift ? '_' : '-');
        }
      }
      return;
    }

    const optCount = 5;
    if (input.has('up')) {
      this.saveMenuCursor = (this.saveMenuCursor + optCount - 1) % optCount;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.saveMenuCursor = (this.saveMenuCursor + 1) % optCount;
      this.queueSound('menuMove');
    } else if (input.has('confirm')) {
      this.queueSound('select');
      if (this.saveMenuCursor === 0) {
        this.autosave();
        this.addLog('Game manually saved.');
        this.townNotice = 'Game manually saved!';
      } else if (this.saveMenuCursor === 1) {
        if (this.loadFromSave()) {
          this.addLog('Save reloaded.');
          this.townNotice = 'Save reloaded successfully.';
        } else {
          this.addLog('No save found.');
          this.townNotice = 'No save found to load.';
        }
      } else if (this.saveMenuCursor === 2) {
        this.importExportMode = 'export';
      } else if (this.saveMenuCursor === 3) {
        this.importExportMode = 'import';
        this.importExportText = '';
      } else {
        this.screen = this.returnScreen;
      }
    }
  }
