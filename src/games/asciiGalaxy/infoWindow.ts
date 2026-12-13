import type { AsciiCellBuffer } from './cellRenderer';
import { BLACK_HOLE_CONFIG, VGA, type VgaColor } from './config';
import {
  AU_M,
  DAY_SEC,
  EARTH_MASS_KG,
  formatDistanceMeters,
  formatSci,
  formatUtcFromJ2000Days,
  G_CONST,
  JULIAN_YEAR_SEC,
  LY_M,
  PC_M,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  toGalacticLB,
} from './coordinates';
import {
  formatDayLength,
  formatDistancePcLyAu,
  formatKelvinAndCelsius,
  formatPlanetCompare,
  formatStarCompareMass,
  formatTimeDurationSec,
  provenanceBadge,
  provenanceShort,
  wordWrapLines,
} from './formatters';
import {
  computeGravityMetrics,
  computeOrbitalState,
  evolveGalacticStarPosition,
  orbitalPeriodSeconds,
} from './physics';
import { NAMED_SURFACE_FEATURES } from './planetMaps';
import {
  classifyTargetLandability,
  getRealSitesForBody,
  getTerrainConfigForBody,
} from './landingConfig';
import {
  computeBodyViewMetrics,
  descriptorFromMoon,
  descriptorFromPlanet,
  descriptorFromStar,
  type EclipseStatus,
} from './planetRenderer';
import { getLandingLogForBody } from './surfaceMode';
import {
  type CompanionStarSpec,
  getBlackHoleKind,
  isBlackHoleAccreting,
  isBlackHoleRecord,
  type MoonRecord,
  type NBodySimState,
  type PlanetRecord,
  type ProvenanceTag,
  type SelectionTarget,
  type StarRecord,
} from './types';
import type { View3DPanelInfo } from './uiPanels';
import type { InputState } from '../../engine/input';

/**
 * ============================================================================
 * ASCII GALAXY — FULL-SCREEN DOS "MORE INFO" SCIENTIFIC DATA WINDOW
 *
 * Faithful MS-DOS EDIT.COM / Turbo Vision dialog styling:
 *  - Blue (#0000AA) desktop screen background
 *  - Centered ~90% gray (#AAAAAA) modal window with solid +2,+1 black shadow
 *  - White (#FFFFFF) title bar with centered black text (+ FROZEN tag)
 *  - Left 22-column section selector with black active bar & white hotkeys
 *  - Right multi-column scientific data table with aligned columns, colored
 *    [R]/[D]/[P] provenance tags, white-on-blue section banners, word-wrapped
 *    descriptions (never truncated), and interactive vertical scrollbar
 *  - Contextual blue message bar below content + [Export] [Freeze] [Close]
 *  - ~5 Hz live updates unless frozen ([P]), plain-text export ([E])
 * ============================================================================
 */

const C_LIGHT_SEC_M = 299_792_458;
const PI = Math.PI;
const RAD_TO_DEG = 180 / PI;
const STEFAN_BOLTZMANN = 5.670374419e-8;

export type InfoFocusPane = 'sections' | 'content' | 'buttons';
export type InfoButtonId = 'export' | 'freeze' | 'close';

export interface InfoRowItem {
  id: string;
  kind: 'heading' | 'kv' | 'text' | 'jump';
  label: string;
  value: string;
  compare: string;
  provenance?: ProvenanceTag;
  hint: string;
  fgOverride?: VgaColor;
  jumpTarget?: SelectionTarget;
  /** Optional ~5 Hz live updater returning updated dynamic fields */
  liveUpdate?: (ctx: LiveDataCtx) => { value: string; compare?: string; hint?: string };
}

export interface InfoSection {
  id: string;
  title: string;
  hotkey: string; // single uppercase letter matching title
  hotkeyIdx: number;
  rows: InfoRowItem[];
}

export interface LiveDataCtx {
  daysSinceJ2000: number;
  nbody: NBodySimState | null;
  view3dInfo: View3DPanelInfo | null;
  eclipseStatus: EclipseStatus | null;
}

export interface InfoWindowCallbacks {
  onJumpToTarget: (target: SelectionTarget) => void;
  onExportText?: (filename: string, text: string) => void;
  onAudioMove?: () => void;
  onAudioSelect?: () => void;
}

interface ContentDisplayLine {
  rowIdx: number; // index into active section's rows
  kind: 'heading' | 'kv' | 'text' | 'jump';
  label: string;
  value: string;
  compare: string;
  provenance?: ProvenanceTag;
  wrappedText?: string;
  fgOverride?: VgaColor;
}

interface ButtonRect {
  id: InfoButtonId;
  x: number;
  y: number;
  w: number;
  label: string;
  hotkeyIdx: number;
}

export function classifySelectionCategory(
  target: SelectionTarget
): 'star' | 'planet' | 'moon' | 'blackhole' | 'companion' | 'minor' | 'region' {
  if (target.type === 'region') return 'region';
  if (target.type === 'moon') return 'moon';
  if (target.type === 'companion') return 'companion';
  if (target.type === 'star') {
    return isBlackHoleRecord(target.star) ? 'blackhole' : 'star';
  }
  if (target.planet.kind === 'asteroid' || target.planet.kind === 'comet') {
    return 'minor';
  }
  return 'planet';
}

function getTargetUid(target: SelectionTarget | null): string {
  if (!target) return 'none';
  switch (target.type) {
    case 'star':
      return `star:${target.star.id}`;
    case 'companion':
      return `comp:${target.star.id}:${target.companion.id}`;
    case 'planet':
      return `planet:${target.star.id}:${target.planet.id}`;
    case 'moon':
      return `moon:${target.star.id}:${target.planet.id}:${target.moon.id}`;
    case 'region':
      return `region:${target.region.id}`;
  }
}

function getTargetTitleParts(target: SelectionTarget): { name: string; typeLabel: string } {
  switch (target.type) {
    case 'star':
      return {
        name: target.star.name,
        typeLabel: isBlackHoleRecord(target.star) ? `BLACK HOLE (${getBlackHoleKind(target.star)})` : 'STAR',
      };
    case 'companion':
      return {
        name: target.companion.name,
        typeLabel: `STAR (${target.companion.spectralType})`,
      };
    case 'planet':
      return {
        name: target.planet.name,
        typeLabel: target.planet.kind.toUpperCase(),
      };
    case 'moon':
      return {
        name: target.moon.name,
        typeLabel: 'MOON',
      };
    case 'region':
      return {
        name: target.region.name,
        typeLabel: target.region.kind.toUpperCase(),
      };
  }
}

function provenanceFg(tag: ProvenanceTag): VgaColor {
  switch (tag) {
    case 'REAL':
      return VGA.BRIGHT_GREEN;
    case 'DERIVED':
      return VGA.YELLOW;
    case 'PROC':
      return VGA.BRIGHT_MAGENTA;
  }
}

