import { PORTAL_HEIGHT, PORTAL_WIDTH } from './constants';
import { drawCustomArrowCursor } from './inputBridge';
import { formatSizeKb, type SwfEntry } from './swfLibrary';

/**
 * ============================================================================
 * FLASH PLAYER — 2000s FLASH PORTAL UI RENDERER (640x480 CANVAS)
 * Renders the alternate Portal skin toggled with [S]: dark header with a
 * made-up "FLASH ARCADE" badge, category tabs, live search bar, featured
 * last-played banner, and thumbnail card grid with hash-generated placeholders.
 * ============================================================================
 */

export type PortalTabId = 'ALL' | 'FAVORITES' | 'RECENT' | string;

export interface PortalStateView {
  folderName: string;
  entries: readonly SwfEntry[];
  filteredEntries: readonly SwfEntry[];
  favorites: ReadonlySet<string>;
  recentKeys: readonly string[];
  thumbnails: ReadonlyMap<string, string>;
  tabs: readonly PortalTabId[];
  activeTab: PortalTabId;
  searchQuery: string;
  searchActive: boolean;
  selectedIndex: number;
  scrollRow: number;
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  clock: number;
}

export interface PortalRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PortalHitTarget =
  | { kind: 'tab'; tab: PortalTabId }
  | { kind: 'search' }
  | { kind: 'skin' }
  | { kind: 'folder' }
  | { kind: 'help' }
  | { kind: 'featured'; entryKey: string }
  | { kind: 'card'; index: number }
  | { kind: 'fav'; index: number };

export interface PortalHitBox {
  rect: PortalRect;
  target: PortalHitTarget;
}

export interface PlaceholderTileStyle {
  hue: number;
  bgTop: string;
  bgBottom: string;
  accent: string;
  initials: string;
}

const CARD_COLS = 3;
const CARD_ROWS = 2;
export const PORTAL_VISIBLE_CARDS = CARD_COLS * CARD_ROWS;

/**
 * Deterministically hashes a game title into vibrant 2000s Flash tile colors
 * and 1-2 uppercase initials for uncaptured thumbnail placeholders.
 */
