import { CharGrid } from '../../engine/grid';
import { fitText, GLYPH_PALETTE } from './config';
import type { CryptOfEchoes2Core } from './engine';
import { renderTopBar } from './renderer';

export function renderSaveMenuScreen(grid: CharGrid, core: CryptOfEchoes2Core): void {
  renderTopBar(grid, 'CRYPT OF ECHOES II - PAUSE MENU', core, '[ESC] RESUME');

  grid.box(4, 1, 72, 22, {
    color: GLYPH_PALETTE.uiFrame,
    double: true,
    title: 'PAUSE / SAVE MANAGEMENT',
    titleColor: GLYPH_PALETTE.uiTitle,
  });

  if (core.importExportMode === 'export') {
    grid.text(6, 3, fitText('EXPORT THIS SAVE (File downloaded or copy text below):', 68, 'clip'), GLYPH_PALETTE.item);
    const jsonStr = core.exportSaveJsonString();
    const lines = jsonStr.split('\n');
    const maxLines = 13;
    for (let i = 0; i < maxLines && i < lines.length; i++) {
      grid.text(6, 5 + i, fitText(lines[i] ?? '', 68, 'clip'), GLYPH_PALETTE.uiText);
    }
    if (lines.length > maxLines) {
      grid.text(6, 5 + maxLines, fitText(`... (${lines.length - maxLines} more lines, ${jsonStr.length} chars total)`, 68, 'clip'), GLYPH_PALETTE.uiDim);
    }
    if (core.saveMenuNotice) {
      grid.text(6, 20, fitText(core.saveMenuNotice, 68, 'clip'), GLYPH_PALETTE.uiHighlight);
    }
    grid.text(6, 21, fitText('[D] DOWNLOAD .JSON  [C] COPY AS TEXT  [ESC] BACK', 68, 'clip'), GLYPH_PALETTE.uiHighlight);
    return;
  }

  if (core.importExportMode === 'import') {
    grid.text(6, 3, fitText('IMPORT SAVE (Pick .json file or paste JSON text):', 68, 'clip'), GLYPH_PALETTE.item);
    grid.text(6, 5, fitText('[F] PICK .JSON FILE   [V] PASTE CLIPBOARD   [ENTER] IMPORT', 68, 'clip'), GLYPH_PALETTE.uiHighlight);
    grid.text(6, 7, fitText(`Draft length: ${core.importExportText.length} chars`, 68, 'clip'), GLYPH_PALETTE.uiDim);
    const preview = core.importExportText
      ? fitText(core.importExportText.replace(/\s+/g, ' '), 68, 'clip')
      : fitText('(Empty - press [F] for file, [V] to paste, or type JSON)', 68, 'clip');
    grid.text(6, 9, preview, GLYPH_PALETTE.uiText);
    if (core.saveMenuNotice) {
      grid.text(6, 19, fitText(core.saveMenuNotice, 68, 'clip'), GLYPH_PALETTE.uiHighlight);
    }
    grid.text(6, 21, fitText('[BKSP] DELETE / BACK   [ESC] PAUSE MENU', 68, 'clip'), GLYPH_PALETTE.uiDim);
    return;
  }

  const options = [
    '1. RESUME GAME',
    '2. SAVE',
    '3. LOAD',
    '4. EXPORT THIS SAVE',
    '5. IMPORT SAVE',
    '6. EXIT TO TITLE',
    '7. EXIT TO DOS',
  ];

  grid.text(8, 3, fitText('Select an option:', 64, 'clip'), GLYPH_PALETTE.uiTitle);
  options.forEach((label, idx) => {
    const sel = idx === core.saveMenuCursor;
    const line = sel ? `> ${label}` : `  ${label}`;
    grid.text(10, 5 + idx * 2, fitText(line, 62, 'clip'), sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText);
  });

  if (core.saveMenuNotice) {
    grid.text(8, 19, fitText(core.saveMenuNotice, 64, 'clip'), GLYPH_PALETTE.uiHighlight);
  } else {
    grid.text(8, 19, fitText('Autosaves on area change, town entry, level-up & every 3 mins.', 64, 'clip'), GLYPH_PALETTE.uiDim);
  }
  grid.text(8, 21, fitText('[UP/DN] [1-7] [ENTER] SELECT   [ESC] RESUME', 64, 'clip'), GLYPH_PALETTE.uiTitle);
}
