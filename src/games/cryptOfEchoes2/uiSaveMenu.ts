import { CharGrid, type CellColor } from '../../engine/grid';
import { GAME2_CONFIG, GLYPH_PALETTE } from './config';
import type { CryptOfEchoes2Core } from './engine';
import { readSaveData, writeSaveData } from './saveSystem';

export function renderSaveMenuScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  grid.box(4, 2, 72, 21, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'SAVE MANAGEMENT (SAVE / LOAD / EXPORT / IMPORT)',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (core.importExportMode === 'export') {
    grid.text(6, 4, 'EXPORT SAVE DATA (Copy JSON string below):', GLYPH_PALETTE.item);
    const saveObj = readSaveData();
    const jsonStr = saveObj ? JSON.stringify(saveObj, null, 2) : 'No save data found.';
    const lines = jsonStr.split('\n');
    const maxLines = 14;
    for (let i = 0; i < maxLines && i < lines.length; i++) {
      grid.text(6, 6 + i, (lines[i] ?? '').slice(0, 68), GLYPH_PALETTE.uiText);
    }
    grid.text(6, 21, '[ESC / BACKSPACE] RETURN TO SAVE MENU', GLYPH_PALETTE.uiHighlight);
    return;
  }

  if (core.importExportMode === 'import') {
    grid.text(6, 4, 'IMPORT SAVE DATA (Paste JSON string / click to import):', GLYPH_PALETTE.item);
    grid.text(6, 6, `Draft length: ${core.importExportText.length} chars`, GLYPH_PALETTE.uiDim);
    grid.text(6, 8, core.importExportText ? core.importExportText.slice(0, 64) : '(No text entered yet. Use prompt / fallback)', GLYPH_PALETTE.uiText);
    grid.text(6, 12, '[ENTER] CONFIRM IMPORT  [ESC] CANCEL', GLYPH_PALETTE.uiHighlight);
    grid.text(6, 21, '[ESC / BACKSPACE] RETURN TO SAVE MENU', GLYPH_PALETTE.uiDim);
    return;
  }

  const options = [
    { id: 'save', label: '1. SAVE EXPEDITION (Instant Autosave)' },
    { id: 'load', label: '2. RELOAD EXPEDITION (Load Last Save)' },
    { id: 'export', label: '3. EXPORT THIS SAVE (View JSON)' },
    { id: 'import', label: '4. IMPORT SAVE (Paste / Load JSON)' },
    { id: 'back', label: '5. RETURN TO GAME' },
  ];

  grid.text(8, 5, 'Select an option:', GLYPH_PALETTE.uiTitle);
  options.forEach((opt, idx) => {
    const sel = idx === core.saveMenuCursor;
    const line = sel ? `> ${opt.label}` : `  ${opt.label}`;
    grid.text(10, 7 + idx * 2, line, sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
  });

  grid.text(8, 18, 'Tip: Autosaves occur on area change, town entry, level-up & every 3 mins.', GLYPH_PALETTE.uiDim);
  grid.text(8, 20, '[UP/DOWN] SELECT  [ENTER] CONFIRM  [ESC] BACK', GLYPH_PALETTE.uiHighlight);
}