function safeDownloadFilename(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${clean || 'object'}_scientific_data.txt`;
}

function triggerBrowserDownload(filename: string, content: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  try {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export class MoreInfoWindow {
  public isOpen = false;
  public showHelp = false;
  public frozen = false;

  public focusPane: InfoFocusPane = 'sections';
  public activeSectionIdx = 0;
  public selectedContentRowIdx = 0;
  public activeButton: InfoButtonId = 'close';
  public scrollOffset = 0;

  private target: SelectionTarget | null = null;
  private cachedTargetUid = '';
  private sections: InfoSection[] = [];
  private liveRows: InfoRowItem[] = [];
  private liveTimer = 0;
  private frozenDaysSinceJ2000 = 0;
  private lastCtx: LiveDataCtx = {
    daysSinceJ2000: 0,
    nbody: null,
    view3dInfo: null,
    eclipseStatus: null,
  };

  private cachedDisplayKey = '';
  private displayLines: ContentDisplayLine[] = [];
  private maxScroll = 0;

  private messageBannerOverride = '';
  private messageBannerTimer = 0;

  private pointerCell: { col: number; row: number } | null = null;
  private hoveredContentRowIdx = -1;
  private scrollDragging = false;
  private scrollDragGrabOffset = 0;

  // Layout geometry computed during render for hit-testing
  private geom = {
    cols: 132,
    rows: 50,
    winX: 6,
    winY: 2,
    winW: 118,
    winH: 44,
    listX: 8,
    listY: 5,
    listW: 22,
    listH: 34,
    contentX: 31,
    contentY: 5,
    contentW: 90,
    contentH: 34,
    scrollCol: 121,
    thumbY: 6,
    thumbH: 4,
    trackTop: 6,
    trackH: 32,
    msgY: 40,
    buttons: [] as ButtonRect[],
  };

  private callbacks: InfoWindowCallbacks;

  constructor(callbacks: InfoWindowCallbacks) {
    this.callbacks = callbacks;
  }

  public open(target: SelectionTarget, ctx: LiveDataCtx): void {
    this.isOpen = true;
    this.showHelp = false;
    this.focusPane = 'sections';
    this.activeButton = 'close';
    this.scrollOffset = 0;
    this.selectedContentRowIdx = 0;
    this.hoveredContentRowIdx = -1;
    this.messageBannerOverride = '';
    this.messageBannerTimer = 0;
    this.scrollDragging = false;
    this.setTarget(target, ctx, true);
  }

  public close(): void {
    this.isOpen = false;
    this.showHelp = false;
    this.scrollDragging = false;
  }

  public setTarget(target: SelectionTarget | null, ctx: LiveDataCtx, resetSection = false): void {
    this.target = target;
    this.lastCtx = ctx;
    if (!target) {
      this.sections = [];
      this.liveRows = [];
      this.cachedTargetUid = 'none';
      this.cachedDisplayKey = '';
      this.displayLines = [];
      return;
    }

    const uid = getTargetUid(target);
    if (uid !== this.cachedTargetUid) {
      this.cachedTargetUid = uid;
      this.sections = buildSectionsForTarget(target, ctx);
      this.liveRows = [];
      for (const sec of this.sections) {
        for (const r of sec.rows) {
          if (r.liveUpdate) this.liveRows.push(r);
        }
      }
      if (resetSection || this.activeSectionIdx >= this.sections.length) {
        this.activeSectionIdx = 0;
      }
      this.scrollOffset = 0;
      this.selectedContentRowIdx = this.findFirstSelectableRowIndex(this.sections[this.activeSectionIdx]);
      this.cachedDisplayKey = '';
      this.refreshLiveValuesNow(this.frozen ? this.getFrozenCtx(ctx) : ctx);
    }
  }

  public toggleFreeze(currentDaysSinceJ2000: number): void {
    this.frozen = !this.frozen;
    if (this.frozen) {
      this.frozenDaysSinceJ2000 = currentDaysSinceJ2000;
      this.setMessageOverride('Display FROZEN — simulation keeps running underneath', 3.5);
    } else {
      this.setMessageOverride('Live telemetry RESUMED (5 Hz)', 2.5);
      this.refreshLiveValuesNow(this.lastCtx);
    }
    this.callbacks.onAudioSelect?.();
  }

  public exportData(daysSinceJ2000: number): string {
    if (!this.target) return '';
    const effectiveDays = this.frozen ? this.frozenDaysSinceJ2000 : daysSinceJ2000;
    const text = this.buildExportText(effectiveDays);
    const { name } = getTargetTitleParts(this.target);
    const filename = safeDownloadFilename(name);
    if (this.callbacks.onExportText) {
      this.callbacks.onExportText(filename, text);
    } else {
      triggerBrowserDownload(filename, text);
    }
    this.setMessageOverride(`Exported ${filename} (${text.split('\n').length} lines)`, 4.5);
    this.callbacks.onAudioSelect?.();
    return text;
  }

  public tick(dt: number, ctx: LiveDataCtx): void {
    this.lastCtx = ctx;
    if (this.messageBannerTimer > 0) {
      this.messageBannerTimer = Math.max(0, this.messageBannerTimer - dt);
      if (this.messageBannerTimer === 0) {
        this.messageBannerOverride = '';
      }
    }
    if (!this.isOpen || this.frozen || !this.target) return;

    this.liveTimer += dt;
    if (this.liveTimer >= 0.2) {
      this.liveTimer = 0;
      this.refreshLiveValuesNow(ctx);
    }
  }

  public refreshLiveValuesNow(ctx: LiveDataCtx): void {
    if (this.liveRows.length === 0) return;
    let changed = false;
    for (const row of this.liveRows) {
      if (!row.liveUpdate) continue;
      const upd = row.liveUpdate(ctx);
      if (upd.value !== row.value || (upd.compare !== undefined && upd.compare !== row.compare)) {
        row.value = upd.value;
        if (upd.compare !== undefined) row.compare = upd.compare;
        if (upd.hint !== undefined) row.hint = upd.hint;
        changed = true;
      }
    }
    if (changed) {
      this.cachedDisplayKey = '';
    }
  }

  private getFrozenCtx(ctx: LiveDataCtx): LiveDataCtx {
    return {
      ...ctx,
      daysSinceJ2000: this.frozenDaysSinceJ2000,
    };
  }

  private setMessageOverride(msg: string, sec = 3.5): void {
    this.messageBannerOverride = msg;
    this.messageBannerTimer = sec;
  }

  private findFirstSelectableRowIndex(sec: InfoSection | undefined): number {
    if (!sec) return 0;
    const idx = sec.rows.findIndex((r) => r.kind !== 'heading');
    return idx >= 0 ? idx : 0;
  }

  private selectSection(idx: number): void {
    if (this.sections.length === 0) return;
    const clamped = Math.max(0, Math.min(this.sections.length - 1, idx));
    if (clamped !== this.activeSectionIdx) {
      this.activeSectionIdx = clamped;
      this.scrollOffset = 0;
      this.hoveredContentRowIdx = -1;
      this.selectedContentRowIdx = this.findFirstSelectableRowIndex(this.sections[clamped]);
      this.cachedDisplayKey = '';
      this.callbacks.onAudioMove?.();
    }
  }

  private moveContentSelection(deltaRows: number): void {
    const sec = this.sections[this.activeSectionIdx];
    if (!sec || sec.rows.length === 0) return;

    let idx = this.selectedContentRowIdx;
    const dir = deltaRows >= 0 ? 1 : -1;
    let steps = Math.abs(deltaRows);
    while (steps > 0) {
      let next = idx + dir;
      while (next >= 0 && next < sec.rows.length && sec.rows[next]!.kind === 'heading') {
        next += dir;
      }
      if (next < 0 || next >= sec.rows.length) break;
      idx = next;
      steps--;
    }
    if (idx !== this.selectedContentRowIdx) {
      this.selectedContentRowIdx = idx;
      this.ensureRowVisible(idx);
      this.callbacks.onAudioMove?.();
    } else {
      this.scrollBy(deltaRows);
    }
  }

  private ensureRowVisible(rowIdx: number): void {
    this.ensureDisplayLines();
    let firstLine = -1;
    let lastLine = -1;
    for (let i = 0; i < this.displayLines.length; i++) {
      if (this.displayLines[i]!.rowIdx === rowIdx) {
        if (firstLine === -1) firstLine = i;
        lastLine = i;
      }
    }
    if (firstLine === -1) return;
    const viewH = Math.max(1, this.geom.contentH);
    if (firstLine < this.scrollOffset) {
      // Include heading line immediately above if it's the first row in group
      const prev = firstLine > 0 && this.displayLines[firstLine - 1]!.kind === 'heading' ? firstLine - 1 : firstLine;
      this.scrollOffset = Math.max(0, Math.min(this.maxScroll, prev));
    } else if (lastLine >= this.scrollOffset + viewH) {
      this.scrollOffset = Math.max(0, Math.min(this.maxScroll, lastLine - viewH + 1));
    }
  }

  public scrollBy(delta: number): void {
    this.ensureDisplayLines();
    this.scrollOffset = Math.max(0, Math.min(this.maxScroll, this.scrollOffset + delta));
  }

  public handleKeyInput(input: InputState, currentDaysSinceJ2000: number): boolean {
    if (!this.isOpen) return false;
    this.lastCtx.daysSinceJ2000 = currentDaysSinceJ2000;

    if (this.showHelp) {
      if (
        input.wasCodeJustPressed('Escape') ||
        input.wasCodeJustPressed('F1') ||
        input.wasCodeJustPressed('Enter') ||
        input.wasCodeJustPressed('Space')
      ) {
        this.showHelp = false;
        this.callbacks.onAudioMove?.();
      }
      return true;
    }

    if (input.wasCodeJustPressed('F1')) {
      this.showHelp = true;
      this.callbacks.onAudioMove?.();
      return true;
    }

    if (input.wasCodeJustPressed('Escape') || input.wasCodeJustPressed('KeyI')) {
      this.close();
      this.callbacks.onAudioMove?.();
      return true;
    }

    if (input.wasCodeJustPressed('KeyE')) {
      this.focusPane = 'buttons';
      this.activeButton = 'export';
      this.exportData(currentDaysSinceJ2000);
      return true;
    }

    if (input.wasCodeJustPressed('KeyP')) {
      this.toggleFreeze(currentDaysSinceJ2000);
      return true;
    }

    // Tab / Shift+Tab cycle between sections, content, and buttons
    if (input.wasCodeJustPressed('Tab')) {
      const shift = input.isCodeHeld('ShiftLeft') || input.isCodeHeld('ShiftRight');
      const order: InfoFocusPane[] = ['sections', 'content', 'buttons'];
      const curIdx = order.indexOf(this.focusPane);
      const nextIdx = shift ? (curIdx + order.length - 1) % order.length : (curIdx + 1) % order.length;
      this.focusPane = order[nextIdx]!;
      this.callbacks.onAudioMove?.();
      return true;
    }

    // Page Up / Page Down / Home / End always navigate/scroll content
    const viewH = Math.max(4, this.geom.contentH);
    if (input.wasCodeJustPressed('PageUp')) {
      this.scrollBy(-Math.max(1, viewH - 2));
      this.callbacks.onAudioMove?.();
      return true;
    }
    if (input.wasCodeJustPressed('PageDown')) {
      this.scrollBy(Math.max(1, viewH - 2));
      this.callbacks.onAudioMove?.();
      return true;
    }
    if (input.wasCodeJustPressed('Home')) {
      if (this.focusPane === 'sections') {
        this.selectSection(0);
      } else {
        this.scrollOffset = 0;
        const sec = this.sections[this.activeSectionIdx];
        this.selectedContentRowIdx = this.findFirstSelectableRowIndex(sec);
      }
      this.callbacks.onAudioMove?.();
      return true;
    }
    if (input.wasCodeJustPressed('End')) {
      if (this.focusPane === 'sections') {
        this.selectSection(this.sections.length - 1);
      } else {
        this.ensureDisplayLines();
        this.scrollOffset = this.maxScroll;
        const sec = this.sections[this.activeSectionIdx];
        if (sec && sec.rows.length > 0) {
          this.selectedContentRowIdx = sec.rows.length - 1;
        }
      }
      this.callbacks.onAudioMove?.();
      return true;
    }

    // Letter hotkeys for sections (unique letters excluding E, P, I)
    for (const code of input.justPressedCodes) {
      if (code.startsWith('Key') && code.length === 4) {
        const ch = code.slice(3).toUpperCase();
        if (ch !== 'E' && ch !== 'P' && ch !== 'I') {
          const matchIdx = this.sections.findIndex((s) => s.hotkey === ch);
          if (matchIdx >= 0) {
            this.selectSection(matchIdx);
            return true;
          }
        }
      }
    }

    const goUp = input.has('up') || input.wasCodeJustPressed('ArrowUp');
    const goDown = input.has('down') || input.wasCodeJustPressed('ArrowDown');
    const goLeft = input.has('left') || input.wasCodeJustPressed('ArrowLeft');
    const goRight = input.has('right') || input.wasCodeJustPressed('ArrowRight');

    if (this.focusPane === 'sections') {
      if (goUp) {
        this.selectSection(this.activeSectionIdx - 1);
      } else if (goDown) {
        this.selectSection(this.activeSectionIdx + 1);
      } else if (goRight || input.wasCodeJustPressed('Enter')) {
        this.focusPane = 'content';
        this.callbacks.onAudioMove?.();
      }
      return true;
    }

    if (this.focusPane === 'content') {
      if (goUp) {
        this.moveContentSelection(-1);
      } else if (goDown) {
        this.moveContentSelection(1);
      } else if (goLeft) {
        this.focusPane = 'sections';
        this.callbacks.onAudioMove?.();
      } else if (input.wasCodeJustPressed('Enter')) {
        const sec = this.sections[this.activeSectionIdx];
        const row = sec?.rows[this.selectedContentRowIdx];
        if (row?.kind === 'jump' && row.jumpTarget) {
          this.callbacks.onJumpToTarget(row.jumpTarget);
          this.setTarget(row.jumpTarget, this.lastCtx, true);
          this.callbacks.onAudioSelect?.();
        }
      }
      return true;
    }

    // Buttons pane
    const btnOrder: InfoButtonId[] = ['export', 'freeze', 'close'];
    const bIdx = btnOrder.indexOf(this.activeButton);
    if (goLeft) {
      this.activeButton = btnOrder[(bIdx + 2) % 3]!;
      this.callbacks.onAudioMove?.();
    } else if (goRight) {
      this.activeButton = btnOrder[(bIdx + 1) % 3]!;
      this.callbacks.onAudioMove?.();
    } else if (goUp) {
      this.focusPane = 'content';
      this.callbacks.onAudioMove?.();
    } else if (input.wasCodeJustPressed('Enter') || input.wasCodeJustPressed('Space')) {
      this.activateButton(this.activeButton, currentDaysSinceJ2000);
    }
    return true;
  }

  private activateButton(btn: InfoButtonId, daysSinceJ2000: number): void {
    if (btn === 'export') {
      this.exportData(daysSinceJ2000);
    } else if (btn === 'freeze') {
      this.toggleFreeze(daysSinceJ2000);
    } else {
      this.close();
      this.callbacks.onAudioMove?.();
    }
  }

  public handlePointerMove(col: number, row: number): void {
    if (!this.isOpen) return;
    this.pointerCell = { col, row };

    if (this.scrollDragging) {
      this.ensureDisplayLines();
      if (this.maxScroll > 0 && this.geom.trackH > 0) {
        const usableTrack = Math.max(1, this.geom.trackH - this.geom.thumbH);
        const rel = row - this.geom.trackTop - this.scrollDragGrabOffset;
        const frac = Math.max(0, Math.min(1, rel / usableTrack));
        this.scrollOffset = Math.round(frac * this.maxScroll);
      }
      return;
    }

    // Update hover explanation when pointer moves over content area
    const { contentX, contentY, contentW, contentH } = this.geom;
    if (col >= contentX && col < contentX + contentW && row >= contentY && row < contentY + contentH) {
      const dispIdx = this.scrollOffset + (row - contentY);
      const disp = this.displayLines[dispIdx];
      this.hoveredContentRowIdx = disp ? disp.rowIdx : -1;
    } else {
      this.hoveredContentRowIdx = -1;
    }
  }

  public handlePointerDown(col: number, row: number, button: number): void {
    if (!this.isOpen || button !== 0) return;
    this.pointerCell = { col, row };

    if (this.showHelp) {
      this.showHelp = false;
      this.callbacks.onAudioMove?.();
      return;
    }

    // Scrollbar interactions
    this.ensureDisplayLines();
    if (this.maxScroll > 0 && col === this.geom.scrollCol) {
      const topCap = this.geom.contentY;
      const botCap = this.geom.contentY + this.geom.contentH - 1;
      if (row === topCap) {
        this.scrollBy(-1);
        this.callbacks.onAudioMove?.();
        return;
      }
      if (row === botCap) {
        this.scrollBy(1);
        this.callbacks.onAudioMove?.();
        return;
      }
      if (row >= this.geom.trackTop && row < this.geom.trackTop + this.geom.trackH) {
        if (row >= this.geom.thumbY && row < this.geom.thumbY + this.geom.thumbH) {
          this.scrollDragging = true;
          this.scrollDragGrabOffset = row - this.geom.thumbY;
        } else if (row < this.geom.thumbY) {
          this.scrollBy(-Math.max(1, this.geom.contentH - 2));
        } else {
          this.scrollBy(Math.max(1, this.geom.contentH - 2));
        }
        this.callbacks.onAudioMove?.();
        return;
      }
    }
  }

  public handlePointerUp(): void {
    this.scrollDragging = false;
  }

  public handlePointerClick(col: number, row: number, button: number, dbl: boolean, currentDaysSinceJ2000: number): void {
    if (!this.isOpen) return;
    this.pointerCell = { col, row };
    this.scrollDragging = false;

    if (this.showHelp) {
      this.showHelp = false;
      this.callbacks.onAudioMove?.();
      return;
    }

    if (button === 2) {
      this.close();
      return;
    }

    // Left section list click
    if (
      col >= this.geom.listX &&
      col < this.geom.listX + this.geom.listW &&
      row >= this.geom.listY &&
      row < this.geom.listY + this.geom.listH
    ) {
      this.focusPane = 'sections';
      const idx = row - this.geom.listY;
      if (idx >= 0 && idx < this.sections.length) {
        this.selectSection(idx);
      }
      return;
    }

    // Content row click
    if (
      col >= this.geom.contentX &&
      col < this.geom.contentX + this.geom.contentW &&
      row >= this.geom.contentY &&
      row < this.geom.contentY + this.geom.contentH
    ) {
      this.focusPane = 'content';
      const dispIdx = this.scrollOffset + (row - this.geom.contentY);
      const disp = this.displayLines[dispIdx];
      if (disp) {
        this.selectedContentRowIdx = disp.rowIdx;
        const sec = this.sections[this.activeSectionIdx];
        const rowItem = sec?.rows[disp.rowIdx];
        if (dbl && rowItem?.kind === 'jump' && rowItem.jumpTarget) {
          this.callbacks.onJumpToTarget(rowItem.jumpTarget);
          this.setTarget(rowItem.jumpTarget, this.lastCtx, true);
          this.callbacks.onAudioSelect?.();
        } else {
          this.callbacks.onAudioMove?.();
        }
      }
      return;
    }

    // Bottom buttons click
    for (const b of this.geom.buttons) {
      if (row === b.y && col >= b.x && col < b.x + b.w) {
        this.focusPane = 'buttons';
        this.activeButton = b.id;
        this.activateButton(b.id, currentDaysSinceJ2000);
        return;
      }
    }
  }

  public handleWheel(deltaY: number): void {
    if (!this.isOpen || this.showHelp) return;
    this.scrollBy(deltaY > 0 ? 3 : -3);
  }

  private computeGeometry(cols: number, rows: number): void {
    const winW = Math.max(76, Math.min(cols - 4, Math.round(cols * 0.90)));
    const winH = Math.max(24, Math.min(rows - 3, Math.round((rows - 1) * 0.90)));
    const winX = Math.floor((cols - winW) / 2);
    const winY = Math.max(1, Math.floor((rows - 1 - winH) / 2));

    const listBoxOuterX = winX + 2;
    const listBoxOuterY = winY + 2;
    const listBoxOuterW = Math.min(24, Math.max(20, Math.floor(winW * 0.21)));
    const innerTopY = listBoxOuterY + 1;
    const msgY = winY + winH - 4;
    const boxBottomY = msgY - 1;
    const innerH = Math.max(6, boxBottomY - innerTopY);

    const contentOuterX = listBoxOuterX + listBoxOuterW + 1;
    const contentOuterW = Math.max(36, winX + winW - 2 - contentOuterX);
    const scrollCol = contentOuterX + contentOuterW - 1;
    const contentX = contentOuterX + 1;
    const contentW = Math.max(30, contentOuterW - 2);

    const btnY = winY + winH - 3;
    const btnW = 12;
    const gap = 4;
    const totalBtnsW = btnW * 3 + gap * 2;
    const btnStartX = winX + Math.floor((winW - totalBtnsW) / 2);
    const buttons: ButtonRect[] = [
      { id: 'export', x: btnStartX, y: btnY, w: btnW, label: 'Export', hotkeyIdx: 0 },
      {
        id: 'freeze',
        x: btnStartX + btnW + gap,
        y: btnY,
        w: btnW,
        label: this.frozen ? 'Unfreeze' : 'Freeze',
        hotkeyIdx: 0,
      },
      { id: 'close', x: btnStartX + (btnW + gap) * 2, y: btnY, w: btnW, label: 'Close', hotkeyIdx: 0 },
    ];

    this.geom = {
      cols,
      rows,
      winX,
      winY,
      winW,
      winH,
      listX: listBoxOuterX + 1,
      listY: innerTopY,
      listW: listBoxOuterW - 2,
      listH: innerH,
      contentX,
      contentY: innerTopY,
      contentW,
      contentH: innerH,
      scrollCol,
      thumbY: innerTopY + 1,
      thumbH: 1,
      trackTop: innerTopY + 1,
      trackH: Math.max(1, innerH - 2),
      msgY,
      buttons,
    };
  }

  private ensureDisplayLines(): void {
    const sec = this.sections[this.activeSectionIdx];
    const key = `${this.cachedTargetUid}|${this.activeSectionIdx}|${this.geom.contentW}|${this.frozen ? 'F' : Math.round(this.lastCtx.daysSinceJ2000 * 1e4)}`;
    if (key === this.cachedDisplayKey && this.displayLines.length > 0) return;

    this.cachedDisplayKey = key;
    const lines: ContentDisplayLine[] = [];
    if (!sec) {
      this.displayLines = lines;
      this.maxScroll = 0;
      return;
    }

    const cw = this.geom.contentW;
    // Wrap text rows cleanly to exact remaining width (after optional label and [R]/[D]/[P] tag) so NOTHING is ever truncated
    const labelW = Math.min(21, Math.max(15, Math.floor(cw * 0.24)));
    const textWrapW = Math.max(12, cw - labelW - 7);

    for (let rIdx = 0; rIdx < sec.rows.length; rIdx++) {
      const row = sec.rows[rIdx]!;
      if (row.kind === 'heading') {
        lines.push({
          rowIdx: rIdx,
          kind: 'heading',
          label: row.label,
          value: '',
          compare: '',
        });
      } else if (row.kind === 'text') {
        const wrapped = wordWrapLines(row.value, textWrapW);
        for (let wi = 0; wi < wrapped.length; wi++) {
          lines.push({
            rowIdx: rIdx,
            kind: 'text',
            label: wi === 0 ? row.label : '',
            value: '',
            compare: '',
            wrappedText: wrapped[wi]!,
            provenance: wi === 0 ? row.provenance : undefined,
            fgOverride: row.fgOverride,
          });
        }
      } else {
        const tagSpace = row.provenance ? 5 : 1; // " [R]"
        const availRight = Math.max(12, cw - labelW - 3 - tagSpace);
        const cmpColStart = Math.min(cw - 18, labelW + 24);
        const valColMax = Math.max(10, cmpColStart - labelW - 2);
        const cmpColMax = Math.max(6, cw - tagSpace - cmpColStart);
        const fitsTwoCol =
          row.value.length <= valColMax && (!row.compare || row.compare.length <= cmpColMax);

        if (fitsTwoCol || row.kind === 'jump') {
          lines.push({
            rowIdx: rIdx,
            kind: row.kind,
            label: row.label,
            value: row.value,
            compare: row.compare,
            provenance: row.provenance,
            fgOverride: row.fgOverride,
          });
        } else if (row.value.length <= availRight) {
          lines.push({
            rowIdx: rIdx,
            kind: row.kind,
            label: row.label,
            value: row.value,
            compare: '',
            provenance: row.provenance,
            fgOverride: row.fgOverride,
          });
          if (row.compare) {
            const cmpLines = wordWrapLines(row.compare, Math.max(12, cw - labelW - 7));
            for (const cl of cmpLines) {
              lines.push({
                rowIdx: rIdx,
                kind: 'text',
                label: '',
                value: '',
                compare: '',
                wrappedText: cl,
                fgOverride: VGA.DARK_GRAY,
              });
            }
          }
        } else {
          const valPlusCmp = row.compare ? `${row.value} (${row.compare})` : row.value;
          const fullLines = wordWrapLines(valPlusCmp, Math.max(12, availRight));
          fullLines.forEach((fl, fi) => {
            if (fi === 0) {
              lines.push({
                rowIdx: rIdx,
                kind: row.kind,
                label: row.label,
                value: fl,
                compare: '',
                provenance: row.provenance,
                fgOverride: row.fgOverride,
              });
            } else {
              lines.push({
                rowIdx: rIdx,
                kind: 'text',
                label: '',
                value: '',
                compare: '',
                wrappedText: fl,
                fgOverride: row.fgOverride,
              });
            }
          });
        }
      }
    }

    this.displayLines = lines;
    this.maxScroll = Math.max(0, lines.length - this.geom.contentH);
    this.scrollOffset = Math.max(0, Math.min(this.maxScroll, this.scrollOffset));
  }

  public getActiveSectionTitles(): string[] {
    return this.sections.map((s) => s.title);
  }

  public getRenderedDisplayLines(contentWidth = 88): ContentDisplayLine[] {
    this.geom.contentW = contentWidth;
    this.cachedDisplayKey = '';
    this.ensureDisplayLines();
    return this.displayLines;
  }

  public render(buf: AsciiCellBuffer): void {
    if (!this.isOpen || !this.target) return;

    const cols = buf.cols;
    const rows = buf.rows;
    this.computeGeometry(cols, rows);
    this.ensureDisplayLines();

    const { winX, winY, winW, winH, listX, listY, listW, listH, contentX, contentY, contentW, contentH, scrollCol, msgY, buttons } = this.geom;

    // 1. Blue (#0000AA) full-screen background (rows 0..rows-2)
    buf.fill(0, 0, cols, rows - 1, ' ', VGA.WHITE, VGA.BLUE);

    // 2. Bottom full-width gray status bar (rows - 1)
    buf.fill(0, rows - 1, cols, 1, ' ', VGA.BLACK, VGA.LIGHT_GRAY);
    const statusText =
      ' F1=Help  Tab=Next Section  PgUp/PgDn=Scroll  E=Export  P=Freeze  Esc=Close';
    buf.text(0, rows - 1, statusText.slice(0, cols), VGA.BLACK, VGA.LIGHT_GRAY, cols);

    // 3. Solid black drop shadow (+2 cols right, +1 row down — NOT translucent)
    buf.fill(winX + 2, winY + 1, winW, winH, ' ', VGA.BLACK, VGA.BLACK);

    // 4. Gray (#AAAAAA) body + border
    buf.fill(winX, winY + 1, winW, winH - 1, ' ', VGA.BLACK, VGA.LIGHT_GRAY);
    buf.box(winX, winY + 1, winW, winH - 1, {
      fg: VGA.BLACK,
      bg: VGA.LIGHT_GRAY,
      double: false,
    });

    // 5. White title bar with centered black title text
    buf.fill(winX, winY, winW, 1, ' ', VGA.BLACK, VGA.WHITE);
    const { name, typeLabel } = getTargetTitleParts(this.target);
    const titleCore = `${name} - ${typeLabel} - SCIENTIFIC DATA`;
    const frozenSuffix = this.frozen ? ' [FROZEN]' : '';
    const fullTitle = `${titleCore}${frozenSuffix}`.slice(0, Math.max(10, winW - 2));
    const titleCol = winX + Math.max(1, Math.floor((winW - fullTitle.length) / 2));
    buf.text(titleCol, winY, fullTitle, VGA.BLACK, VGA.WHITE);

    // 6. Left Section List Box (~22 cols)
    const listOuterX = listX - 1;
    const listOuterY = listY - 1;
    const listOuterW = listW + 2;
    const listOuterH = listH + 2;
    buf.box(listOuterX, listOuterY, listOuterW, listOuterH, {
      fg: this.focusPane === 'sections' ? VGA.WHITE : VGA.BLACK,
      bg: VGA.LIGHT_GRAY,
      double: false,
      title: 'SECTIONS',
      titleFg: VGA.BLACK,
      fillChar: ' ',
    });

    for (let i = 0; i < this.sections.length && i < listH; i++) {
      const sec = this.sections[i]!;
      const isSel = i === this.activeSectionIdx;
      const rY = listY + i;
      const rowBg: VgaColor = isSel ? VGA.BLACK : VGA.LIGHT_GRAY;
      const rowFg: VgaColor = isSel ? VGA.LIGHT_GRAY : VGA.BLACK;
      buf.fill(listX, rY, listW, 1, ' ', rowFg, rowBg);
      const label = sec.title.slice(0, listW - 2);
      for (let ci = 0; ci < label.length; ci++) {
        const fg = ci === sec.hotkeyIdx ? VGA.WHITE : rowFg;
        buf.put(listX + 1 + ci, rY, label[ci]!, fg, rowBg);
      }
      if (isSel && this.focusPane === 'sections') {
        buf.put(listX, rY, '►', VGA.WHITE, rowBg);
      }
    }

    // 7. Right Content Area + Far-Right Vertical Scrollbar
    const contentOuterX = contentX - 1;
    const contentOuterY = contentY - 1;
    const contentOuterW = contentW + 2;
    const contentOuterH = contentH + 2;
    const activeSec = this.sections[this.activeSectionIdx];
    buf.box(contentOuterX, contentOuterY, contentOuterW, contentOuterH, {
      fg: this.focusPane === 'content' ? VGA.WHITE : VGA.BLACK,
      bg: VGA.LIGHT_GRAY,
      double: false,
      title: activeSec ? `${activeSec.title}` : 'DATA',
      titleFg: VGA.BLACK,
      fillChar: ' ',
    });

    const labelW = Math.min(21, Math.max(15, Math.floor(contentW * 0.24)));
    const cmpColStart = Math.min(contentW - 18, labelW + 24);

    for (let i = 0; i < contentH; i++) {
      const dispIdx = this.scrollOffset + i;
      if (dispIdx >= this.displayLines.length) break;
      const dl = this.displayLines[dispIdx]!;
      const rY = contentY + i;

      if (dl.kind === 'heading') {
        // White text on blue full-width bar inside gray body (DOS group box heading)
        buf.fill(contentX, rY, contentW, 1, ' ', VGA.WHITE, VGA.BLUE);
        buf.text(contentX + 1, rY, dl.label.slice(0, contentW - 2), VGA.WHITE, VGA.BLUE, contentW - 2);
        continue;
      }

      const isSelectedRow =
        (this.focusPane === 'content' && dl.rowIdx === this.selectedContentRowIdx) ||
        dl.rowIdx === this.hoveredContentRowIdx;
      const rowBg: VgaColor = isSelectedRow ? VGA.WHITE : VGA.LIGHT_GRAY;
      const rowFg: VgaColor = VGA.BLACK;
      if (isSelectedRow) {
        buf.fill(contentX, rY, contentW, 1, ' ', rowFg, rowBg);
      }

      if (dl.kind === 'text') {
        const txt = dl.wrappedText ?? '';
        const textFg = dl.fgOverride ?? rowFg;
        if (dl.label.trim().length > 0) {
          buf.text(contentX + 1, rY, dl.label.slice(0, labelW - 1), VGA.BLUE, rowBg);
        }
        buf.text(
          contentX + 1 + labelW + 1,
          rY,
          txt.slice(0, Math.max(1, contentW - labelW - 7)),
          textFg,
          rowBg
        );
        if (dl.provenance) {
          const pStr = provenanceShort(dl.provenance);
          buf.text(contentX + contentW - 4, rY, pStr, provenanceFg(dl.provenance), VGA.BLACK);
        }
        continue;
      }

      // kv or jump row: Label | Value | Secondary units | [R]/[D]/[P]
      const lblFg = dl.kind === 'jump' ? (isSelectedRow ? VGA.BLUE : VGA.BLUE) : VGA.BLACK;
      buf.text(contentX + 1, rY, dl.label.slice(0, labelW), lblFg, rowBg);

      const valFg: VgaColor =
        dl.fgOverride ?? (dl.kind === 'jump' ? VGA.BLUE : VGA.BLACK);
      const tagReserve = dl.provenance ? 5 : 1;
      const valMaxW = dl.compare
        ? Math.max(10, cmpColStart - labelW - 2)
        : Math.max(10, contentW - labelW - 2 - tagReserve);
      buf.text(contentX + 1 + labelW + 1, rY, dl.value.slice(0, valMaxW), valFg, rowBg);

      if (dl.compare && cmpColStart + 6 < contentW - tagReserve) {
        const cmpAvail = contentW - tagReserve - cmpColStart;
        buf.text(contentX + cmpColStart, rY, dl.compare.slice(0, cmpAvail), VGA.DARK_GRAY, rowBg);
      }

      if (dl.provenance) {
        const pStr = provenanceShort(dl.provenance);
        buf.text(contentX + contentW - 4, rY, pStr, provenanceFg(dl.provenance), VGA.BLACK);
      }
    }

    // Scrollbar on far right when content > contentH (black arrow caps, white track, thumb)
    if (this.maxScroll > 0 && contentH >= 3) {
      const trackTop = contentY + 1;
      const trackH = Math.max(1, contentH - 2);
      const ratioVisible = Math.min(1, contentH / Math.max(1, this.displayLines.length));
      const thumbH = Math.max(1, Math.round(trackH * ratioVisible));
      const usableTrack = Math.max(1, trackH - thumbH);
      const thumbOffset = Math.round((this.scrollOffset / Math.max(1, this.maxScroll)) * usableTrack);
      const thumbY = trackTop + Math.min(trackH - thumbH, thumbOffset);

      this.geom.trackTop = trackTop;
      this.geom.trackH = trackH;
      this.geom.thumbY = thumbY;
      this.geom.thumbH = thumbH;

      // Black arrow end caps on white/light cap background
      buf.put(scrollCol, contentY, '↑', VGA.BLACK, VGA.WHITE);
      buf.put(scrollCol, contentY + contentH - 1, '↓', VGA.BLACK, VGA.WHITE);
      for (let r = trackTop; r < trackTop + trackH; r++) {
        if (r >= thumbY && r < thumbY + thumbH) {
          buf.put(scrollCol, r, '█', VGA.BLACK, VGA.WHITE);
        } else {
          buf.put(scrollCol, r, ' ', VGA.BLACK, VGA.WHITE);
        }
      }
    }

    // 8. Blue contextual explanation bar with light-gray text
    buf.fill(winX + 2, msgY, winW - 4, 1, ' ', VGA.LIGHT_GRAY, VGA.BLUE);
    const msgText = this.getActiveMessageLine();
    buf.text(winX + 3, msgY, msgText.slice(0, winW - 6), VGA.LIGHT_GRAY, VGA.BLUE, winW - 6);

    // 9. Bottom EDIT.COM buttons ([Export], [Freeze], [Close]) with red hotkey & half-block shadow
    for (const b of buttons) {
      const isFocusedBtn = this.focusPane === 'buttons' && this.activeButton === b.id;
      this.drawButton(buf, b.x, b.y, b.w, b.label, b.hotkeyIdx, isFocusedBtn);
    }

    // 10. F1 Help popup if open
    if (this.showHelp) {
      this.renderHelpPopup(buf);
    }

    // 11. Text-mode block mouse cursor (invert fg/bg at pointer cell)
    if (this.pointerCell) {
      const { col, row } = this.pointerCell;
      if (col >= 0 && col < cols && row >= 0 && row < rows) {
        const idx = row * cols + col;
        const curFg = buf.fgs[idx] as VgaColor;
        const curBg = buf.bgs[idx] as VgaColor;
        const curCh = buf.chars[idx] || ' ';
        buf.put(col, row, curCh, curBg === curFg ? VGA.BLACK : curBg, curFg);
      }
    }
  }

  private drawButton(
    buf: AsciiCellBuffer,
    col: number,
    row: number,
    w: number,
    label: string,
    hotkeyIdx: number,
    isDefaultOrFocused: boolean
  ): void {
    buf.fill(col, row, w, 1, ' ', VGA.BLACK, VGA.WHITE);
    const textStart = col + Math.floor((w - label.length) / 2);
    for (let i = 0; i < label.length; i++) {
      const fg: VgaColor = i === hotkeyIdx ? VGA.RED : VGA.BLACK;
      buf.put(textStart + i, row, label[i]!, fg, VGA.WHITE);
    }
    if (isDefaultOrFocused) {
      buf.put(col, row, '►', VGA.BLACK, VGA.WHITE);
      buf.put(col + w - 1, row, '◄', VGA.BLACK, VGA.WHITE);
    }
    // Black half-block shadow (▄ on right, ▀ across bottom +1)
    buf.put(col + w, row, '▄', VGA.BLACK, VGA.LIGHT_GRAY);
    for (let c = col + 1; c <= col + w; c++) {
      buf.put(c, row + 1, '▀', VGA.BLACK, VGA.LIGHT_GRAY);
    }
  }

  private getActiveMessageLine(): string {
    if (this.messageBannerOverride) return this.messageBannerOverride;
    const sec = this.sections[this.activeSectionIdx];
    if (!sec) return '';
    const idx = this.hoveredContentRowIdx >= 0 ? this.hoveredContentRowIdx : this.selectedContentRowIdx;
    const row = sec.rows[idx];
    if (row && row.hint) return row.hint;
    if (this.focusPane === 'buttons') {
      if (this.activeButton === 'export') return 'Export complete scientific report to a fixed-width .txt file';
      if (this.activeButton === 'freeze') return 'Freeze or resume live 5 Hz telemetry updates [P]';
      return 'Close MORE INFO window and return to live map [Esc]';
    }
    return 'Select section on left or hover/select a field to view its astronomical definition';
  }

  private renderHelpPopup(buf: AsciiCellBuffer): void {
    const hw = Math.min(68, buf.cols - 8);
    const hh = 15;
    const hx = Math.floor((buf.cols - hw) / 2);
    const hy = Math.floor((buf.rows - hh) / 2);

    buf.fill(hx + 2, hy + 1, hw, hh, ' ', VGA.BLACK, VGA.BLACK);
    buf.fill(hx, hy + 1, hw, hh - 1, ' ', VGA.BLACK, VGA.LIGHT_GRAY);
    buf.box(hx, hy + 1, hw, hh - 1, { fg: VGA.BLACK, bg: VGA.LIGHT_GRAY });
    buf.fill(hx, hy, hw, 1, ' ', VGA.BLACK, VGA.WHITE);
    const hdr = 'MORE INFO - KEYBOARD & MOUSE HELP';
    buf.text(hx + Math.floor((hw - hdr.length) / 2), hy, hdr, VGA.BLACK, VGA.WHITE);

    const lines = [
      'Tab / Shift+Tab   Cycle focus: Sections -> Content -> Buttons',
      'Up / Down         Switch section or move content row cursor',
      'PgUp/PgDn/Home/End Scroll content page or jump to top/bottom',
      'Section Hotkeys   Press highlighted white letter to jump',
      'Enter / DblClick  Inspect selected child in SYSTEM / MOONS',
      'P                 Freeze/Unfreeze live updates (sim runs)',
      'E                 Export scientific data table to .txt file',
      'I / Esc           Close Scientific Data window',
      'Mouse             Click sections/buttons, wheel or drag thumb',
    ];
    lines.forEach((l, i) => {
      buf.text(hx + 2, hy + 2 + i, l.slice(0, hw - 4), VGA.BLACK, VGA.LIGHT_GRAY);
    });
    const closeMsg = 'Press [Esc], [Enter], or click anywhere to close help';
    buf.text(hx + Math.floor((hw - closeMsg.length) / 2), hy + hh - 2, closeMsg, VGA.BLUE, VGA.LIGHT_GRAY);
  }

  public buildExportText(daysSinceJ2000: number): string {
    if (!this.target) return '';
    // Ensure latest snapshot at effective time
    this.refreshLiveValuesNow({
      ...this.lastCtx,
      daysSinceJ2000,
    });

    const { name, typeLabel } = getTargetTitleParts(this.target);
    const utc = formatUtcFromJ2000Days(daysSinceJ2000);
    const out: string[] = [];
    const rule = '='.repeat(88);
    out.push(rule);
    out.push(`ASCII GALAXY - SCIENTIFIC DATA EXPORT`);
    out.push(`Object: ${name} (${typeLabel})    Simulation UTC: ${utc} (J2000 ${daysSinceJ2000 >= 0 ? '+' : ''}${daysSinceJ2000.toFixed(4)} d)`);
    out.push(`Provenance Key: [R]=REAL catalog  [D]=DERIVED from physics  [P]=PROC procedural`);
    out.push(rule);
    out.push('');

    for (const sec of this.sections) {
      out.push(`[ ${sec.title} ]`);
      out.push('-'.repeat(88));
      for (const row of sec.rows) {
        if (row.kind === 'heading') {
          out.push(`  -- ${row.label} --`);
        } else if (row.kind === 'text') {
          const prov = row.provenance ? ` ${provenanceShort(row.provenance)}` : '';
          const hdr = row.label ? `${row.label}: ` : '';
          const wrapped = wordWrapLines(`${hdr}${row.value}${prov}`, 84);
          for (const wl of wrapped) out.push(`  ${wl}`);
        } else {
          const lbl = row.label.padEnd(23, ' ');
          const val = row.value.padEnd(28, ' ');
          const cmp = row.compare ? row.compare.padEnd(28, ' ') : ''.padEnd(28, ' ');
          const prov = row.provenance ? provenanceShort(row.provenance) : '';
          out.push(`  ${lbl} ${val} ${cmp} ${prov}`.trimEnd());
        }
      }
      out.push('');
    }
    return out.join('\n');
  }
}

// ============================================================================
// SECTION BUILDERS PER OBJECT TYPE
// ============================================================================

function makeSection(id: string, title: string, usedHotkeys: Set<string>, rows: InfoRowItem[]): InfoSection {
  // Choose an unused hotkey letter from title (never E, P, or I)
  const forbidden = new Set(['E', 'P', 'I']);
  let hotkey = '';
  let hotkeyIdx = 0;
  for (let i = 0; i < title.length; i++) {
    const ch = title[i]!.toUpperCase();
    if (ch >= 'A' && ch <= 'Z' && !forbidden.has(ch) && !usedHotkeys.has(ch)) {
      hotkey = ch;
      hotkeyIdx = i;
      break;
    }
  }
  if (!hotkey) {
    // Fallback to any letter in A..Z
    for (let code = 65; code <= 90; code++) {
      const ch = String.fromCharCode(code);
      if (!forbidden.has(ch) && !usedHotkeys.has(ch)) {
        hotkey = ch;
        hotkeyIdx = 0;
        break;
      }
    }
  }
  usedHotkeys.add(hotkey);
  return { id, title, hotkey, hotkeyIdx, rows };
}

function buildSectionsForTarget(target: SelectionTarget, ctx: LiveDataCtx): InfoSection[] {
  const cat = classifySelectionCategory(target);
  switch (cat) {
    case 'star':
      return buildStarSections((target as { type: 'star'; star: StarRecord }).star, ctx);
    case 'blackhole':
      return buildBlackHoleSections((target as { type: 'star'; star: StarRecord }).star, ctx);
    case 'companion': {
      const t = target as { type: 'companion'; star: StarRecord; companion: CompanionStarSpec };
      return buildCompanionSections(t.star, t.companion, ctx);
    }
    case 'planet': {
      const t = target as { type: 'planet'; star: StarRecord; planet: PlanetRecord };
      return buildPlanetSections(t.star, t.planet, ctx);
    }
    case 'minor': {
      const t = target as { type: 'planet'; star: StarRecord; planet: PlanetRecord };
      return buildMinorBodySections(t.star, t.planet, ctx);
    }
    case 'moon': {
      const t = target as { type: 'moon'; star: StarRecord; planet: PlanetRecord; moon: MoonRecord };
      return buildMoonSections(t.star, t.planet, t.moon, ctx);
    }
    case 'region':
      return buildRegionSections((target as { type: 'region'; region: import('./types').RegionFeature }).region);
  }
}

function kvRow(
  id: string,
  label: string,
  value: string,
  compare: string,
  provenance: ProvenanceTag,
  hint: string,
  liveUpdate?: InfoRowItem['liveUpdate'],
  fgOverride?: VgaColor
): InfoRowItem {
  return { id, kind: 'kv', label, value, compare, provenance, hint, liveUpdate, fgOverride };
}

function headingRow(id: string, label: string): InfoRowItem {
  return { id, kind: 'heading', label, value: '', compare: '', hint: '' };
}

function textRow(id: string, label: string, value: string, provenance: ProvenanceTag | undefined, hint: string, fgOverride?: VgaColor): InfoRowItem {
  return { id, kind: 'text', label, value, compare: '', provenance, hint, fgOverride };
}

function computeStarActivityEstimate(s: StarRecord): { level: string; provenance: ProvenanceTag } {
  if (s.id === 'star_sol') {
    return { level: 'Moderate solar cycle (~11 yr Schwabe magnetic cycle)', provenance: 'REAL' };
  }
  if (s.spectralLetter === 'PSR') {
    return { level: 'Extreme magnetosphere (pulsar spin-down ~10^8-10^12 G)', provenance: 'REAL' };
  }
  if (s.spectralLetter === 'M' && (s.rotationPeriodDays ?? 99) < 30) {
    return { level: 'High chromospheric / X-ray flare activity (young/rapid M-dwarf)', provenance: 'DERIVED' };
  }
  if (s.teffK != null) {
    if (s.teffK < 4000) return { level: 'Convective envelope dynamo, frequent stellar spots/flares', provenance: 'DERIVED' };
    if (s.teffK < 6500) return { level: 'Solar-like convective magnetic dynamo & coronal winds', provenance: 'DERIVED' };
    return { level: 'Radiative envelope, weak dynamo / fast line-driven wind', provenance: 'DERIVED' };
  }
  return { level: '-', provenance: s.provenance };
}

function buildStarSections(s: StarRecord, ctx: LiveDataCtx): InfoSection[] {
  const used = new Set<string>();
  const pTag = s.provenance;
  const provDesc = provenanceBadge(pTag, s.approx);
  const planets = s.planets ?? [];
  const starMass = s.massKg ?? SOLAR_MASS_KG;
  const lumSol = s.luminosityW != null ? s.luminosityW / SOLAR_LUM_W : null;

  // 1. OVERVIEW
  const overviewRows: InfoRowItem[] = [
    headingRow('h_id', 'IDENTIFICATION & SUMMARY'),
    kvRow('name', 'Primary Name', s.name, '', pTag, 'Common catalog or proper astronomical name'),
    kvRow('desig', 'Designations', s.designations.length > 0 ? s.designations.join(', ') : '-', '', pTag, 'Cross-referenced astronomical catalog identifiers (HIP, HD, Gliese, Gaia)'),
    kvRow('type', 'Object Type', 'Star', s.multiplicity > 1 ? `Multiplicity ${s.multiplicity}` : 'Single star', pTag, 'Self-luminous plasma sphere sustained by gravitational hydrostatic equilibrium'),
    kvRow('spec', 'Spectral Class', s.spectralType || '-', `Lum class ${s.luminosityClass || '-'}`, pTag, 'Morgan-Keenan spectral type and luminosity class (e.g. G2V main-sequence)'),
    kvRow('prov', 'Provenance', provDesc, pTag === 'REAL' ? 'Catalog observation' : 'Procedural seed', pTag, 'REAL = embedded catalog; DERIVED = calculated from physical laws; PROC = procedural'),
    headingRow('h_desc', 'ASTRONOMICAL NOTES'),
    textRow(
      'desc',
      'Description',
      s.specialNote ?? `${s.name} is a ${s.spectralType} (${s.stage}) stellar system located ${formatDistancePcLyAu(toGalacticLB(s.xLy, s.yLy, s.zLy).distFromSolLy)} from Sol.`,
      pTag,
      'Summary of stellar classification, notable characteristics, and catalog notes'
    ),
  ];

  // 2. PHYSICAL
  const grav = s.massKg && s.radiusM && s.radiusM > 0 ? (G_CONST * s.massKg) / (s.radiusM * s.radiusM) : null;
  const vEsc = s.massKg && s.radiusM && s.radiusM > 0 ? Math.sqrt((2 * G_CONST * s.massKg) / s.radiusM) : null;
  const vol = s.radiusM ? (4 / 3) * PI * Math.pow(s.radiusM, 3) : null;
  const dens = s.massKg && vol ? s.massKg / vol : null;
  const activity = computeStarActivityEstimate(s);
  const physicalRows: InfoRowItem[] = [
    headingRow('h_phys', 'BULK STELLAR PARAMETERS'),
    kvRow(
      'mass',
      'Mass',
      s.massKg != null ? formatSci(s.massKg, 'kg', 3) : '-',
      s.massKg != null ? formatStarCompareMass(s.massKg) : '-',
      pTag,
      'Total stellar mass measured dynamically or via mass-luminosity relations'
    ),
    kvRow(
      'rad',
      'Radius',
      s.radiusM != null ? `${formatSci(s.radiusM / 1000, 'km', 3)}` : '-',
      s.radiusM != null ? `${(s.radiusM / SOLAR_RADIUS_M).toFixed(3)} R_Sun` : '-',
      pTag,
      'Photospheric radius at optical depth tau = 2/3 compared to Solar radius (695,700 km)'
    ),
    kvRow(
      'lum',
      'Luminosity (Bol)',
      s.luminosityW != null ? formatSci(s.luminosityW, 'W', 3) : '-',
      lumSol != null ? `${formatSci(lumSol, 'L_Sun', 3)}` : '-',
      pTag,
      'Total bolometric electromagnetic power radiated across all wavelengths'
    ),
    kvRow(
      'teff',
      'Effective Temp Teff',
      s.teffK != null ? `${Math.round(s.teffK).toLocaleString()} K` : '-',
      s.teffK != null ? `${Math.round(s.teffK - 273.15).toLocaleString()} C (${(s.teffK / 5772).toFixed(2)}x Sun)` : '-',
      pTag,
      'Stefan-Boltzmann blackbody temperature matching the star flux per unit area'
    ),
    kvRow(
      'grav',
      'Surface Gravity (g)',
      grav != null ? formatSci(grav, 'm/s2', 2) : '-',
      grav != null ? `log g = ${Math.log10(grav * 100).toFixed(2)} (cgs)` : '-',
      'DERIVED',
      'Photospheric gravitational acceleration GM/R^2 and spectroscopic log(g) in CGS'
    ),
    kvRow(
      'vesc',
      'Escape Velocity',
      vEsc != null ? `${(vEsc / 1000).toFixed(1)} km/s` : '-',
      vEsc != null ? `${(vEsc / 617_700).toFixed(2)}x Sol` : '-',
      'DERIVED',
      'Minimum velocity needed at the photosphere to escape the star gravity well'
    ),
    kvRow(
      'dens',
      'Mean Density',
      dens != null ? `${(dens / 1000).toFixed(3)} g/cm3` : '-',
      dens != null ? `${(dens / 1408).toFixed(2)}x Sun` : '-',
      'DERIVED',
      'Average interior mass density (Solar mean density is 1.408 g/cm3)'
    ),
    kvRow(
      'rot',
      'Rotation Period',
      s.rotationPeriodDays != null ? `${s.rotationPeriodDays.toFixed(2)} d` : '-',
      s.rotationPeriodDays != null && s.radiusM ? `v_eq ~ ${((2 * PI * s.radiusM) / (s.rotationPeriodDays * DAY_SEC) / 1000).toFixed(1)} km/s` : '-',
      pTag,
      'Mean sidereal rotation period; differential rotation varies with latitude'
    ),
    textRow(
      'magact',
      'Magnetic Activity',
      activity.level,
      activity.provenance,
      'Estimated coronal & magnetic dynamo activity inferred from spectral type and rotation'
    ),
  ];

  // 3. MAGNITUDES AND SPECTRUM
  const peakNm = s.teffK && s.teffK > 0 ? (2.897771955e6 / s.teffK) : null;
  const magRows: InfoRowItem[] = [
    headingRow('h_mag', 'PHOTOMETRY & BLACKBODY SPECTRUM'),
    kvRow(
      'absmag',
      'Absolute Mag (Mv)',
      s.absMag != null ? s.absMag.toFixed(2) : '-',
      'At 10 parsecs',
      pTag,
      'Apparent visual magnitude the star would have at a standard distance of 10 pc (32.6 ly)'
    ),
    kvRow(
      'appmag',
      'Apparent Mag (V)',
      s.appMag != null ? s.appMag.toFixed(2) : '-',
      s.appMag != null ? (s.appMag <= 6.5 ? 'Naked-eye visible' : 'Telescopic') : '-',
      pTag,
      'Brightness as seen from Earth in the V-band (limit ~6.5 mag for unaided dark-sky eye)'
    ),
    kvRow(
      'wien',
      'Wien Peak Wavelength',
      peakNm != null ? `${peakNm.toFixed(0)} nm` : '-',
      peakNm != null ? (peakNm < 380 ? 'Ultraviolet' : peakNm <= 750 ? 'Visible' : 'Infrared') : '-',
      'DERIVED',
      'Blackbody spectral peak wavelength lambda_max = b / Teff via Wien displacement law'
    ),
    kvRow(
      'surf_flux',
      'Surface Flux',
      s.teffK != null ? formatSci(STEFAN_BOLTZMANN * Math.pow(s.teffK, 4), 'W/m2', 2) : '-',
      s.teffK != null ? `${Math.pow(s.teffK / 5772, 4).toFixed(2)}x Sun` : '-',
      'DERIVED',
      'Total radiative flux emitted per square meter of photosphere (sigma * Teff^4)'
    ),
  ];

  // 4. COMPOSITION
  const compRows: InfoRowItem[] = [
    headingRow('h_comp', 'CHEMICAL ABUNDANCE & METALLICITY'),
    kvRow(
      'comp_h',
      'Hydrogen (X)',
      s.composition ? `${s.composition.h.toFixed(1)}%` : '-',
      'Mass fraction',
      pTag,
      'Primordial hydrogen fuel fraction in the stellar envelope'
    ),
    kvRow(
      'comp_he',
      'Helium (Y)',
      s.composition ? `${s.composition.he.toFixed(1)}%` : '-',
      'Mass fraction',
      pTag,
      'Helium mass fraction from Big Bang nucleosynthesis plus core fusion'
    ),
    kvRow(
      'comp_z',
      'Heavy Elements (Z)',
      s.composition ? `${s.composition.metals.toFixed(2)}%` : '-',
      'Astronomical metals',
      pTag,
      'Elements heavier than helium (C, N, O, Fe, Si); drives rocky planet formation'
    ),
    kvRow(
      'feh',
      'Metallicity [Fe/H]',
      s.metallicityFeH != null ? `${s.metallicityFeH >= 0 ? '+' : ''}${s.metallicityFeH.toFixed(2)} dex` : '-',
      s.metallicityFeH != null ? `${Math.pow(10, s.metallicityFeH).toFixed(2)}x Solar Fe/H` : '-',
      pTag,
      'Logarithmic iron-to-hydrogen abundance ratio relative to Sol ([Fe/H] = 0.00)'
    ),
  ];
  if (s.composition?.notes) {
    compRows.push(textRow('comp_notes', 'Abundance Notes', s.composition.notes, pTag, 'Additional spectroscopic abundance notes'));
  }

  // 5. AGE AND EVOLUTION
  const lifeGyr = s.massKg && !s.isSgrAStar ? 10 * Math.pow(Math.max(0.08, s.massKg / SOLAR_MASS_KG), -2.5) : null;
  const remGyr = lifeGyr != null && s.ageGyr != null ? Math.max(0, lifeGyr - s.ageGyr) : null;
  const ageRows: InfoRowItem[] = [
    headingRow('h_age', 'STELLAR CHRONOLOGY & LIFECYCLE'),
    kvRow(
      'stage',
      'Evolutionary Stage',
      s.stage || '-',
      '',
      pTag,
      'Current phase on the Hertzsprung-Russell diagram (Main Sequence, Giant, WD, etc.)'
    ),
    kvRow(
      'age',
      'Estimated Age',
      s.ageGyr != null ? `${s.ageGyr.toFixed(2)} Gyr` : '-',
      s.ageGyr != null ? `${(s.ageGyr / 4.6).toFixed(2)}x Sol age` : '-',
      pTag,
      'Stellar age from isochrone fitting, gyrochronology, or cluster membership'
    ),
    kvRow(
      'ms_life',
      'Main-Sequence Lifespan',
      lifeGyr != null ? (lifeGyr > 1000 ? `${lifeGyr.toExponential(2)} Gyr` : `${lifeGyr.toFixed(2)} Gyr`) : '-',
      '~10 Gyr * (M/Mo)^-2.5',
      'DERIVED',
      'Approximate hydrogen-burning lifetime scaled from stellar mass'
    ),
    kvRow(
      'ms_rem',
      'Remaining MS Fuel',
      remGyr != null && s.stage === 'Main Sequence' ? (remGyr > 1000 ? `${remGyr.toExponential(2)} Gyr` : `${remGyr.toFixed(2)} Gyr`) : '-',
      remGyr != null && lifeGyr ? `${((remGyr / lifeGyr) * 100).toFixed(1)}% left` : '-',
      'DERIVED',
      'Estimated remaining core hydrogen fusion duration before subgiant turnoff'
    ),
  ];

  // 6. POSITION AND MOTION (LIVE 5 Hz)
  const computePosCtx = (days: number) => {
    const ev = evolveGalacticStarPosition(s, days);
    const lb = toGalacticLB(ev.xLy, ev.yLy, ev.zLy);
    const spd = Math.hypot(ev.vxKms, ev.vyKms, ev.vzKms);
    return { ev, lb, spd };
  };
  const initPos = computePosCtx(ctx.daysSinceJ2000);
  const posRows: InfoRowItem[] = [
    headingRow('h_pos', 'GALACTIC COORDINATES & KINEMATICS (LIVE)'),
    kvRow(
      'dist_sol',
      'Distance from Sol',
      formatDistancePcLyAu(initPos.lb.distFromSolLy),
      `Parallax ${initPos.lb.distFromSolLy > 0.01 ? (3261.56 / initPos.lb.distFromSolLy).toFixed(2) + ' mas' : '-'}`,
      pTag,
      '3D Euclidean distance from the Solar System barycenter in light-years & parsecs',
      (lCtx) => {
        const p = computePosCtx(lCtx.daysSinceJ2000);
        return {
          value: formatDistancePcLyAu(p.lb.distFromSolLy),
          compare: p.lb.distFromSolLy > 0.01 ? `Parallax ${(3261.56 / p.lb.distFromSolLy).toFixed(2)} mas` : '-',
        };
      }
    ),
    kvRow(
      'dist_gc',
      'Galactocentric Radius',
      `${initPos.lb.distFromCoreLy.toFixed(1)} ly`,
      `${(initPos.lb.distFromCoreLy / 3261.56).toFixed(2)} kpc`,
      'DERIVED',
      'Distance from Sagittarius A* at the Milky Way dynamical center',
      (lCtx) => {
        const p = computePosCtx(lCtx.daysSinceJ2000);
        return {
          value: `${p.lb.distFromCoreLy.toFixed(1)} ly`,
          compare: `${(p.lb.distFromCoreLy / 3261.56).toFixed(2)} kpc`,
        };
      }
    ),
    kvRow(
      'gal_lb',
      'Galactic Long / Lat (l,b)',
      `${initPos.lb.lDeg.toFixed(2)} deg, ${initPos.lb.bDeg.toFixed(2)} deg`,
      `Z = ${initPos.ev.zLy >= 0 ? '+' : ''}${initPos.ev.zLy.toFixed(1)} ly`,
      pTag,
      'Galactic longitude (l=0 toward core) and latitude (b) plus height Z above galactic plane',
      (lCtx) => {
        const p = computePosCtx(lCtx.daysSinceJ2000);
        return {
          value: `${p.lb.lDeg.toFixed(2)} deg, ${p.lb.bDeg.toFixed(2)} deg`,
          compare: `Z = ${p.ev.zLy >= 0 ? '+' : ''}${p.ev.zLy.toFixed(1)} ly`,
        };
      }
    ),
    kvRow(
      'gal_xyz',
      'Galactic XYZ (ly)',
      `${initPos.ev.xLy.toFixed(1)}, ${initPos.ev.yLy.toFixed(1)}, ${initPos.ev.zLy.toFixed(1)}`,
      'Origin = Sgr A*',
      'DERIVED',
      'Galactocentric Cartesian coordinates in light-years (+X toward Sol/Anti-GC, +Y rotation)',
      (lCtx) => {
        const p = computePosCtx(lCtx.daysSinceJ2000);
        return { value: `${p.ev.xLy.toFixed(1)}, ${p.ev.yLy.toFixed(1)}, ${p.ev.zLy.toFixed(1)}` };
      }
    ),
    kvRow(
      'gal_vel',
      'Galactic Velocity',
      `${initPos.spd.toFixed(1)} km/s`,
      `(${initPos.ev.vxKms.toFixed(0)}, ${initPos.ev.vyKms.toFixed(0)}, ${initPos.ev.vzKms.toFixed(0)}) km/s`,
      pTag,
      'Total galactocentric 3D space velocity vector in the rotating Milky Way potential',
      (lCtx) => {
        const p = computePosCtx(lCtx.daysSinceJ2000);
        return {
          value: `${p.spd.toFixed(1)} km/s`,
          compare: `(${p.ev.vxKms.toFixed(0)}, ${p.ev.vyKms.toFixed(0)}, ${p.ev.vzKms.toFixed(0)}) km/s`,
        };
      }
    ),
    kvRow(
      'pm_rv',
      'Proper Motion & RV',
      s.pmRaMasYr != null || s.pmDecMasYr != null
        ? `${s.pmRaMasYr?.toFixed(1) ?? '-'} / ${s.pmDecMasYr?.toFixed(1) ?? '-'} mas/yr`
        : '-',
      s.rvKms != null ? `RV ${s.rvKms >= 0 ? '+' : ''}${s.rvKms.toFixed(1)} km/s` : 'RV -',
      pTag,
      'Angular sky drift (mas/yr in RA, Dec) and heliocentric radial velocity (km/s)'
    ),
  ];

  // 7. HABITABILITY
  const hzIn = lumSol != null ? 0.95 * Math.sqrt(Math.max(1e-6, lumSol)) : null;
  const hzOut = lumSol != null ? 1.37 * Math.sqrt(Math.max(1e-6, lumSol)) : null;
  const frostAu = lumSol != null ? 2.7 * Math.sqrt(Math.max(1e-6, lumSol)) : null;
  const hzPlanets =
    hzIn != null && hzOut != null
      ? planets.filter((p) => {
          const aAu = p.orbit.aM / AU_M;
          return aAu >= hzIn && aAu <= hzOut;
        })
      : [];
  const habRows: InfoRowItem[] = [
    headingRow('h_hab', 'CIRCUMSTELLAR HABITABILITY ZONES'),
    kvRow(
      'hz',
      'Conservative HZ',
      hzIn != null && hzOut != null ? `${hzIn.toFixed(3)} - ${hzOut.toFixed(3)} AU` : '-',
      'Liquid water zone',
      'DERIVED',
      'Kopparapu conservative orbital band where liquid surface water can persist on a terrestrial planet'
    ),
    kvRow(
      'frost',
      'Water Frost Line',
      frostAu != null ? `${frostAu.toFixed(2)} AU` : '-',
      '~170 K nebula boundary',
      'DERIVED',
      'Protoplanetary disk radius beyond which water ice condenses into solid planetesimals'
    ),
    kvRow(
      'hz_count',
      'Planets in HZ',
      String(hzPlanets.length),
      hzPlanets.length > 0 ? hzPlanets.map((p) => p.name).join(', ') : 'None modeled',
      'DERIVED',
      'Count of known or procedural orbiting worlds whose semi-major axis lies within the HZ'
    ),
  ];

  // 8. SYSTEM (interactive Enter jumps to planet!)
  const sysRows: InfoRowItem[] = [
    headingRow('h_sys', 'SYSTEM ARCHITECTURE & ORBITING BODIES [ENTER = INSPECT]'),
    kvRow('mult', 'Multiplicity', `${s.multiplicity} stellar component${s.multiplicity > 1 ? 's' : ''}`, '', pTag, 'Number of gravitationally bound stars in this system'),
  ];
  if (s.companions && s.companions.length > 0) {
    for (const c of s.companions) {
      const cPeriod = orbitalPeriodSeconds(c.orbit.aM, starMass, c.massKg ?? 0);
      sysRows.push(
        kvRow(
          `comp_${c.id}`,
          `Companion ${c.name}`,
          `${c.spectralType} | a=${(c.orbit.aM / AU_M).toFixed(2)} AU`,
          `P=${formatTimeDurationSec(cPeriod)}`,
          c.provenance,
          'Gravitationally bound companion star in binary/multiple orbit'
        )
      );
    }
  }
  if (planets.length === 0) {
    sysRows.push(textRow('no_pl', 'Orbiting Bodies', 'No planetary companions currently populated for this star.', pTag, 'Zoom into system scale or browse another star'));
  } else {
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i]!;
      const pPer = orbitalPeriodSeconds(p.orbit.aM, starMass, p.massKg ?? 0);
      const jumpRow: InfoRowItem = {
        id: `sys_pl_${p.id}`,
        kind: 'jump',
        label: `► ${String(i + 1).padStart(2, ' ')}. ${p.name}`,
        value: `${p.kind} | ${(p.orbit.aM / AU_M).toFixed(p.orbit.aM < 0.5 * AU_M ? 3 : 2)} AU`,
        compare: `${formatPlanetCompare(p.massKg, p.radiusM)} | P=${formatTimeDurationSec(pPer)}`,
        provenance: p.provenance,
        hint: `Press [Enter] or double-click to inspect ${p.name} (${p.moons.length} modeled moons)`,
        jumpTarget: { type: 'planet', star: s, planet: p },
      };
      sysRows.push(jumpRow);
    }
  }
  if (s.belts && s.belts.length > 0) {
    sysRows.push(headingRow('h_belts', 'MINOR BELTS & DEBRIS RESERVOIRS'));
    for (const b of s.belts) {
      sysRows.push(kvRow(`belt_${b.id}`, b.name, `${b.innerAu.toFixed(1)} - ${b.outerAu.toFixed(1)} AU`, b.composition, b.provenance, 'Minor planet / icy planetesimal reservoir orbiting the host star'));
    }
  }
  if (ctx.nbody && ctx.nbody.active && ctx.nbody.starId === s.id) {
    sysRows.push(headingRow('h_nbody', 'N-BODY SYMPLECTIC INTEGRATOR'));
    sysRows.push(
      kvRow(
        'nbody_stat',
        'Integrator State',
        `ACTIVE (${ctx.nbody.bodies.length} bodies)`,
        `${ctx.nbody.stepCount} steps`,
        'DERIVED',
        'Velocity-Verlet N-body gravitational simulation overriding Keplerian rails',
        (lCtx) => ({
          value: lCtx.nbody?.active ? `ACTIVE (${lCtx.nbody.bodies.length} bodies)` : 'INACTIVE',
          compare: lCtx.nbody ? `${lCtx.nbody.stepCount} steps | dE ${(lCtx.nbody.energyDriftRel * 100).toExponential(1)}%` : '-',
        })
      )
    );
  }

  // 9. SOURCES
  const sourceRows = buildSourcesRows(pTag, s.designations, false);

  return [
    makeSection('overview', 'OVERVIEW', used, overviewRows),
    makeSection('physical', 'PHYSICAL', used, physicalRows),
    makeSection('magnitudes', 'MAGNITUDES & SPECTRUM', used, magRows),
    makeSection('composition', 'COMPOSITION', used, compRows),
    makeSection('age', 'AGE AND EVOLUTION', used, ageRows),
    makeSection('position', 'POSITION AND MOTION', used, posRows),
    makeSection('habitability', 'HABITABILITY', used, habRows),
    makeSection('system', 'SYSTEM', used, sysRows),
    makeSection('sources', 'SOURCES', used, sourceRows),
  ];
}

function buildBlackHoleSections(s: StarRecord, ctx: LiveDataCtx): InfoSection[] {
  const used = new Set<string>();
  const pTag = s.provenance;
  const bhKind = getBlackHoleKind(s);
  const accreting = isBlackHoleAccreting(s);
  const inclDeg = s.discInclinationDeg ?? BLACK_HOLE_CONFIG.defaultInclinationDeg;

  const massKg = s.massKg ?? 10 * SOLAR_MASS_KG;
  const massSol = massKg / SOLAR_MASS_KG;
  const rsM = s.radiusM ?? (2 * G_CONST * massKg) / (C_LIGHT_SEC_M * C_LIGHT_SEC_M);
  const rPhotonM = 1.5 * rsM;
  const rIscoM = 3.0 * rsM;
  const bShadowM = Math.sqrt(6.75) * rsM; // sqrt(27)/2 * Rs ~ 2.598 Rs
  const horizonAreaM2 = 4 * PI * rsM * rsM;
  const bhVolM3 = (4 / 3) * PI * Math.pow(rsM, 3);
  const meanDensKgM3 = massKg / Math.max(1e-30, bhVolM3);

  // Hawking & Bekenstein-Hawking constants (exact SI)
  const HBAR = 1.054571817e-34;
  const KB = 1.380649e-23;
  const tHawkingK = (HBAR * Math.pow(C_LIGHT_SEC_M, 3)) / (8 * PI * G_CONST * massKg * KB);
  const entropyRatio = (horizonAreaM2 * Math.pow(C_LIGHT_SEC_M, 3)) / (4 * HBAR * G_CONST);
  const entropyJK = entropyRatio * KB;
  const evapSec = (5120 * PI * G_CONST * G_CONST * Math.pow(massKg, 3)) / (HBAR * Math.pow(C_LIGHT_SEC_M, 4));
  const evapYr = evapSec / JULIAN_YEAR_SEC;

  const initLb = toGalacticLB(s.xLy, s.yLy, s.zLy);
  const distM = Math.max(1, initLb.distFromSolLy * LY_M);
  const shadowAngularUas = ((2 * bShadowM) / distM) * RAD_TO_DEG * 3600 * 1e6;
  // Einstein ring for distant source at D_LS = D_L => D_S = 2 D_L -> theta_E = sqrt(Rs / D_L)
  const einsteinRad = Math.sqrt(rsM / distM);
  const einsteinArcsec = einsteinRad * RAD_TO_DEG * 3600;
  const einsteinPhysM = einsteinRad * distM; // = sqrt(Rs * distM)

  const lEddW = 1.26e31 * massSol;
  const comps = s.companions ?? [];

  // 1. OVERVIEW
  const kindFull =
    bhKind === 'SMBH'
      ? 'Supermassive Black Hole (SMBH)'
      : bhKind === 'IMBH'
        ? 'Intermediate-Mass Black Hole (IMBH)'
        : 'Stellar-Mass Black Hole (stellar BH)';
  const overviewRows: InfoRowItem[] = [
    headingRow('h_bh_ov', 'BLACK HOLE CLASSIFICATION & MODEL'),
    kvRow('bh_name', 'Primary Name', s.name, '', pTag, 'Catalog or procedural identifier of this gravitational singularity'),
    kvRow('bh_desig', 'Designations', s.designations.join(', ') || '-', '', pTag, 'Cross-referenced astronomical and VLBI/X-ray identifiers'),
    kvRow('bh_type', 'Object Type', kindFull, bhKind, pTag, 'Mass regime: stellar BH (<100 M_Sun), IMBH (10^2..10^5), SMBH (>10^5)'),
    kvRow('bh_model', 'Spacetime Metric', 'Schwarzschild approximation (no spin)', 'a* = 0 static isotropic', 'DERIVED', 'Exact non-rotating spherical vacuum solution used by geodesic ray-tracer'),
    kvRow('bh_prov', 'Provenance', provenanceBadge(pTag, s.approx), 'GR scales [DERIVED]', pTag, 'Catalog mass/position paired with exact General Relativity derived properties'),
    kvRow('bh_dist', 'Distance from Sol', formatDistancePcLyAu(initLb.distFromSolLy), `${(initLb.distFromSolLy / 1000).toFixed(2)} kly`, pTag, 'Distance from Solar System barycenter'),
    textRow(
      'bh_note',
      'Description',
      s.specialNote ?? `${s.name} is a ${kindFull.toLowerCase()} with Schwarzschild radius ${(rsM / 1000).toExponential(2)} km.`,
      pTag,
      'Astrophysical summary of host environment and observational context'
    ),
  ];

  // 2. PHYSICAL
  const physRows: InfoRowItem[] = [
    headingRow('h_bh_phys', 'EVENT HORIZON & QUANTUM THERMODYNAMICS'),
    kvRow('bh_m', 'Mass (M)', formatSci(massKg, 'kg', 3), formatStarCompareMass(massKg), pTag, 'Gravitational mass determining all Schwarzschild horizon and orbital scales'),
    kvRow('bh_rs', 'Schwarzschild Radius Rs', `${(rsM / 1000).toExponential(3)} km`, `${(rsM / AU_M).toPrecision(3)} AU`, 'DERIVED', 'Event horizon radial coordinate Rs = 2GM / c^2'),
    kvRow('bh_area', 'Horizon Surface Area', formatSci(horizonAreaM2, 'm2', 3), formatSci(horizonAreaM2 / 1e6, 'km2', 2), 'DERIVED', 'Event horizon 2-sphere area A = 4*pi*Rs^2'),
    kvRow('bh_dens', 'Mean Density (in Rs)', `${formatSci(meanDensKgM3, 'kg/m3', 2)}`, `${formatSci(meanDensKgM3 / 1000, 'g/cm3', 2)}`, 'DERIVED', 'Mass divided by Euclidean sphere volume (4/3)*pi*Rs^3; drops as M^-2'),
    kvRow('bh_s', 'Bekenstein-Hawking S', formatSci(entropyJK, 'J/K', 3), `S/kB = ${entropyRatio.toExponential(2)}`, 'DERIVED', 'Horizon thermodynamic entropy proportional to surface area A / (4 * l_p^2)'),
    kvRow('bh_th', 'Hawking Temperature', `${tHawkingK.toExponential(3)} K`, massSol > 1e4 ? 'Colder than CMB' : 'Sub-microkelvin', 'DERIVED', 'Blackbody quantum radiation temperature T_H = hbar*c^3 / (8*pi*G*M*k_B)'),
    kvRow('bh_tevap', 'Evaporation Lifetime', `${evapYr.toExponential(2)} yr`, 't ~ M^3 vacuum decay', 'DERIVED', 'Complete Hawking evaporation timescale (10^67+ yr for stellar BHs)'),
  ];

  // 3. ORBITAL FEATURES
  const orbitalFeatRows: InfoRowItem[] = [
    headingRow('h_bh_orb', 'PHOTON SPHERE, ISCO, SHADOW & LENSING'),
    kvRow('bh_phot', 'Photon Sphere (1.5 Rs)', `${(rPhotonM / 1000).toExponential(3)} km`, `${(rPhotonM / AU_M).toPrecision(3)} AU`, 'DERIVED', 'Unstable circular orbit for massless photons at r = 3GM/c^2 = 1.5 Rs'),
    kvRow('bh_isco', 'ISCO Radius (3.0 Rs)', `${(rIscoM / 1000).toExponential(3)} km`, `${(rIscoM / AU_M).toPrecision(3)} AU (v=0.50c)`, 'DERIVED', 'Innermost Stable Circular Orbit for massive gas particles at 6GM/c^2 = 3 Rs'),
    kvRow('bh_shad', 'Shadow Diameter', `~5.20 Rs (${((2 * bShadowM) / 1000).toExponential(2)} km)`, `b_c = 2.598 Rs (${shadowAngularUas >= 0.01 ? shadowAngularUas.toFixed(2) : shadowAngularUas.toExponential(2)} uas)`, 'DERIVED', 'Critical capture impact parameter 3*sqrt(3)/2 * Rs; apparent diameter ~5.2 Rs'),
    kvRow('bh_ein', 'Einstein Ring (D_LS=D_Sol)', `${einsteinArcsec >= 0.01 ? einsteinArcsec.toFixed(3) + ' arcsec' : (einsteinArcsec * 1000).toExponential(2) + ' mas'}`, `R_E = ${formatDistanceMeters(einsteinPhysM)}`, 'DERIVED', 'Angular Einstein ring theta_E = sqrt(Rs / D_L) for a source behind BH at 2*D_L'),
    kvRow('bh_ang', 'Horizon Angle from Earth', `${((2 * rsM / distM) * RAD_TO_DEG * 3600 * 1e6).toExponential(2)} uas`, `${initLb.distFromSolLy.toExponential(2)} ly baseline`, 'DERIVED', 'Unlensed geometric horizon angle vs 2.6x lensed critical shadow'),
  ];

  // 4. ACCRETION
  const accretionRows: InfoRowItem[] = [
    headingRow('h_bh_acc', 'ACCRETION DISC, TEMPERATURE & EDDINGTON BUDGET'),
  ];
  if (accreting) {
    // Representative thin-disc model scaling
    const estMdotSolYr = s.id === 'star_m87' ? 1.5e-3 : s.isSgrAStar ? 1e-8 : 3e-9;
    const estTInnerK = s.id === 'star_m87' ? 4e9 : s.isSgrAStar ? 1e10 : 7e6;
    const estTOuterK = s.id === 'star_m87' ? 8e7 : s.isSgrAStar ? 2e8 : 8e5;
    accretionRows.push(
      kvRow('acc_st', 'Accretion State', 'Active accretion flow', 'Model-based thin/RIAF', 'DERIVED', 'Supplied by stellar companion wind/Roche overflow or galactic gas inflow'),
      kvRow('acc_inc', 'Disc Inclination', `${inclDeg.toFixed(1)} deg`, '[K] Jets default ' + (s.jetsDefaultOn ? 'ON' : 'OFF'), 'DERIVED', 'Tilt of equatorial accretion disc normal relative to reference pole'),
      kvRow('acc_rng', 'Disc Extent', `${BLACK_HOLE_CONFIG.discInnerRs.toFixed(1)} .. ${BLACK_HOLE_CONFIG.discOuterRs.toFixed(1)} Rs`, `${((BLACK_HOLE_CONFIG.discOuterRs * rsM) / AU_M).toPrecision(3)} AU outer`, 'DERIVED', 'Rendered thin accretion disc extending outward from the 3.0 Rs ISCO'),
      kvRow('acc_t', 'Disc Temp Profile', `${estTOuterK.toExponential(1)} .. ${estTInnerK.toExponential(1)} K (model-based)`, 'T ~ r^-3/4 radiative falloff', 'DERIVED', 'Model-based temperature profile increasing steeply toward ISCO (white/yellow/orange/red)'),
      kvRow('acc_mdot', 'Mass Accretion Rate', `${estMdotSolYr.toExponential(1)} M_Sun/yr (model-based)`, formatSci((estMdotSolYr * SOLAR_MASS_KG) / JULIAN_YEAR_SEC, 'kg/s', 2), 'DERIVED', 'Order-of-magnitude model-based inflow feeding the disc'),
      kvRow('acc_ledd', 'Eddington Luminosity', formatSci(lEddW, 'W', 3), `${(lEddW / SOLAR_LUM_W).toExponential(2)} L_Sun`, 'DERIVED', 'Maximum spherical radiation-pressure balance luminosity L_Edd ~ 1.26e31 * (M/Mo) W')
    );
  } else {
    accretionRows.push(
      kvRow('acc_st', 'Accretion State', 'Dormant — no companion reservoir', 'Unfed / quiescent', 'DERIVED', 'No nearby mass-donor star or dense nuclear torus feeding a luminous disc'),
      kvRow('acc_vis', 'Optical Appearance', 'Black shadow + lensed background stars', 'Subtle dim Einstein ring', 'DERIVED', 'Unfed black holes curve starlight cleanly without bright disc emission'),
      kvRow('acc_ledd', 'Theoretical L_Edd Limit', formatSci(lEddW, 'W', 3), `${(lEddW / SOLAR_LUM_W).toExponential(2)} L_Sun`, 'DERIVED', 'Upper Eddington radiative luminosity limit if future gas accretion occurs')
    );
  }

  // 5. RELATIVISTIC EFFECTS (radial probe table 1.1 Rs .. 100 Rs)
  const radiiProbe = [1.1, 1.5, 2.0, 3.0, 5.0, 10.0, 25.0, 100.0];
  const relRows: InfoRowItem[] = [
    headingRow('h_bh_rel', 'SCHWARZSCHILD RADIAL EFFECTS TABLE (r = 1.1 .. 100 Rs)'),
    textRow(
      'rel_intro',
      'Formulae',
      'Time dilation sqrt(1-Rs/r), Redshift z = 1/sqrt(1-Rs/r)-1, v_esc/c = sqrt(Rs/r), Keplerian P where r >= 3 Rs (ISCO).',
      'DERIVED',
      'Exact weak-to-strong-field Schwarzschild metric observables at static shell radius r'
    ),
  ];
  for (const k of radiiProbe) {
    const rM = k * rsM;
    const sqrtFactor = Math.sqrt(1 - 1 / k);
    const zRed = 1 / sqrtFactor - 1;
    const vEscFracC = Math.sqrt(1 / k);
    const vEscKms = (vEscFracC * C_LIGHT_SEC_M) / 1000;
    const noteTag = k === 1.5 ? ' (Photon Sph)' : k === 3.0 ? ' (ISCO)' : '';
    const orbStr =
      k >= 3.0
        ? `P=${formatTimeDurationSec(orbitalPeriodSeconds(rM, massKg, 0))}`
        : k === 1.5
          ? 'Photon orbit (c)'
          : 'Unstable (<ISCO)';
    relRows.push(
      kvRow(
        `rel_${k}`,
        `r = ${k.toFixed(1)} Rs${noteTag}`,
        `tau/t=${sqrtFactor.toFixed(4)} | z=${zRed >= 10 ? zRed.toFixed(2) : zRed.toFixed(4)}`,
        `v_esc=${(vEscFracC * 100).toFixed(1)}%c (${Math.round(vEscKms).toLocaleString()}km/s) | ${orbStr}`,
        'DERIVED',
        `At ${(rM / 1000).toExponential(2)} km: clock runs at ${(sqrtFactor * 100).toFixed(2)}% of infinity rate`
      )
    );
  }

  // 6. ENVIRONMENT
  const envRows: InfoRowItem[] = [
    headingRow('h_bh_env', 'SURROUNDING ENVIRONMENT & ORBITING BODIES [ENTER = JUMP]'),
    kvRow(
      'env_gal',
      'Galactic Coordinates',
      `${initLb.lDeg.toFixed(2)} deg, ${initLb.bDeg.toFixed(2)} deg`,
      s.isExtragalactic ? 'Extragalactic (Virgo)' : `Z = ${s.zLy >= 0 ? '+' : ''}${Math.round(s.zLy)} ly`,
      pTag,
      '3D galactic position and sky direction'
    ),
  ];
  if (s.isExtragalactic) {
    envRows.push(
      textRow(
        'env_m87',
        'Host Galaxy',
        'Messier 87 (NGC 4486) giant elliptical galaxy at the core of the Virgo Cluster (~55 Mly), launching a collimated 5,000 ly relativistic plasma jet.',
        'REAL',
        'Extragalactic supermassive black hole environment'
      )
    );
  } else if (bhKind === 'IMBH') {
    envRows.push(
      textRow(
        'env_gc',
        'Cluster Core',
        'Resides in the dense central gravitational potential well of a Milky Way globular cluster among ancient Population II halo stars.',
        'PROC',
        'Intermediate-mass black hole dynamical cluster environment'
      )
    );
  }
  if (comps.length > 0) {
    envRows.push(headingRow('h_bh_comp', `ORBITING STELLAR COMPANIONS (${comps.length}) [ENTER = INSPECT]`));
    for (let i = 0; i < comps.length; i++) {
      const c = comps[i]!;
      const pSec = orbitalPeriodSeconds(c.orbit.aM, massKg, c.massKg ?? 0);
      const sv = computeOrbitalState(c.orbit, massKg + (c.massKg ?? 0), ctx.daysSinceJ2000);
      const curAu = Math.hypot(sv.x, sv.y, sv.z) / AU_M;
      const curKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
      const jumpRow: InfoRowItem = {
        id: `bh_comp_${c.id}`,
        kind: 'jump',
        label: `► ${i + 1}. ${c.name}`,
        value: `${c.spectralType} | r=${curAu.toFixed(1)} AU | v=${Math.round(curKms)} km/s`,
        compare: `a=${(c.orbit.aM / AU_M).toFixed(1)} AU | P=${formatTimeDurationSec(pSec)}`,
        provenance: c.provenance,
        hint: `Press [Enter] or double-click to select and inspect ${c.name}`,
        jumpTarget: { type: 'companion', star: s, companion: c },
        liveUpdate: (lCtx) => {
          const lSv = computeOrbitalState(c.orbit, massKg + (c.massKg ?? 0), lCtx.daysSinceJ2000);
          return {
            value: `${c.spectralType} | r=${(Math.hypot(lSv.x, lSv.y, lSv.z) / AU_M).toFixed(1)} AU | v=${Math.round(Math.hypot(lSv.vx, lSv.vy, lSv.vz) / 1000)} km/s`,
          };
        },
      };
      envRows.push(jumpRow);
    }
  } else {
    envRows.push(textRow('env_none', 'Orbiting Stars', 'No resolved stellar companions orbiting this black hole.', pTag, 'Isolated or unmodeled stellar environment'));
  }

  // 7. SOURCES
  const srcRows = buildSourcesRows(pTag, s.designations, false);

  return [
    makeSection('overview', 'OVERVIEW', used, overviewRows),
    makeSection('physical', 'PHYSICAL', used, physRows),
    makeSection('orbital', 'ORBITAL FEATURES', used, orbitalFeatRows),
    makeSection('accretion', 'ACCRETION', used, accretionRows),
    makeSection('relativistic', 'RELATIVISTIC EFFECTS', used, relRows),
    makeSection('environment', 'ENVIRONMENT', used, envRows),
    makeSection('sources', 'SOURCES', used, srcRows),
  ];
}

function buildCompanionSections(host: StarRecord, c: CompanionStarSpec, ctx: LiveDataCtx): InfoSection[] {
  const used = new Set<string>();
  const pTag = c.provenance;
  const hostMass = host.massKg ?? SOLAR_MASS_KG;
  const totMass = hostMass + (c.massKg ?? 0);
  const pSec = orbitalPeriodSeconds(c.orbit.aM, hostMass, c.massKg ?? 0);
  const periAu = (c.orbit.aM * (1 - c.orbit.e)) / AU_M;
  const apoAu = (c.orbit.aM * (1 + c.orbit.e)) / AU_M;

  const ovRows: InfoRowItem[] = [
    headingRow('h_cmp_ov', 'ORBITING COMPANION STAR'),
    kvRow('cmp_n', 'Primary Name', c.name, `Orbits ${host.name}`, pTag, 'Catalog name of companion star orbiting black hole or primary star'),
    kvRow('cmp_sp', 'Spectral Class', c.spectralType, 'Stellar companion', pTag, 'Morgan-Keenan spectral type of the orbiting star'),
    kvRow('cmp_prov', 'Provenance', provenanceBadge(pTag, c.approx), '', pTag, 'Origin of stellar and Keplerian orbital parameters'),
    textRow('cmp_desc', 'Description', c.specialNote ?? `${c.name} orbits ${host.name} with semi-major axis ${(c.orbit.aM / AU_M).toFixed(1)} AU.`, pTag, 'Astrophysical context'),
    {
      id: 'cmp_jump_host',
      kind: 'jump',
      label: `► Host: ${host.name}`,
      value: isBlackHoleRecord(host) ? getBlackHoleKind(host) : host.spectralType,
      compare: formatStarCompareMass(host.massKg),
      provenance: host.provenance,
      hint: `Press [Enter] to jump back to ${host.name}`,
      jumpTarget: { type: 'star', star: host },
    },
  ];

  const grav = c.massKg && c.radiusM ? (G_CONST * c.massKg) / (c.radiusM * c.radiusM) : null;
  const physRows: InfoRowItem[] = [
    headingRow('h_cmp_ph', 'STELLAR PARAMETERS'),
    kvRow('cmp_m', 'Mass', c.massKg != null ? formatSci(c.massKg, 'kg', 3) : '-', formatStarCompareMass(c.massKg), pTag, 'Companion stellar mass'),
    kvRow('cmp_r', 'Radius', c.radiusM != null ? formatSci(c.radiusM / 1000, 'km', 3) : '-', c.radiusM != null ? `${(c.radiusM / SOLAR_RADIUS_M).toFixed(2)} R_Sun` : '-', pTag, 'Stellar photospheric radius'),
    kvRow('cmp_l', 'Luminosity', c.luminosityW != null ? formatSci(c.luminosityW, 'W', 3) : '-', c.luminosityW != null ? `${formatSci(c.luminosityW / SOLAR_LUM_W, 'L_Sun', 2)}` : '-', pTag, 'Bolometric luminosity'),
    kvRow('cmp_t', 'Effective Temp', c.teffK != null ? `${Math.round(c.teffK).toLocaleString()} K` : '-', '', pTag, 'Photospheric effective temperature'),
    kvRow('cmp_g', 'Surface Gravity', grav != null ? formatSci(grav, 'm/s2', 2) : '-', '', 'DERIVED', 'Photospheric gravity GM/R^2'),
  ];

  const computeLive = (days: number) => {
    const sv = computeOrbitalState(c.orbit, totMass, days);
    return {
      rAu: Math.hypot(sv.x, sv.y, sv.z) / AU_M,
      vKms: Math.hypot(sv.vx, sv.vy, sv.vz) / 1000,
    };
  };
  const init = computeLive(ctx.daysSinceJ2000);
  const orbRows: InfoRowItem[] = [
    headingRow('h_cmp_orb', 'KEPLERIAN ORBIT AROUND HOST (LIVE)'),
    kvRow('cmp_a', 'Semi-Major Axis (a)', `${(c.orbit.aM / AU_M).toFixed(2)} AU`, `${(c.orbit.aM / 1000).toExponential(2)} km`, pTag, 'Semi-major axis of companion around host'),
    kvRow('cmp_e', 'Eccentricity (e)', c.orbit.e.toFixed(5), `Peri ${periAu.toFixed(1)} / Apo ${apoAu.toFixed(1)} AU`, pTag, 'Orbital eccentricity and pericentre/apocentre distances'),
    kvRow('cmp_i', 'Inclination (i)', `${(c.orbit.iRad * RAD_TO_DEG).toFixed(2)} deg`, '', pTag, 'Sky-plane / reference orbital inclination'),
    kvRow('cmp_p', 'Orbital Period', formatTimeDurationSec(pSec), `${(pSec / JULIAN_YEAR_SEC).toFixed(3)} yr`, 'DERIVED', 'Keplerian orbital period around host'),
    kvRow('cmp_r_live', 'Current Separation r', `${init.rAu.toFixed(2)} AU`, `${(init.rAu * AU_M / 1000).toExponential(2)} km`, 'DERIVED', 'Live instantaneous distance from host', (lCtx) => {
      const s2 = computeLive(lCtx.daysSinceJ2000);
      return { value: `${s2.rAu.toFixed(2)} AU`, compare: `${((s2.rAu * AU_M) / 1000).toExponential(2)} km` };
    }),
    kvRow('cmp_v_live', 'Orbital Speed v', `${init.vKms.toFixed(1)} km/s`, `${((init.vKms * 1000) / C_LIGHT_SEC_M * 100).toFixed(2)}% c`, 'DERIVED', 'Live instantaneous orbital speed (S2 peaks near ~7,650 km/s at pericentre)', (lCtx) => {
      const s2 = computeLive(lCtx.daysSinceJ2000);
      return { value: `${s2.vKms.toFixed(1)} km/s`, compare: `${(((s2.vKms * 1000) / C_LIGHT_SEC_M) * 100).toFixed(2)}% c` };
    }),
  ];

  const srcRows = buildSourcesRows(pTag, [c.name, host.name], false);

  return [
    makeSection('overview', 'OVERVIEW', used, ovRows),
    makeSection('physical', 'PHYSICAL', used, physRows),
    makeSection('orbit', 'ORBIT', used, orbRows),
    makeSection('sources', 'SOURCES', used, srcRows),
  ];
}

function buildPlanetSections(star: StarRecord, p: PlanetRecord, ctx: LiveDataCtx): InfoSection[] {
  const used = new Set<string>();
  const pTag = p.provenance;
  const starMass = star.massKg ?? SOLAR_MASS_KG;
  const lumSol = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
  const periodSec = orbitalPeriodSeconds(p.orbit.aM, starMass, p.massKg ?? 0);

  const grav = computeGravityMetrics(p.massKg, p.radiusM, starMass, star.radiusM, p.orbit.aM, p.orbit.e);
  const vol = p.radiusM ? (4 / 3) * PI * Math.pow(p.radiusM, 3) : null;
  const densKgM3 = p.massKg && vol ? p.massKg / vol : null;

  // 1. OVERVIEW
  const ovRows: InfoRowItem[] = [
    headingRow('h_pl_ov', 'PLANETARY CLASSIFICATION & SUMMARY'),
    kvRow('pl_name', 'Name', p.name, `Host: ${star.name}`, pTag, 'Official astronomical name or catalog designation of this planet'),
    kvRow('pl_desig', 'Designation', p.designation || '-', '', pTag, 'Systematic planetary system designation'),
    kvRow('pl_kind', 'Planet Class', p.kind.toUpperCase(), `${p.totalMoonCount} moons total`, pTag, 'Bulk structural planet class (terrestrial, gas giant, ice giant, lava world, etc.)'),
    kvRow('pl_prov', 'Provenance', provenanceBadge(pTag, p.approx), '', pTag, 'Data origin: [REAL] NASA/JPL catalog vs [PROC] deterministic procedural generator'),
    headingRow('h_pl_notes', 'DESCRIPTION'),
    textRow(
      'pl_desc',
      'Summary',
      p.notableFeatures ?? `${p.name} is a ${p.kind} orbiting ${star.name} at ${(p.orbit.aM / AU_M).toFixed(3)} AU with a period of ${formatTimeDurationSec(periodSec)}.`,
      pTag,
      'Key geological, atmospheric, and observational highlights for this world'
    ),
  ];

  // 2. PHYSICAL
  const physRows: InfoRowItem[] = [
    headingRow('h_pl_phys', 'BULK PLANETARY PROPERTIES'),
    kvRow('pl_m', 'Mass', p.massKg != null ? formatSci(p.massKg, 'kg', 3) : '-', formatPlanetCompare(p.massKg, null), pTag, 'Planetary mass from astrometry, RV, TTV, or spacecraft flybys'),
    kvRow('pl_r', 'Mean Radius', p.radiusM != null ? `${(p.radiusM / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km` : '-', formatPlanetCompare(null, p.radiusM), pTag, 'Volumetric mean radius compared to Earth (6,371 km) or Jupiter (69,911 km)'),
    kvRow('pl_d', 'Mean Density', densKgM3 != null ? `${(densKgM3 / 1000).toFixed(2)} g/cm3` : '-', densKgM3 != null ? `${(densKgM3 / 5514).toFixed(2)}x Earth` : '-', 'DERIVED', 'Bulk density indicating iron/silicate core vs volatile ice/hydrogen fraction'),
    kvRow('pl_g', 'Surface Gravity', grav.surfaceGravityMs2 != null ? `${grav.surfaceGravityMs2.toFixed(2)} m/s2` : '-', grav.surfaceGravityMs2 != null ? `${(grav.surfaceGravityMs2 / 9.80665).toFixed(2)} g` : '-', 'DERIVED', 'Equatorial / 1-bar gravitational acceleration g = GM/R^2'),
    kvRow('pl_ve', 'Escape Velocity', grav.escapeVelocityMs != null ? `${(grav.escapeVelocityMs / 1000).toFixed(2)} km/s` : '-', grav.escapeVelocityMs != null ? `${(grav.escapeVelocityMs / 11_186).toFixed(2)}x Earth` : '-', 'DERIVED', 'Velocity required to escape planetary gravity; governs atmospheric retention'),
    kvRow('pl_hill', 'Hill Sphere', grav.hillSphereM ? formatDistanceMeters(grav.hillSphereM) : '-', grav.hillSphereM && p.radiusM ? `${(grav.hillSphereM / p.radiusM).toFixed(1)} R_p` : '-', 'DERIVED', 'Hill sphere: region around the planet where its gravity dominates over the host star'),
    kvRow('pl_roche', 'Fluid Roche Limit', grav.rocheLimitM ? formatDistanceMeters(grav.rocheLimitM) : '-', grav.rocheLimitM && p.radiusM ? `${(grav.rocheLimitM / p.radiusM).toFixed(2)} R_p` : '-', 'DERIVED', 'Roche limit: minimum orbital radius where a fluid satellite resists tidal disruption'),
    textRow('pl_comp', 'Interior Composition', p.composition || '-', pTag, 'Primary core, mantle, and envelope materials'),
  ];

  // 3. ORBIT (LIVE 5 Hz r & v & true anomaly)
  const computeLiveOrbit = (days: number) => {
    const sv = computeOrbitalState(p.orbit, starMass, days);
    const rM = Math.hypot(sv.x, sv.y, sv.z);
    const vMs = Math.hypot(sv.vx, sv.vy, sv.vz);
    const lightMin = rM / C_LIGHT_SEC_M / 60;
    return { rM, vMs, lightMin, sv };
  };
  const initOrb = computeLiveOrbit(ctx.daysSinceJ2000);
  const periM = p.orbit.aM * (1 - p.orbit.e);
  const apoM = p.orbit.aM * (1 + p.orbit.e);
  const orbRows: InfoRowItem[] = [
    headingRow('h_pl_orb', 'KEPLERIAN ELEMENTS & LIVE STATE'),
    kvRow('orb_a', 'Semi-Major Axis (a)', `${(p.orbit.aM / AU_M).toFixed(5)} AU`, `${(p.orbit.aM / 1000).toExponential(3)} km`, pTag, 'Average orbital distance between periapsis and apoapsis'),
    kvRow('orb_e', 'Eccentricity (e)', p.orbit.e.toFixed(5), p.orbit.e < 0.01 ? 'Near circular' : p.orbit.e < 0.15 ? 'Mildly elliptical' : 'Highly eccentric', pTag, 'Orbital shape departure from a circle (0 = circular, <1 = bound ellipse)'),
    kvRow('orb_i', 'Inclination (i)', `${(p.orbit.iRad * RAD_TO_DEG).toFixed(3)} deg`, 'Ref: ecliptic', pTag, 'Orbital plane tilt relative to the system reference plane'),
    kvRow('orb_peri_apo', 'Perihelion / Aphelion', `${(periM / AU_M).toFixed(4)} / ${(apoM / AU_M).toFixed(4)} AU`, `${(periM / 1000).toExponential(2)} km`, 'DERIVED', 'Closest (periapsis) and farthest (apoapsis) distances along the orbit'),
    kvRow('orb_p', 'Orbital Period', formatTimeDurationSec(periodSec), `${(periodSec / JULIAN_YEAR_SEC).toFixed(3)} Julian yr`, 'DERIVED', 'Sidereal revolution period computed from Kepler Third Law'),
    kvRow(
      'orb_r_live',
      'Current Distance r',
      `${(initOrb.rM / AU_M).toFixed(5)} AU`,
      `${initOrb.lightMin.toFixed(2)} light-min`,
      'DERIVED',
      'Instantaneous planet-to-star separation at current simulation time',
      (lCtx) => {
        const o = computeLiveOrbit(lCtx.daysSinceJ2000);
        return { value: `${(o.rM / AU_M).toFixed(5)} AU`, compare: `${o.lightMin.toFixed(2)} light-min` };
      },
      VGA.BLUE
    ),
    kvRow(
      'orb_v_live',
      'Orbital Speed v',
      `${(initOrb.vMs / 1000).toFixed(3)} km/s`,
      `${((initOrb.vMs / 29780) * 100).toFixed(1)}% Earth v`,
      'DERIVED',
      'Instantaneous orbital speed from vis-viva / Keplerian velocity vector',
      (lCtx) => {
        const o = computeLiveOrbit(lCtx.daysSinceJ2000);
        return { value: `${(o.vMs / 1000).toFixed(3)} km/s`, compare: `${((o.vMs / 29780) * 100).toFixed(1)}% Earth v` };
      },
      VGA.BLUE
    ),
    kvRow('orb_nodes', 'Node / Arg Peri', `${(p.orbit.omegaNodeRad * RAD_TO_DEG).toFixed(1)} / ${(p.orbit.argPeriRad * RAD_TO_DEG).toFixed(1)} deg`, `Epoch JD ${p.orbit.epochJd}`, pTag, 'Longitude of ascending node and argument of periapsis at J2000'),
  ];

  // 4. ROTATION
  const dayFmt = formatDayLength(p.rotationPeriodHr);
  const synodicHr =
    p.rotationPeriodHr != null && Math.abs(periodSec) > 1
      ? 1 / (1 / p.rotationPeriodHr - DAY_SEC / (periodSec * 24) * 24)
      : null;
  const vEqKmH =
    p.rotationPeriodHr != null && p.rotationPeriodHr !== 0 && p.radiusM
      ? Math.abs((2 * PI * (p.radiusM / 1000)) / p.rotationPeriodHr)
      : null;
  const rotRows: InfoRowItem[] = [
    headingRow('h_pl_rot', 'AXIAL SPIN & OBLIQUITY'),
    kvRow('rot_sid', 'Sidereal Day', dayFmt[0] ?? '-', p.rotationPeriodHr != null && p.rotationPeriodHr < 0 ? 'Retrograde spin' : 'Prograde spin', pTag, 'Time for one full 360-degree rotation relative to distant stars'),
    kvRow('rot_syn', 'Solar Day (approx)', synodicHr != null && Number.isFinite(synodicHr) ? formatDayLength(synodicHr)[0]! : '-', 'Noon-to-noon cycle', 'DERIVED', 'Synodic solar day accounting for orbital revolution around host star'),
    kvRow('rot_tilt', 'Axial Tilt (Obliquity)', p.axialTiltDeg != null ? `${p.axialTiltDeg.toFixed(2)} deg` : '-', p.axialTiltDeg != null ? (p.axialTiltDeg < 5 ? 'Minimal seasons' : p.axialTiltDeg > 60 ? 'Extreme tilt' : 'Seasonal tilt') : '-', pTag, 'Angle between spin axis and orbital normal; drives seasonal insolation swings'),
    kvRow('rot_veq', 'Equatorial Spin Speed', vEqKmH != null ? `${Math.round(vEqKmH).toLocaleString()} km/h` : '-', vEqKmH != null ? `${(vEqKmH / 3600).toFixed(3)} km/s` : '-', 'DERIVED', 'Linear rotational velocity at the planet equator'),
  ];

  // 5. ATMOSPHERE
  const atmRows: InfoRowItem[] = [headingRow('h_pl_atm', 'ATMOSPHERIC ENVELOPE & GASES')];
  if (p.atmosphere) {
    const pAtm = p.atmosphere.pressureAtm;
    atmRows.push(
      kvRow(
        'atm_p',
        'Surface Pressure',
        pAtm != null ? (pAtm >= 1000 ? `${pAtm.toExponential(2)} atm` : pAtm < 0.001 ? `${pAtm.toExponential(2)} atm` : `${pAtm.toFixed(3)} atm`) : 'Deep envelope',
        pAtm != null ? `${(pAtm * 1.01325).toExponential(2)} bar` : 'No solid surface',
        pTag,
        'Mean sea-level / 1-bar atmospheric column pressure relative to Earth (1.0 atm)'
      )
    );
    for (const g of p.atmosphere.gases) {
      atmRows.push(kvRow(`gas_${g.formula}`, `Constituent ${g.formula}`, `${g.pct}%`, 'Volume/molar fraction', pTag, `Atmospheric gas species ${g.formula} abundance`));
    }
    if (p.atmosphere.note) {
      atmRows.push(textRow('atm_note', 'Atmospheric Note', p.atmosphere.note, pTag, 'Circulation, cloud decks, or greenhouse notes'));
    }
  } else {
    atmRows.push(kvRow('atm_none', 'Atmosphere', 'None / Exosphere trace', '-', pTag, 'No gravitationally retained bulk atmosphere'));
  }

  // 6. CLIMATE
  const aAu = p.orbit.aM / AU_M;
  const insol = lumSol / Math.max(1e-6, aAu * aAu);
  const teqK =
    278.5 *
    Math.pow((1 - p.albedo) / 0.7, 0.25) *
    Math.pow(Math.max(1e-6, lumSol), 0.25) /
    Math.sqrt(Math.max(1e-6, aAu));
  const hzIn = 0.95 * Math.sqrt(Math.max(1e-6, lumSol));
  const hzOut = 1.37 * Math.sqrt(Math.max(1e-6, lumSol));
  const inHz = aAu >= hzIn && aAu <= hzOut;
  const meanSurfK = p.surfaceTempK ? (p.surfaceTempK[0] + p.surfaceTempK[1]) * 0.5 : null;
  const greenhouseK = meanSurfK != null ? meanSurfK - teqK : null;

  const climRows: InfoRowItem[] = [
    headingRow('h_pl_clim', 'RADIATIVE BALANCE & SURFACE TEMPERATURE'),
    kvRow('cl_alb', 'Bond Albedo', p.albedo.toFixed(2), `${Math.round(p.albedo * 100)}% reflected`, pTag, 'Fraction of incident starlight reflected back to space'),
    kvRow('cl_ins', 'Stellar Insolation', `${insol >= 100 ? insol.toFixed(0) : insol.toFixed(3)} S_Earth`, `${Math.round(insol * 1361).toLocaleString()} W/m2`, 'DERIVED', 'Top-of-atmosphere solar irradiance relative to Earth (1,361 W/m2)'),
    kvRow('cl_teq', 'Equilibrium Temp (Teq)', formatKelvinAndCelsius(teqK), 'Zero-greenhouse blackbody', 'DERIVED', 'Radiative equilibrium temperature without atmospheric greenhouse warming'),
    kvRow(
      'cl_tsurf',
      'Surface Temperature',
      p.surfaceTempK ? `${p.surfaceTempK[0]} .. ${p.surfaceTempK[1]} K` : '-',
      meanSurfK != null ? `Mean ${formatKelvinAndCelsius(meanSurfK)}` : '-',
      pTag,
      'Observed or modeled surface / 1-bar temperature range'
    ),
    kvRow(
      'cl_gh',
      'Greenhouse Warming',
      greenhouseK != null ? `${greenhouseK >= 0 ? '+' : ''}${Math.round(greenhouseK)} K` : '-',
      greenhouseK != null && greenhouseK > 5 ? 'Significant greenhouse' : 'Minimal / none',
      'DERIVED',
      'Difference between mean surface temperature and radiative equilibrium Teq'
    ),
    kvRow('cl_hz', 'Habitable Zone Status', inHz ? 'INSIDE HZ' : 'OUTSIDE HZ', `HZ ${hzIn.toFixed(2)} - ${hzOut.toFixed(2)} AU`, 'DERIVED', 'Whether semi-major axis lies within the conservative liquid-water habitable zone'),
  ];

  // 7. MAGNETOSPHERE AND RINGS
  const magRows: InfoRowItem[] = [
    headingRow('h_pl_mag', 'MAGNETIC FIELD & RING SYSTEM'),
    textRow('mag_fld', 'Magnetosphere', p.magneticField || '-', pTag, 'Intrinsic dipolar dynamo or induced magnetospheric interaction'),
  ];
  if (p.rings) {
    magRows.push(kvRow('ring_in', 'Ring Inner Radius', `${Math.round(p.rings.innerRadiusM / 1000).toLocaleString()} km`, p.radiusM ? `${(p.rings.innerRadiusM / p.radiusM).toFixed(2)} R_p` : '-', pTag, 'Inner radial edge of the main planetary ring system'));
    magRows.push(kvRow('ring_out', 'Ring Outer Radius', `${Math.round(p.rings.outerRadiusM / 1000).toLocaleString()} km`, p.radiusM ? `${(p.rings.outerRadiusM / p.radiusM).toFixed(2)} R_p` : '-', pTag, 'Outer radial edge of the main planetary ring system'));
    magRows.push(textRow('ring_comp', 'Ring Composition', p.rings.composition, pTag, 'Primary particle composition (water ice, silicate dust, dark organics)'));
  } else {
    magRows.push(kvRow('ring_no', 'Ring System', 'None detected', '-', pTag, 'No significant macroscopic planetary ring system'));
  }

  // 8. MOONS
  const moonRows: InfoRowItem[] = [
    headingRow('h_pl_mns', `SATELLITE SYSTEM (${p.moons.length} MODELED / ${p.totalMoonCount} TOTAL) [ENTER = INSPECT]`),
    kvRow('mn_cnt', 'Known / Total Moons', `${p.moons.length} modeled / ${p.totalMoonCount} total`, p.irregularMoonNote ?? '', pTag, 'Major modeled satellites plus confirmed irregular outer moons'),
  ];
  if (p.moons.length === 0) {
    moonRows.push(textRow('mn_none', 'Satellites', 'No natural moons modeled for this planet.', pTag, 'Natural satellite list'));
  } else {
    const pMass = p.massKg ?? EARTH_MASS_KG;
    for (let i = 0; i < p.moons.length; i++) {
      const m = p.moons[i]!;
      const mPer = orbitalPeriodSeconds(m.orbit.aM, pMass, m.massKg ?? 0);
      moonRows.push({
        id: `mn_j_${m.id}`,
        kind: 'jump',
        label: `► ${i + 1}. ${m.name}`,
        value: `a=${Math.round(m.orbit.aM / 1000).toLocaleString()} km`,
        compare: `R=${m.radiusM ? Math.round(m.radiusM / 1000).toLocaleString() + 'km' : '-'} | P=${formatTimeDurationSec(mPer)}`,
        provenance: m.provenance,
        hint: `Press [Enter] or double-click to inspect moon ${m.name}`,
        jumpTarget: { type: 'moon', star, planet: p, moon: m },
      });
    }
  }

  // 9. SURFACE (includes sub-solar point, phase, map source moved out of compact panel!)
  const computeLiveSurface = (lCtx: LiveDataCtx) => {
    const sv = computeOrbitalState(p.orbit, starMass, lCtx.daysSinceJ2000);
    return computeBodyViewMetrics(
      descriptorFromPlanet(p, star.luminosityW ?? SOLAR_LUM_W),
      lCtx.daysSinceJ2000,
      { x: -sv.x, y: -sv.y, z: -sv.z },
      false,
      undefined,
      lCtx.view3dInfo?.enabled ? lCtx.view3dInfo.cameraBasis : undefined
    );
  };
  const initSurf = computeLiveSurface(ctx);
  const feats = NAMED_SURFACE_FEATURES.filter((f) => f.bodyId === p.id);
  const surfRows: InfoRowItem[] = [
    headingRow('h_pl_surf', 'SURFACE GEOMETRY, LIGHTING & MAP SOURCE (LIVE)'),
    kvRow(
      'sf_view',
      'Surface view',
      initSurf.rotationLabel,
      '',
      pTag,
      'Instantaneous sub-observer spin angle and axial presentation of the rendered disc',
      (lCtx) => ({ value: computeLiveSurface(lCtx).rotationLabel })
    ),
    kvRow(
      'sf_sub',
      'Sub-solar point',
      `${initSurf.subSolarLatDeg.toFixed(1)} deg lat, ${initSurf.subSolarLonDeg.toFixed(1)} deg lon`,
      '',
      'DERIVED',
      'Planetographic latitude and longitude directly beneath the illuminating host star',
      (lCtx) => {
        const vm = computeLiveSurface(lCtx);
        return { value: `${vm.subSolarLatDeg.toFixed(1)} deg lat, ${vm.subSolarLonDeg.toFixed(1)} deg lon` };
      }
    ),
    kvRow(
      'sf_ph',
      'Illumination Phase',
      `${initSurf.phasePct}% lit (${initSurf.phaseAngleDeg.toFixed(1)} deg)`,
      initSurf.phasePct > 90 ? 'Gibbous / Full' : initSurf.phasePct < 20 ? 'Crescent' : 'Quarter / Gibbous',
      'DERIVED',
      'Illuminated fraction of the visible hemisphere from the current camera direction',
      (lCtx) => {
        const vm = computeLiveSurface(lCtx);
        return {
          value: `${vm.phasePct}% lit (${vm.phaseAngleDeg.toFixed(1)} deg)`,
          compare: vm.phasePct > 90 ? 'Gibbous / Full' : vm.phasePct < 20 ? 'Crescent' : 'Quarter / Gibbous',
        };
      }
    ),
    kvRow('sf_src', 'Surface map source', initSurf.sourceLabel, '', pTag, 'Origin of rendered 128x64 equirectangular map ([REAL] coarse map vs [PROC] noise)'),
  ];
  if (feats.length > 0) {
    surfRows.push(headingRow('h_pl_feats', `NAMED SURFACE LANDMARKS (${feats.length})`));
    for (const f of feats) {
      surfRows.push(kvRow(`ft_${f.name}`, f.name, `${f.latDeg >= 0 ? 'N' : 'S'}${Math.abs(f.latDeg)} deg, ${f.lonDeg >= 0 ? 'E' : 'W'}${Math.abs(f.lonDeg)} deg`, '[F8] on-disc label', 'REAL', `Real mapped planetary landmark at ${f.latDeg} deg lat, ${f.lonDeg} deg lon`));
    }
  }
  {
    const pTarget: SelectionTarget = { type: 'planet', star, planet: p };
    const land = classifyTargetLandability(pTarget);
    const tcfg = getTerrainConfigForBody(descriptorFromPlanet(p, star.luminosityW ?? SOLAR_LUM_W));
    const reliefTag: ProvenanceTag = tcfg.approx ? 'DERIVED' : pTag;
    const realSites = getRealSitesForBody(p.id);
    const logs = getLandingLogForBody(p.id);
    surfRows.push(headingRow('h_pl_land', 'SURFACE AND LANDING'));
    surfRows.push(
      kvRow(
        'sf_lnd',
        'Landing capability',
        land.landable ? 'SOLID SURFACE [Shift+L]' : land.isAtmosphericProbe ? 'PROBE DESCENT [Shift+L]' : `NO (${land.reason})`,
        land.landable ? 'Horizon & Terrain Map' : land.reason,
        pTag,
        'Whether a lander can touch down on a solid crust or execute an atmospheric probe descent'
      )
    );
    surfRows.push(
      kvRow(
        'sf_rcp',
        'Terrain recipe',
        tcfg.recipe.replace(/_/g, ' ').toUpperCase(),
        tcfg.liquidType !== 'none' ? `Liquid: ${tcfg.liquidType}` : 'Dry crust',
        reliefTag,
        '3D spherical terrain synthesis recipe and liquid sea layer'
      )
    );
    surfRows.push(
      kvRow(
        'sf_rel',
        'Sea level & Max relief',
        `${(tcfg.maxReliefM / 1000).toFixed(2)} km peak relief`,
        `Sea lvl ${tcfg.seaLevelM} m | Rough ${tcfg.roughness.toFixed(2)}${tcfg.approx ? ' [approx]' : ''}`,
        reliefTag,
        'Gravity-scaled peak-to-trough topographic relief and baseline datum'
      )
    );
    if (realSites.length > 0) {
      surfRows.push(
        textRow(
          'sf_rsites',
          `Historic landing sites (${realSites.length})`,
          realSites.map((s) => `${s.name} (${s.agencyYear})`).join(', '),
          'REAL',
          'Real spacecraft touchdown coordinates selectable in Landing Site Picker'
        )
      );
    }
    if (logs.length === 0) {
      surfRows.push(kvRow('sf_log0', 'Visited landing log', '0 visits recorded', '[Shift+L] to land', 'DERIVED', 'Persistent per-body log of player touchdowns and surface flags'));
    } else {
      surfRows.push(kvRow('sf_logn', 'Visited landing log', `${logs.length} visit(s)`, 'Persistent log', 'DERIVED', 'Logged player touchdowns and planted surface flags'));
      for (let li = 0; li < Math.min(4, logs.length); li++) {
        const lg = logs[li]!;
        surfRows.push(
          kvRow(
            `sf_lg_${li}`,
            `Visit ${li + 1} (${(lg.siteName ?? 'Site').slice(0, 14)})`,
            `${lg.latDeg.toFixed(1)}°, ${lg.lonDeg.toFixed(1)}°`,
            `${lg.outcome} | ${Math.round(lg.fuelUsedKg)} kg`,
            'DERIVED',
            `Recorded UTC ${lg.dateUtc} | Fuel used ${lg.fuelUsedKg.toFixed(1)} kg`
          )
        );
      }
    }
  }

  // 10. SOURCES
  const srcRows = buildSourcesRows(pTag, [p.designation, p.name], initSurf.sourceLabel.includes('REAL'));

  return [
    makeSection('overview', 'OVERVIEW', used, ovRows),
    makeSection('physical', 'PHYSICAL', used, physRows),
    makeSection('orbit', 'ORBIT', used, orbRows),
    makeSection('rotation', 'ROTATION', used, rotRows),
    makeSection('atmosphere', 'ATMOSPHERE', used, atmRows),
    makeSection('climate', 'CLIMATE', used, climRows),
    makeSection('magneto', 'MAGNETO & RINGS', used, magRows),
    makeSection('moons', 'MOONS', used, moonRows),
    makeSection('surface', 'SURFACE', used, surfRows),
    makeSection('sources', 'SOURCES', used, srcRows),
  ];
}

function buildMinorBodySections(star: StarRecord, p: PlanetRecord, ctx: LiveDataCtx): InfoSection[] {
  // Asteroid or Comet sections: OVERVIEW, PHYSICAL, ORBIT, ROTATION, COMPOSITION, SOURCES
  const all = buildPlanetSections(star, p, ctx);
  const keepIds = new Set(['overview', 'physical', 'orbit', 'rotation', 'climate', 'surface', 'sources']);
  const filtered = all.filter((s) => keepIds.has(s.id));
  // Ensure clean Composition section for comets/asteroids
  const used = new Set(filtered.map((s) => s.hotkey));
  const compSec = makeSection('composition', 'COMPOSITION', used, [
    headingRow('h_min_c', 'VOLATILE & MINERAL COMPOSITION'),
    textRow('min_comp', 'Bulk Composition', p.composition || '-', p.provenance, 'Primary silicate, metal, or cometary ice composition'),
    textRow('min_feat', 'Notable Features', p.notableFeatures ?? 'Primitive small Solar System remnant.', p.provenance, 'Coma outgassing, craters, or orbital history'),
  ]);
  const srcIdx = filtered.findIndex((s) => s.id === 'sources');
  if (srcIdx >= 0) filtered.splice(srcIdx, 0, compSec);
  else filtered.push(compSec);
  return filtered;
}

function buildMoonSections(star: StarRecord, planet: PlanetRecord, m: MoonRecord, ctx: LiveDataCtx): InfoSection[] {
  const used = new Set<string>();
  const pTag = m.provenance;
  const pMass = planet.massKg ?? EARTH_MASS_KG;
  const starMass = star.massKg ?? SOLAR_MASS_KG;
  const periodSec = orbitalPeriodSeconds(m.orbit.aM, pMass, m.massKg ?? 0);
  const grav = computeGravityMetrics(m.massKg, m.radiusM, pMass, planet.radiusM, m.orbit.aM, m.orbit.e);
  const vol = m.radiusM ? (4 / 3) * PI * Math.pow(m.radiusM, 3) : null;
  const densKgM3 = m.massKg && vol ? m.massKg / vol : null;

  // 1. OVERVIEW
  const ovRows: InfoRowItem[] = [
    headingRow('h_mn_ov', 'NATURAL SATELLITE SUMMARY'),
    kvRow('mn_name', 'Name', m.name, `Moon of ${planet.name}`, pTag, 'Primary astronomical name of this natural satellite'),
    kvRow('mn_par', 'Parent Planet', `${planet.name} (${planet.kind})`, `Star: ${star.name}`, pTag, 'Primary host planet around which this satellite orbits'),
    kvRow('mn_prov', 'Provenance', provenanceBadge(pTag, m.approx), '', pTag, 'REAL = embedded JPL satellite data; PROC = generated procedurally'),
    headingRow('h_mn_nt', 'NOTABLE FEATURES'),
    textRow('mn_feat', 'Highlights', m.notableFeatures || '-', pTag, 'Key geological, tidal, or volcanic traits of this satellite'),
  ];

  // 2. PHYSICAL
  const physRows: InfoRowItem[] = [
    headingRow('h_mn_ph', 'BULK SATELLITE PARAMETERS'),
    kvRow('mn_m', 'Mass', m.massKg != null ? formatSci(m.massKg, 'kg', 3) : '-', m.massKg != null ? `${(m.massKg / 7.342e22).toFixed(2)}x Luna` : '-', pTag, 'Mass compared to Earth Moon (7.342e22 kg)'),
    kvRow('mn_r', 'Mean Radius', m.radiusM != null ? `${(m.radiusM / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km` : '-', m.radiusM != null ? `${(m.radiusM / 1.7374e6).toFixed(2)}x Luna` : '-', pTag, 'Mean volumetric radius compared to Earth Moon (1,737.4 km)'),
    kvRow('mn_d', 'Mean Density', densKgM3 != null ? `${(densKgM3 / 1000).toFixed(2)} g/cm3` : '-', densKgM3 != null ? (densKgM3 < 2200 ? 'Ice-rich' : 'Rocky / iron core') : '-', 'DERIVED', 'Bulk density indicating rock-to-water-ice ratio'),
    kvRow('mn_g', 'Surface Gravity', grav.surfaceGravityMs2 != null ? `${grav.surfaceGravityMs2.toFixed(3)} m/s2` : '-', grav.surfaceGravityMs2 != null ? `${(grav.surfaceGravityMs2 / 9.80665).toFixed(3)} g` : '-', 'DERIVED', 'Gravitational acceleration on the satellite surface'),
    kvRow('mn_ve', 'Escape Velocity', grav.escapeVelocityMs != null ? `${(grav.escapeVelocityMs / 1000).toFixed(2)} km/s` : '-', '', 'DERIVED', 'Escape velocity from the satellite surface'),
    textRow('mn_comp', 'Composition', m.composition || '-', pTag, 'Primary crust, mantle, and core materials'),
    textRow('mn_mag', 'Magnetic Field', m.magneticField || '-', pTag, 'Intrinsic or induced magnetospheric response'),
  ];

  // 3. PARENT RELATION
  const apparentPlanetDeg =
    planet.radiusM && m.orbit.aM > planet.radiusM
      ? 2 * Math.asin(Math.min(1, planet.radiusM / m.orbit.aM)) * RAD_TO_DEG
      : null;
  const rocheRatio = grav.rocheLimitM && m.orbit.aM > 0 ? m.orbit.aM / grav.rocheLimitM : null;
  const parRows: InfoRowItem[] = [
    headingRow('h_mn_pr', `RELATION TO ${planet.name.toUpperCase()}`),
    kvRow('pr_host', 'Parent Body', planet.name, `${formatPlanetCompare(planet.massKg, planet.radiusM)}`, pTag, 'Host planet characteristics'),
    kvRow('pr_ang', 'Parent Angular Size', apparentPlanetDeg != null ? `${apparentPlanetDeg.toFixed(2)} deg` : '-', apparentPlanetDeg != null ? `${(apparentPlanetDeg / 0.52).toFixed(1)}x Full Moon` : '-', 'DERIVED', 'Apparent angular diameter of the parent planet in the moon sky'),
    kvRow('pr_roche', 'Roche / Hill Margin', rocheRatio != null ? `${rocheRatio.toFixed(1)}x Roche` : '-', grav.hillSphereM ? `Moon Hill ${formatDistanceMeters(grav.hillSphereM)}` : '-', 'DERIVED', 'Orbital distance safety margin relative to tidal disruption Roche limit'),
    kvRow('pr_lock', 'Tidal Locking', m.tidalLocked ? 'SYNCHRONOUS (1:1)' : 'Non-synchronous', m.tidalLocked ? 'Always faces parent' : 'Independent spin', pTag, 'Whether tidal torques lock one hemisphere permanently toward the parent planet'),
  ];

  // 4. ORBIT (LIVE 5 Hz)
  const computeMoonLive = (days: number) => {
    const sv = computeOrbitalState(m.orbit, pMass, days);
    const rKm = Math.hypot(sv.x, sv.y, sv.z) / 1000;
    const vKms = Math.hypot(sv.vx, sv.vy, sv.vz) / 1000;
    return { rKm, vKms };
  };
  const initM = computeMoonLive(ctx.daysSinceJ2000);
  const orbRows: InfoRowItem[] = [
    headingRow('h_mn_orb', 'SATELLITE ORBITAL ELEMENTS'),
    kvRow('mo_a', 'Semi-Major Axis (a)', `${Math.round(m.orbit.aM / 1000).toLocaleString()} km`, planet.radiusM ? `${(m.orbit.aM / planet.radiusM).toFixed(2)} R_parent` : '-', pTag, 'Mean planetocentric orbital radius'),
    kvRow('mo_e', 'Eccentricity (e)', m.orbit.e.toFixed(5), m.orbit.e > 0.005 ? 'Tidal heating active' : 'Circularized', pTag, 'Orbital eccentricity; forced eccentricity drives tidal flexing (e.g. Io, Europa)'),
    kvRow('mo_i', 'Inclination (i)', `${(m.orbit.iRad * RAD_TO_DEG).toFixed(2)} deg`, 'Ref: parent equator/ecliptic', pTag, 'Orbital inclination angle'),
    kvRow('mo_p', 'Orbital Period', formatTimeDurationSec(periodSec), `${(periodSec / DAY_SEC).toFixed(3)} d`, 'DERIVED', 'Sidereal orbital period around the parent planet'),
    kvRow(
      'mo_live_r',
      'Live Planet Distance',
      `${Math.round(initM.rKm).toLocaleString()} km`,
      `Speed ${initM.vKms.toFixed(2)} km/s`,
      'DERIVED',
      'Current instantaneous distance and velocity relative to parent planet',
      (lCtx) => {
        const ml = computeMoonLive(lCtx.daysSinceJ2000);
        return { value: `${Math.round(ml.rKm).toLocaleString()} km`, compare: `Speed ${ml.vKms.toFixed(2)} km/s` };
      },
      VGA.BLUE
    ),
  ];

  // 5. ROTATION
  const dayFmt = formatDayLength(m.rotationPeriodHr);
  const rotRows: InfoRowItem[] = [
    headingRow('h_mn_rot', 'SATELLITE SPIN & TIDAL LOCK'),
    kvRow('mn_rot', 'Rotation Period', dayFmt[0] ?? '-', m.tidalLocked ? '1:1 synchronous' : 'Free spin', pTag, 'Sidereal spin period of the moon'),
    kvRow('mn_tl', 'Tidal State', m.tidalLocked ? 'Tidally locked' : 'Asynchronous', m.tidalLocked ? 'Near-side fixed' : 'All longitudes sunlit', pTag, 'Spin-orbit resonance with the parent planet'),
  ];

  // 6. ATMOSPHERE
  const atmRows: InfoRowItem[] = [headingRow('h_mn_atm', 'EXOSPHERE & ATMOSPHERIC GASES')];
  if (m.atmosphere) {
    atmRows.push(kvRow('mn_atmp', 'Surface Pressure', m.atmosphere.pressureAtm != null ? `${m.atmosphere.pressureAtm.toExponential(2)} atm` : '-', '', pTag, 'Mean surface pressure relative to Earth sea level (1.0 atm)'));
    for (const g of m.atmosphere.gases) {
      atmRows.push(kvRow(`mn_gas_${g.formula}`, `Gas ${g.formula}`, `${g.pct}%`, 'Volume fraction', pTag, `Atmospheric species ${g.formula} abundance`));
    }
    if (m.atmosphere.note) {
      atmRows.push(textRow('mn_atmn', 'Notes', m.atmosphere.note, pTag, 'Atmospheric escape, plumes, or photochemical notes'));
    }
  } else {
    atmRows.push(kvRow('mn_atm0', 'Atmosphere', 'None / Exosphere trace', '-', pTag, 'Surface-bounded exosphere or vacuum'));
  }

  // 7. CLIMATE
  const climRows: InfoRowItem[] = [
    headingRow('h_mn_cl', 'ALBEDO & SURFACE TEMPERATURE'),
    kvRow('mn_alb', 'Bond Albedo', m.albedo.toFixed(2), `${Math.round(m.albedo * 100)}% reflected`, pTag, 'Fraction of incident sunlight reflected back to space'),
    kvRow('mn_tmp', 'Surface Temperature', m.surfaceTempK ? `${m.surfaceTempK[0]} .. ${m.surfaceTempK[1]} K` : '-', m.surfaceTempK ? formatKelvinAndCelsius((m.surfaceTempK[0] + m.surfaceTempK[1]) * 0.5) : '-', pTag, 'Measured or modeled day/night surface temperature range'),
  ];

  // 8. NOTABLE FEATURES
  const notableRows: InfoRowItem[] = [
    headingRow('h_mn_nf', 'GEOLOGICAL & SCIENTIFIC HIGHLIGHTS'),
    textRow('mn_nf_txt', 'Notable Features', m.notableFeatures || '-', pTag, 'Cryovolcanism, subsurface oceans, sulfur plumes, or impact basins'),
    textRow('mn_nf_comp', 'Interior / Crust', m.composition || '-', pTag, 'Internal differentiation and surface mineralogy'),
  ];

  // 9. SURFACE (LIVE 5 Hz)
  const computeMoonSurf = (lCtx: LiveDataCtx) => {
    const pSv = computeOrbitalState(planet.orbit, starMass, lCtx.daysSinceJ2000);
    const mSv = computeOrbitalState(m.orbit, pMass, lCtx.daysSinceJ2000);
    return computeBodyViewMetrics(
      descriptorFromMoon(m, planet, star.luminosityW ?? SOLAR_LUM_W),
      lCtx.daysSinceJ2000,
      { x: -(pSv.x + mSv.x), y: -(pSv.y + mSv.y), z: -(pSv.z + mSv.z) },
      true,
      { x: -mSv.x, y: -mSv.y, z: -mSv.z },
      lCtx.view3dInfo?.enabled ? lCtx.view3dInfo.cameraBasis : undefined
    );
  };
  const initMSurf = computeMoonSurf(ctx);
  const feats = NAMED_SURFACE_FEATURES.filter((f) => f.bodyId === m.id);
  const surfRows: InfoRowItem[] = [
    headingRow('h_mn_sf', 'SURFACE LIGHTING & MAP SOURCE (LIVE)'),
    kvRow('ms_vw', 'Surface view', initMSurf.rotationLabel, '', pTag, 'Current spin presentation & sub-observer orientation', (lCtx) => ({ value: computeMoonSurf(lCtx).rotationLabel })),
    kvRow('ms_sub', 'Sub-solar point', `${initMSurf.subSolarLatDeg.toFixed(1)} deg lat, ${initMSurf.subSolarLonDeg.toFixed(1)} deg lon`, '', 'DERIVED', 'Sub-solar latitude and longitude on the moon surface', (lCtx) => {
      const vm = computeMoonSurf(lCtx);
      return { value: `${vm.subSolarLatDeg.toFixed(1)} deg lat, ${vm.subSolarLonDeg.toFixed(1)} deg lon` };
    }),
    kvRow('ms_ph', 'Illumination Phase', `${initMSurf.phasePct}% lit (${initMSurf.phaseAngleDeg.toFixed(1)} deg)`, '', 'DERIVED', 'Visible sunlit hemisphere fraction', (lCtx) => {
      const vm = computeMoonSurf(lCtx);
      return { value: `${vm.phasePct}% lit (${vm.phaseAngleDeg.toFixed(1)} deg)` };
    }),
    kvRow('ms_src', 'Surface map source', initMSurf.sourceLabel, '', pTag, 'Surface texture source ([REAL] coarse map vs [PROC] procedural generator)'),
  ];
  if (feats.length > 0) {
    for (const f of feats) {
      surfRows.push(kvRow(`mf_${f.name}`, f.name, `${f.latDeg} deg lat, ${f.lonDeg} deg lon`, '[F8] landmark', 'REAL', 'Real mapped crater, mare, volcano, or tectonic feature'));
    }
  }
  {
    const mTarget: SelectionTarget = { type: 'moon', star, planet, moon: m };
    const land = classifyTargetLandability(mTarget);
    const tcfg = getTerrainConfigForBody(descriptorFromMoon(m, planet, star.luminosityW ?? SOLAR_LUM_W));
    const reliefTag: ProvenanceTag = tcfg.approx ? 'DERIVED' : pTag;
    const realSites = getRealSitesForBody(m.id);
    const logs = getLandingLogForBody(m.id);
    surfRows.push(headingRow('h_mn_land', 'SURFACE AND LANDING'));
    surfRows.push(
      kvRow(
        'ms_lnd',
        'Landing capability',
        land.landable ? 'SOLID SURFACE [Shift+L]' : `NO (${land.reason})`,
        'Horizon & Terrain Map',
        pTag,
        'Satellite surface landing availability'
      )
    );
    surfRows.push(
      kvRow(
        'ms_rcp',
        'Terrain recipe',
        tcfg.recipe.replace(/_/g, ' ').toUpperCase(),
        tcfg.liquidType !== 'none' ? `Liquid: ${tcfg.liquidType}` : 'Dry crust',
        reliefTag,
        '3D spherical terrain synthesis recipe and liquid sea layer'
      )
    );
    surfRows.push(
      kvRow(
        'ms_rel',
        'Sea level & Max relief',
        `${(tcfg.maxReliefM / 1000).toFixed(2)} km peak relief`,
        `Sea lvl ${tcfg.seaLevelM} m | Rough ${tcfg.roughness.toFixed(2)}${tcfg.approx ? ' [approx]' : ''}`,
        reliefTag,
        'Gravity-scaled peak-to-trough topographic relief and baseline datum'
      )
    );
    if (realSites.length > 0) {
      surfRows.push(
        textRow(
          'ms_rsites',
          `Historic landing sites (${realSites.length})`,
          realSites.map((s) => `${s.name} (${s.agencyYear})`).join(', '),
          'REAL',
          'Real spacecraft touchdown coordinates selectable in Landing Site Picker'
        )
      );
    }
    if (logs.length === 0) {
      surfRows.push(kvRow('ms_log0', 'Visited landing log', '0 visits recorded', '[Shift+L] to land', 'DERIVED', 'Persistent per-body log of player touchdowns and surface flags'));
    } else {
      surfRows.push(kvRow('ms_logn', 'Visited landing log', `${logs.length} visit(s)`, 'Persistent log', 'DERIVED', 'Logged player touchdowns and planted surface flags'));
      for (let li = 0; li < Math.min(4, logs.length); li++) {
        const lg = logs[li]!;
        surfRows.push(
          kvRow(
            `ms_lg_${li}`,
            `Visit ${li + 1} (${(lg.siteName ?? 'Site').slice(0, 14)})`,
            `${lg.latDeg.toFixed(1)}°, ${lg.lonDeg.toFixed(1)}°`,
            `${lg.outcome} | ${Math.round(lg.fuelUsedKg)} kg`,
            'DERIVED',
            `Recorded UTC ${lg.dateUtc} | Fuel used ${lg.fuelUsedKg.toFixed(1)} kg`
          )
        );
      }
    }
  }

  const srcRows = buildSourcesRows(pTag, [m.name, planet.name], initMSurf.sourceLabel.includes('REAL'));

  return [
    makeSection('overview', 'OVERVIEW', used, ovRows),
    makeSection('physical', 'PHYSICAL', used, physRows),
    makeSection('parent', 'PARENT RELATION', used, parRows),
    makeSection('orbit', 'ORBIT', used, orbRows),
    makeSection('rotation', 'ROTATION', used, rotRows),
    makeSection('atmosphere', 'ATMOSPHERE', used, atmRows),
    makeSection('climate', 'CLIMATE', used, climRows),
    makeSection('notable', 'NOTABLE FEATURES', used, notableRows),
    makeSection('surface', 'SURFACE', used, surfRows),
    makeSection('sources', 'SOURCES', used, srcRows),
  ];
}

function buildRegionSections(r: import('./types').RegionFeature): InfoSection[] {
  const used = new Set<string>();
  const lb = toGalacticLB(r.xLy, r.yLy, r.zLy);
  const pTag = r.provenance;

  const ovRows: InfoRowItem[] = [
    headingRow('h_rg_ov', 'GALACTIC STRUCTURE OVERVIEW'),
    kvRow('rg_n', 'Structure Name', r.name, r.kind.toUpperCase(), pTag, 'Named Milky Way large-scale feature, nebula, or globular cluster'),
    kvRow('rg_t', 'Region Type', r.kind.toUpperCase(), '', pTag, 'Structural category (galactic core, spiral arm, star-forming nebula, cluster)'),
    kvRow('rg_p', 'Provenance', provenanceBadge(pTag), '', pTag, 'Data origin in the Milky Way structural model'),
    textRow('rg_d', 'Description', r.description, pTag, 'Astrophysical description of this galactic structure'),
  ];

  const physRows: InfoRowItem[] = [
    headingRow('h_rg_ph', 'EXTENT, STELLAR POPULATION & AGE'),
    kvRow('rg_rad', 'Characteristic Radius', `${formatSci(r.radiusLy, 'ly', 2)}`, `${(r.radiusLy / (PC_M / LY_M)).toFixed(1)} pc`, pTag, 'Approximate spatial half-width or core radius'),
    kvRow('rg_cnt', 'Estimated Stars', r.starCountEst != null ? formatSci(r.starCountEst, 'stars', 2) : '-', '', pTag, 'Estimated stellar membership count'),
    kvRow('rg_age', 'Typical Age', r.ageGyr != null ? `${r.ageGyr.toFixed(2)} Gyr` : '-', '', pTag, 'Mean stellar population age'),
  ];

  const motRows: InfoRowItem[] = [
    headingRow('h_rg_pos', 'GALACTIC POSITION'),
    kvRow('rg_sol', 'Distance from Sol', formatDistancePcLyAu(lb.distFromSolLy), '', pTag, '3D distance from the Solar System'),
    kvRow('rg_gc', 'Distance from Core', formatDistancePcLyAu(lb.distFromCoreLy), '', pTag, 'Galactocentric distance from Sagittarius A*'),
    kvRow('rg_lb', 'Galactic l, b, Z', `${lb.lDeg.toFixed(1)} deg, ${lb.bDeg.toFixed(1)} deg`, `Z = ${r.zLy >= 0 ? '+' : ''}${Math.round(r.zLy)} ly`, pTag, 'Galactic longitude, latitude, and vertical plane offset Z'),
  ];

  const srcRows = buildSourcesRows(pTag, [r.name], false);

  return [
    makeSection('overview', 'OVERVIEW', used, ovRows),
    makeSection('physical', 'PHYSICAL', used, physRows),
    makeSection('motion', 'POSITION AND MOTION', used, motRows),
    makeSection('sources', 'SOURCES', used, srcRows),
  ];
}

function buildSourcesRows(
  pTag: ProvenanceTag,
  names: string[],
  hasRealSurfaceMap: boolean
): InfoRowItem[] {
  const rows: InfoRowItem[] = [headingRow('h_src', 'CATALOGS, MODELS & DATA PROVENANCE')];
  if (pTag === 'REAL') {
    rows.push(
      textRow(
        'src_1',
        'Primary Catalogs',
        'NASA/JPL Solar System Dynamics Horizons (J2000 elements & secular rates), Gaia DR3 / Hipparcos astrometry, NASA Exoplanet Archive, EHT/GRAVITY for Sgr A*.',
        'REAL',
        'Primary peer-reviewed astronomical reference catalogs embedded in ASCII GALAXY'
      )
    );
  } else if (pTag === 'DERIVED') {
    rows.push(
      textRow(
        'src_1',
        'Physical Derivation',
        'Computed dynamically from cataloged mass, radius, orbital elements, and Stefan-Boltzmann / Keplerian / Hill-Roche analytical relations.',
        'DERIVED',
        'Derived physics values calculated without arbitrary guessing'
      )
    );
  } else {
    rows.push(
      textRow(
        'src_1',
        'Procedural Engine',
        `Deterministic hashed PRNG (Milky Way galaxy density model & Salpeter/Chabrier IMF) seeded deterministically for ${names[0] ?? 'this object'}.`,
        'PROC',
        'Deterministic procedural synthesis matching Milky Way galactic structure'
      )
    );
  }
  rows.push(
    textRow(
      'src_2',
      'Surface Rendering',
      hasRealSurfaceMap
        ? 'Embedded real coarse equirectangular albedo / belt-zone / named-landmark catalog map with 3D spherical lighting & limb shading.'
        : 'Seeded coherent 3D spherical fBm / ridged noise terrain with analytical day/night, terminator, and atmosphere limb shading.',
      hasRealSurfaceMap ? 'REAL' : 'PROC',
      'Origin of the ASCII surface map shown when zoomed into disc scale'
    )
  );
  rows.push(
    textRow(
      'src_3',
      'Unreported Fields',
      'Unknown parameters on real objects are strictly shown as "-" and are never fabricated.',
      pTag,
      'Data honesty policy: unobserved catalog quantities remain "-"'
    )
  );
  return rows;
}