export function computePlaceholderStyle(title: string): PlaceholderTileStyle {
  let hash = 2166136261;
  for (let i = 0; i < title.length; i++) {
    hash ^= title.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = Math.abs(hash) % 360;
  const words = title
    .replace(/[^a-zA-Z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let initials = 'SW';
  if (words.length >= 2) {
    initials = (words[0][0] + words[1][0]).toUpperCase();
  } else if (words.length === 1) {
    initials = words[0].slice(0, 2).toUpperCase();
  }

  return {
    hue,
    bgTop: `hsl(${hue}, 62%, 34%)`,
    bgBottom: `hsl(${(hue + 28) % 360}, 68%, 18%)`,
    accent: `hsl(${(hue + 40) % 360}, 88%, 62%)`,
    initials,
  };
}

export function buildPortalTabs(entries: readonly SwfEntry[]): PortalTabId[] {
  const tags = new Set<string>();
  for (const e of entries) {
    if (e.folderTag) tags.add(e.folderTag);
  }
  const sortedTags = [...tags].sort().slice(0, 3);
  return ['ALL', 'FAVORITES', 'RECENT', ...sortedTags];
}

export function filterPortalEntries(
  entries: readonly SwfEntry[],
  tab: PortalTabId,
  searchQuery: string,
  favorites: ReadonlySet<string>,
  recentKeys: readonly string[]
): SwfEntry[] {
  let base: SwfEntry[];
  if (tab === 'ALL') {
    base = [...entries];
  } else if (tab === 'FAVORITES') {
    base = entries.filter((e) => favorites.has(e.key));
  } else if (tab === 'RECENT') {
    const byKey = new Map(entries.map((e) => [e.key, e]));
    base = recentKeys.map((k) => byKey.get(k)).filter((e): e is SwfEntry => Boolean(e));
  } else {
    base = entries.filter((e) => e.folderTag === tab);
  }

  const q = searchQuery.trim().toLowerCase();
  if (!q) return base;
  return base.filter(
    (e) =>
      e.displayName.toLowerCase().includes(q) ||
      e.rawFileName.toLowerCase().includes(q) ||
      e.folderTag.toLowerCase().includes(q)
  );
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export class PortalRenderer {
  public readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private imageCache = new Map<string, HTMLImageElement>();
  public hitBoxes: PortalHitBox[] = [];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = PORTAL_WIDTH;
    this.canvas.height = PORTAL_HEIGHT;
    this.ctx = this.canvas.getContext('2d')!;
  }

  private getOrLoadImage(dataUrl: string): HTMLImageElement | null {
    let img = this.imageCache.get(dataUrl);
    if (!img) {
      img = new Image();
      img.src = dataUrl;
      this.imageCache.set(dataUrl, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private drawThumbnail(
    x: number,
    y: number,
    w: number,
    h: number,
    entry: SwfEntry,
    dataUrl: string | undefined
  ): void {
    const ctx = this.ctx;
    const img = dataUrl ? this.getOrLoadImage(dataUrl) : null;

    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 4);
    ctx.clip();

    if (img) {
      ctx.drawImage(img, x, y, w, h);
    } else {
      const style = computePlaceholderStyle(entry.displayName);
      const grad = ctx.createLinearGradient(x, y, x, y + h);
      grad.addColorStop(0, style.bgTop);
      grad.addColorStop(1, style.bgBottom);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // Subtle diagonal 2000s portal stripes
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let sx = -h; sx < w + h; sx += 14) {
        ctx.beginPath();
        ctx.moveTo(x + sx, y);
        ctx.lineTo(x + sx + 6, y);
        ctx.lineTo(x + sx - 16, y + h);
        ctx.lineTo(x + sx - 22, y + h);
        ctx.closePath();
        ctx.fill();
      }

      // Inner accent badge + initials
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      drawRoundedRect(ctx, x + w * 0.5 - 24, y + h * 0.5 - 16, 48, 32, 6);
      ctx.fill();

      ctx.strokeStyle = style.accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px "Trebuchet MS", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(style.initials, x + w * 0.5, y + h * 0.5 + 1);
    }

    ctx.restore();
    ctx.strokeStyle = '#394256';
    ctx.lineWidth = 1;
    drawRoundedRect(ctx, x, y, w, h, 4);
    ctx.stroke();
  }

  public render(view: PortalStateView): void {
    const ctx = this.ctx;
    this.hitBoxes = [];

    // 1. Background (classic 2000s dark charcoal portal)
    ctx.fillStyle = '#11151d';
    ctx.fillRect(0, 0, PORTAL_WIDTH, PORTAL_HEIGHT);

    // Subtle top gradient glow
    const bgGrad = ctx.createLinearGradient(0, 0, 0, 120);
    bgGrad.addColorStop(0, '#1e2534');
    bgGrad.addColorStop(1, '#11151d');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, PORTAL_WIDTH, 120);

    // 2. Top Header Bar (y: 0..48)
    ctx.fillStyle = '#191f2c';
    ctx.fillRect(0, 0, PORTAL_WIDTH, 48);
    ctx.fillStyle = '#ff7700';
    ctx.fillRect(0, 46, PORTAL_WIDTH, 3);

    // Made-up FLASH ARCADE logo badge
    const logoGrad = ctx.createLinearGradient(12, 8, 12, 38);
    logoGrad.addColorStop(0, '#ffb32b');
    logoGrad.addColorStop(1, '#e65500');
    drawRoundedRect(ctx, 12, 9, 172, 30, 5);
    ctx.fillStyle = logoGrad;
    ctx.fill();
    ctx.strokeStyle = '#ffd580';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Starburst icon inside logo
    ctx.fillStyle = '#1a1206';
    ctx.beginPath();
    ctx.moveTo(27, 15);
    ctx.lineTo(31, 21);
    ctx.lineTo(37, 21);
    ctx.lineTo(32, 26);
    ctx.lineTo(34, 33);
    ctx.lineTo(27, 28);
    ctx.lineTo(21, 33);
    ctx.lineTo(23, 26);
    ctx.lineTo(18, 21);
    ctx.lineTo(24, 21);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#111111';
    ctx.font = 'bold 15px "Arial Black", "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('FLASH ARCADE', 42, 25);

    // Live Search Box (x: 198..388, y: 11..37)
    const searchRect: PortalRect = { x: 196, y: 11, w: 192, h: 26 };
    drawRoundedRect(ctx, searchRect.x, searchRect.y, searchRect.w, searchRect.h, 4);
    ctx.fillStyle = view.searchActive ? '#0c1017' : '#10141d';
    ctx.fill();
    ctx.strokeStyle = view.searchActive ? '#ff941a' : '#3a465e';
    ctx.lineWidth = view.searchActive ? 1.5 : 1;
    ctx.stroke();
    this.hitBoxes.push({ rect: searchRect, target: { kind: 'search' } });

    ctx.font = '12px "Courier New", monospace';
    ctx.textBaseline = 'middle';
    const caret = view.searchActive && Math.floor(view.clock * 2.5) % 2 === 0 ? '_' : '';
    if (view.searchQuery.length > 0 || view.searchActive) {
      ctx.fillStyle = '#ffffff';
      const label = truncateText(ctx, `FIND: ${view.searchQuery}${caret}`, searchRect.w - 14);
      ctx.fillText(label, searchRect.x + 8, searchRect.y + 14);
    } else {
      ctx.fillStyle = '#7b879e';
      ctx.fillText('SEARCH [/]...', searchRect.x + 8, searchRect.y + 14);
    }

    // Top-right action buttons: [FOLDER], [DOS SKIN], [?]
    const folderRect: PortalRect = { x: 398, y: 11, w: 80, h: 26 };
    const skinRect: PortalRect = { x: 484, y: 11, w: 92, h: 26 };
    const helpRect: PortalRect = { x: 582, y: 11, w: 46, h: 26 };
    const headerButtons: Array<{ rect: PortalRect; label: string; target: PortalHitTarget; accent?: boolean }> = [
      { rect: folderRect, label: '[F] DIR', target: { kind: 'folder' } },
      { rect: skinRect, label: '[S] DOS UI', target: { kind: 'skin' }, accent: true },
      { rect: helpRect, label: '[H] ?', target: { kind: 'help' } },
    ];

    for (const btn of headerButtons) {
      drawRoundedRect(ctx, btn.rect.x, btn.rect.y, btn.rect.w, btn.rect.h, 4);
      ctx.fillStyle = btn.accent ? '#2b3346' : '#222938';
      ctx.fill();
      ctx.strokeStyle = btn.accent ? '#ff8c24' : '#434f68';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = btn.accent ? '#ffbe66' : '#d6dfef';
      ctx.font = 'bold 11px "Trebuchet MS", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(btn.label, btn.rect.x + btn.rect.w * 0.5, btn.rect.y + 14);
      this.hitBoxes.push({ rect: btn.rect, target: btn.target });
    }

    // 3. Category Tabs Strip (y: 54..78)
    let tabX = 12;
    ctx.font = 'bold 11px "Trebuchet MS", Arial, sans-serif';
    for (const tab of view.tabs) {
      const label = tab.slice(0, 14);
      const tabW = Math.max(54, Math.min(112, ctx.measureText(label).width + 20));
      const rect: PortalRect = { x: tabX, y: 55, w: tabW, h: 22 };
      const isActive = tab === view.activeTab;

      drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 3);
      ctx.fillStyle = isActive ? '#ff7700' : '#212838';
      ctx.fill();
      ctx.strokeStyle = isActive ? '#ffd18a' : '#354058';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isActive ? '#111111' : '#b7c3d9';
      ctx.textAlign = 'center';
      ctx.fillText(label, rect.x + rect.w * 0.5, rect.y + 12);
      this.hitBoxes.push({ rect, target: { kind: 'tab', tab } });
      tabX += tabW + 6;
    }

    // Folder + count badge on right of tab bar
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8b97b0';
    ctx.font = '11px "Courier New", monospace';
    ctx.fillText(
      `${view.folderName.slice(0, 16).toUpperCase()} (${view.filteredEntries.length})`,
      PORTAL_WIDTH - 14,
      67
    );

    // 4. Featured Banner (y: 84..156) — Last Played or First Featured Game
    const lastKey = view.recentKeys[0];
    const featured =
      (lastKey ? view.entries.find((e) => e.key === lastKey) : undefined) ??
      view.filteredEntries[0] ??
      view.entries[0] ??
      null;

    if (featured) {
      const featRect: PortalRect = { x: 12, y: 84, w: PORTAL_WIDTH - 24, h: 70 };
      const featGrad = ctx.createLinearGradient(featRect.x, featRect.y, featRect.x + featRect.w, featRect.y);
      featGrad.addColorStop(0, '#222a3a');
      featGrad.addColorStop(1, '#1a202d');
      drawRoundedRect(ctx, featRect.x, featRect.y, featRect.w, featRect.h, 6);
      ctx.fillStyle = featGrad;
      ctx.fill();
      ctx.strokeStyle = '#ff7700';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      this.hitBoxes.push({ rect: featRect, target: { kind: 'featured', entryKey: featured.key } });

      this.drawThumbnail(
        featRect.x + 8,
        featRect.y + 7,
        92,
        56,
        featured,
        view.thumbnails.get(featured.key)
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ff9d3b';
      ctx.font = 'bold 10px "Trebuchet MS", Arial, sans-serif';
      ctx.fillText(
        lastKey === featured.key ? '★ LAST PLAYED' : '★ FEATURED SWF',
        featRect.x + 112,
        featRect.y + 18
      );

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px "Trebuchet MS", Arial, sans-serif';
      ctx.fillText(
        truncateText(ctx, featured.displayName, 360),
        featRect.x + 112,
        featRect.y + 39
      );

      ctx.fillStyle = '#9aa8c4';
      ctx.font = '11px "Courier New", monospace';
      const subMeta = `${formatSizeKb(featured.sizeBytes)}${featured.folderTag ? `  •  ${featured.folderTag}` : ''}`;
      ctx.fillText(subMeta, featRect.x + 112, featRect.y + 57);

      // Play Now pill button
      const playX = featRect.x + featRect.w - 110;
      const playY = featRect.y + 20;
      drawRoundedRect(ctx, playX, playY, 96, 30, 5);
      ctx.fillStyle = '#ff7700';
      ctx.fill();
      ctx.fillStyle = '#111111';
      ctx.font = 'bold 12px "Trebuchet MS", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('▶ PLAY', playX + 48, playY + 16);
    }

    // 5. Thumbnail Card Grid (3x2 = 6 visible cards, y: 164..446)
    const gridTop = 164;
    const cardW = 196;
    const cardH = 132;
    const gapX = 14;
    const gapY = 12;
    const startIdx = view.scrollRow * CARD_COLS;

    if (view.filteredEntries.length === 0) {
      drawRoundedRect(ctx, 12, gridTop, PORTAL_WIDTH - 24, 276, 6);
      ctx.fillStyle = '#171c26';
      ctx.fill();
      ctx.strokeStyle = '#2d374b';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#b4c0d8';
      ctx.font = 'bold 15px "Trebuchet MS", Arial, sans-serif';
      ctx.fillText('NO MATCHING SWF GAMES', PORTAL_WIDTH * 0.5, gridTop + 124);
      ctx.fillStyle = '#75839e';
      ctx.font = '12px "Courier New", monospace';
      ctx.fillText('CLEAR SEARCH OR SWITCH CATEGORY TAB', PORTAL_WIDTH * 0.5, gridTop + 148);
    } else {
      for (let slot = 0; slot < PORTAL_VISIBLE_CARDS; slot++) {
        const idx = startIdx + slot;
        if (idx >= view.filteredEntries.length) break;

        const entry = view.filteredEntries[idx];
        const col = slot % CARD_COLS;
        const row = Math.floor(slot / CARD_COLS);
        const cx = 12 + col * (cardW + gapX);
        const cy = gridTop + row * (cardH + gapY);
        const isSelected = idx === view.selectedIndex;
        const isFav = view.favorites.has(entry.key);

        const cardRect: PortalRect = { x: cx, y: cy, w: cardW, h: cardH };
        drawRoundedRect(ctx, cx, cy, cardW, cardH, 6);
        ctx.fillStyle = isSelected ? '#273145' : '#1b2230';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#ff9429' : '#313c52';
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.stroke();
        this.hitBoxes.push({ rect: cardRect, target: { kind: 'card', index: idx } });

        // Thumbnail preview
        this.drawThumbnail(
          cx + 8,
          cy + 8,
          cardW - 16,
          82,
          entry,
          view.thumbnails.get(entry.key)
        );

        // Favorite star button in top-right of thumbnail
        const favRect: PortalRect = { x: cx + cardW - 32, y: cy + 12, w: 20, h: 20 };
        drawRoundedRect(ctx, favRect.x, favRect.y, favRect.w, favRect.h, 4);
        ctx.fillStyle = isFav ? 'rgba(255,140,20,0.92)' : 'rgba(12,16,24,0.72)';
        ctx.fill();
        ctx.fillStyle = isFav ? '#111111' : '#aab6ce';
        ctx.font = 'bold 13px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('★', favRect.x + 10, favRect.y + 11);
        this.hitBoxes.push({ rect: favRect, target: { kind: 'fav', index: idx } });

        // Title + size KB
        ctx.textAlign = 'left';
        ctx.fillStyle = isSelected ? '#ffffff' : '#dce4f2';
        ctx.font = 'bold 12px "Trebuchet MS", Arial, sans-serif';
        ctx.fillText(truncateText(ctx, entry.displayName, cardW - 18), cx + 9, cy + 105);

        ctx.fillStyle = '#8b98b2';
        ctx.font = '10px "Courier New", monospace';
        const kb = formatSizeKb(entry.sizeBytes);
        ctx.fillText(
          entry.folderTag ? `${kb}  •  ${entry.folderTag.slice(0, 12)}` : kb,
          cx + 9,
          cy + 121
        );
      }
    }

    // 6. Footer Bar (y: 454..480)
    ctx.fillStyle = '#151a24';
    ctx.fillRect(0, 454, PORTAL_WIDTH, 26);
    ctx.fillStyle = '#2b3447';
    ctx.fillRect(0, 454, PORTAL_WIDTH, 1);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#9aa8c4';
    ctx.font = '10px "Courier New", monospace';
    ctx.fillText(
      '[ARROWS] MOVE  [ENTER] PLAY  [SPACE] ★ FAV  [TAB] TAB  [ESC] BACK',
      12,
      468
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = '#75829b';
    ctx.fillText('SAVES STORED IN BROWSER', PORTAL_WIDTH - 12, 468);

    // 7. Crisp custom arrow cursor on top
    if (view.cursorVisible) {
      drawCustomArrowCursor(ctx, view.cursorX, view.cursorY);
    }
  }

  public hitTest(x: number, y: number): PortalHitTarget | null {
    // Check in reverse paint order so child buttons (fav star) win over cards
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      const box = this.hitBoxes[i];
      const r = box.rect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return box.target;
      }
    }
    return null;
  }
}
