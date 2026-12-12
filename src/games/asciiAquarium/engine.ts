import type { InputState } from '../../engine/input';
import {
  AQUARIUM_CONFIG,
  BUYABLE_SPECIES_IDS,
  DECORATION_DEFS,
  FOOD_TIERS,
  MEDICINE_DEF,
  SPECIES_DEFS,
  TANK_BOUNDS,
  TANK_UPGRADES,
  WATER_THEMES,
  runCp437SelfCheck,
} from './data';
import {
  clearAquariumSave,
  createDecorationInstance,
  createFishEntity,
  createStarterSave,
  dayKeyFromMs,
  decodeSaveExportCode,
  encodeSaveExportCode,
  readAquariumSave,
  simulateElapsedTime,
  writeAquariumSave,
} from './saveSystem';
import type {
  ActiveEvent,
  AlgaePatch,
  AwaySummary,
  BubbleParticle,
  CareMode,
  DecorationId,
  FishEntity,
  FoodPellet,
  SaveDataV1,
  SpeciesId,
} from './types';

/**
 * ============================================================================
 * ASCII AQUARIUM — CORE ENGINE (18.2 Hz BIOS TICK SIMULATION)
 * Sections:
 *   1. Audio Bridge & Constants
 *   2. Time, Real-Time Clock, Lamp & Save Lifecycle
 *   3. Fish AI (Flocking, Food Seeking, Hiding, Crawling, Turning)
 *   4. Food, Bubbles, Water Quality, Algae & Random Daily Events
 *   5. Shop, Recolor, Placement, Info, Menu, Options & Time Machine Input
 * ============================================================================
 */

export interface AquariumAudioEvents {
  playBubbleBlip(): void;
  playFeedPlip(): void;
  playCoinJingle(): void;
  playHungryTune(): void;
  playTapThump(): void;
  playPurchaseBeep(): void;
  playCleanSweep(): void;
  playMenuMove(): void;
  playMenuSelect(): void;
  playBlocked(): void;
}

export type AquariumScreen =
  | 'setup'
  | 'away'
  | 'tank'
  | 'shop'
  | 'info'
  | 'place'
  | 'menu'
  | 'options'
  | 'exportSave'
  | 'importSave'
  | 'renameTank'
  | 'confirmReset'
  | 'tombstoneEnd';

export type ShopCategory =
  | 'fish'
  | 'decorations'
  | 'plants'
  | 'food'
  | 'recolor'
  | 'themes'
  | 'upgrades'
  | 'medicine';

export const SHOP_CATEGORIES: readonly { id: ShopCategory; label: string }[] = [
  { id: 'fish', label: 'FISH' },
  { id: 'decorations', label: 'DECOR' },
  { id: 'plants', label: 'PLANTS' },
  { id: 'food', label: 'FOOD' },
  { id: 'recolor', label: 'RECOLOR' },
  { id: 'themes', label: 'THEMES' },
  { id: 'upgrades', label: 'TANK' },
  { id: 'medicine', label: 'MEDICINE' },
];

const BUBBLE_GLYPHS = ['·', '∙', '°', 'o', 'O', '○'] as const;

const RANDOM_FISH_NAMES = [
  'FINN', 'CORAL', 'PEARL', 'NEPTUNE', 'ZIPPY', 'GILL', 'NEMO', 'SPLASH',
  'MARLIN', 'SUNNY', 'ECHO', 'COMET', 'KELPIE', 'MISTY', 'SPARKY', 'DART',
] as const;

export class AquariumCore {
  // 1. State & Timers
  public screen: AquariumScreen = 'setup';
  public save: SaveDataV1;
  public biosTick = 0;
  private biosAccum = 0;
  private minuteSaveAccum = 0;
  private hungryAlertCooldownTicks = 0;
  private bubbleBlipCooldownTicks = 0;
  private lastCleanRewardMs = 0;

  // Tank entities (integer cell coordinates)
  public pellets: FoodPellet[] = [];
  public bubbles: BubbleParticle[] = [];
  public algaePatches: AlgaePatch[] = [];
  public activeEvent: ActiveEvent | null = null;
  public awaySummary: AwaySummary | null = null;

  // UI & Modal state
  public notice = '';
  public noticeTicks = 0;
  public tapFlashTicks = 0;
  public cleanSweepCol = -1;

  // Setup state
  public setupName: string = AQUARIUM_CONFIG.defaultTankName;
  public setupMode: CareMode = 'peaceful';
  public setupFocus: 'name' | 'mode' | 'start' = 'name';

  // Shop state
  public shopCatIdx = 0;
  public shopItemIdx = 0;
  public recolorFishIdx = 0;
  public recolorColorIdx = 14;
  public recolorStep: 'fish' | 'color' = 'fish';

  // Info state
  public infoFishIdx = 0;
  public renamingFish = false;
  public renameBuffer = '';

  // Placement state
  public placeDecoIdx = 0;

  // Menu / Options / Save Export-Import state
  public menuIdx = 0;
  public optionsIdx = 0;
  public importBuffer = '';
  public importError = '';
  public exportPage = 0;
  public exportCode = '';
  public renameTankBuffer = '';
  public confirmResetYes = false;

  // Audio bridge
  public audio: AquariumAudioEvents;
  public cp437Warnings: string[] = [];

  // Optional clock provider for deterministic tests
  public nowProvider: () => number;

  constructor(audio: AquariumAudioEvents, nowProvider: () => number = () => Date.now()) {
    this.audio = audio;
    this.nowProvider = nowProvider;
    this.cp437Warnings = runCp437SelfCheck();
    this.save = createStarterSave(AQUARIUM_CONFIG.defaultTankName, 'peaceful', nowProvider());
    this.initSessionFromStorage();
  }

  // ==================== 2. TIME, LAMP & SAVE LIFECYCLE ====================

  public initSessionFromStorage(): void {
    const now = this.nowProvider();
    const existing = readAquariumSave();
    this.pellets = [];
    this.bubbles = [];
    this.activeEvent = null;
    this.notice = '';
    this.noticeTicks = 0;

    if (!existing) {
      this.save = createStarterSave(AQUARIUM_CONFIG.defaultTankName, 'peaceful', now);
      this.setupName = AQUARIUM_CONFIG.defaultTankName;
      this.setupMode = 'peaceful';
      this.setupFocus = 'name';
      this.screen = 'setup';
      this.rebuildAlgaePatches();
      this.seedAmbientBubbles();
      return;
    }

    this.save = existing;
    const away = simulateElapsedTime(this.save, now, 0.5);
    const rolled = this.checkDailyEvent(now);
    if (away && rolled) {
      away.dailyEventText = rolled;
    }
    this.rebuildAlgaePatches();
    this.seedAmbientBubbles();
    writeAquariumSave(this.save);

    if (this.save.careMode === 'normal' && this.save.fish.length === 0 && this.save.tombstones.length > 0) {
      this.awaySummary = away;
      this.screen = 'tombstoneEnd';
    } else if (away) {
      this.awaySummary = away;
      this.screen = 'away';
    } else {
      this.screen = 'tank';
    }
  }

  public persistSave(): void {
    this.save.lastUpdateMs = this.nowProvider();
    writeAquariumSave(this.save);
  }

  public isLampOn(nowMs = this.nowProvider()): boolean {
    if (this.save.lightSetting === 'on') return true;
    if (this.save.lightSetting === 'off') return false;
    const hr = new Date(nowMs).getHours();
    return hr >= AQUARIUM_CONFIG.lampOnHour && hr < AQUARIUM_CONFIG.lampOffHour;
  }

  public showNotice(msg: string, ticks = 54): void {
    this.notice = msg.toUpperCase().slice(0, 48);
    this.noticeTicks = ticks;
  }

  private checkDailyEvent(nowMs: number): string | null {
    const today = dayKeyFromMs(nowMs);
    if (this.save.lastEventDayKey === today) return null;
    this.save.lastEventDayKey = today;

    // Pick a random daily event
    const roll = Math.random();
    const hasChest = this.save.decorations.some((d) => d.type === 'chest');
    if (hasChest && roll < 0.28) {
      const bonus =
        AQUARIUM_CONFIG.chestBonusCoinsMin +
        Math.floor(Math.random() * (AQUARIUM_CONFIG.chestBonusCoinsMax - AQUARIUM_CONFIG.chestBonusCoinsMin + 1));
      this.save.coins += bonus;
      this.spawnChestBurst();
      this.activeEvent = { kind: 'chest', ticksLeft: 95, title: `TREASURE CHEST OPENED! +${bonus} COINS` };
      this.audio.playCoinJingle();
      this.showNotice(`TREASURE CHEST OPENED! +${bonus} COINS`, 75);
      return `Treasure chest opened! +${bonus} coins`;
    }
    if (roll < 0.56) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const startX = dir === 1 ? -14 : TANK_BOUNDS.cols;
      const startY = 4 + Math.floor(Math.random() * 10);
      this.activeEvent = {
        kind: 'visitor',
        ticksLeft: 260,
        title: 'RARE VISITOR: REEF SHARK PASSING THROUGH!',
        visitorX: startX,
        visitorY: startY,
        visitorDir: dir,
        visitorFrame: 0,
      };
      this.showNotice('RARE VISITOR: A REEF SHARK GLIDES BY!', 75);
      return 'Rare reef shark glided past your tank!';
    }
    if (roll < 0.8) {
      for (let i = 0; i < 24; i++) {
        this.bubbles.push({
          x: 2 + Math.floor(Math.random() * (TANK_BOUNDS.cols - 4)),
          y: TANK_BOUNDS.sandRowStart - 1 - Math.floor(Math.random() * 6),
          charIndex: Math.floor(Math.random() * BUBBLE_GLYPHS.length),
          tickAccum: 0,
          speedTicks: 1 + (i % 2),
        });
      }
      this.activeEvent = { kind: 'bubbles', ticksLeft: 110, title: 'BUBBLE STORM IN THE TANK!' };
      this.showNotice('DAILY EVENT: BUBBLE STORM!', 75);
      return 'A shimmering bubble storm swept the tank!';
    }
    const dir = Math.random() < 0.5 ? 1 : -1;
    const school = Array.from({ length: 6 }, (_, idx) => ({
      x: (dir === 1 ? -2 : TANK_BOUNDS.cols + 2) - dir * idx * 3,
      y: 5 + (idx % 3) * 2 + Math.floor(Math.random() * 3),
      color: [11, 14, 13, 10, 12, 15][idx % 6]!,
    }));
    this.activeEvent = {
      kind: 'school',
      ticksLeft: 220,
      title: 'A WILD SCHOOL OF STRANGERS PASSES BY!',
      visitorDir: dir,
      schoolFish: school,
    };
    this.showNotice('A SCHOOL OF WILD FISH SWIMS PAST!', 75);
    return 'A wild school of fish passed through!';
  }

  public advanceTimeMachine(hours: number): void {
    // Shift creation & feeding timestamps backward so elapsed = +hours cleanly
    const shiftMs = hours * 3_600_000;
    this.save.createdAtMs -= shiftMs;
    this.save.lastFedMs -= shiftMs;
    this.save.lastUpdateMs -= shiftMs;
    const now = this.nowProvider();
    const away = simulateElapsedTime(this.save, now, 0.1);
    const ev = this.checkDailyEvent(now);
    if (away && ev) away.dailyEventText = ev;
    this.rebuildAlgaePatches();
    this.persistSave();
    if (this.save.careMode === 'normal' && this.save.fish.length === 0 && this.save.tombstones.length > 0) {
      this.awaySummary = away;
      this.screen = 'tombstoneEnd';
    } else if (away) {
      this.awaySummary = away;
      this.screen = 'away';
    } else {
      this.showNotice(`TIME ADVANCED +${hours}H`, 55);
    }
  }

  // ==================== 3. UPDATE LOOP & 18.2 Hz BIOS TICK ====================

  public update(input: InputState, dt: number): void {
    this.handleInput(input);

    // Accumulate 18.2 ticks/sec PC BIOS timer
    this.biosAccum += Math.min(dt, 0.25) * AQUARIUM_CONFIG.biosTicksPerSec;
    while (this.biosAccum >= 1) {
      this.biosAccum -= 1;
      this.stepBiosTick();
    }

    // Autosave every 60 seconds while running
    this.minuteSaveAccum += dt;
    if (this.minuteSaveAccum >= AQUARIUM_CONFIG.autosaveIntervalSec) {
      this.minuteSaveAccum = 0;
      const now = this.nowProvider();
      simulateElapsedTime(this.save, now, 9999);
      this.persistSave();
    }
  }

  public stepBiosTick(): void {
    this.biosTick++;

    if (this.noticeTicks > 0) {
      this.noticeTicks--;
      if (this.noticeTicks === 0) this.notice = '';
    }
    if (this.tapFlashTicks > 0) this.tapFlashTicks--;
    if (this.cleanSweepCol >= 0) {
      this.cleanSweepCol += 4;
      if (this.cleanSweepCol >= TANK_BOUNDS.cols) {
        this.cleanSweepCol = -1;
      }
    }
    if (this.hungryAlertCooldownTicks > 0) this.hungryAlertCooldownTicks--;
    if (this.bubbleBlipCooldownTicks > 0) this.bubbleBlipCooldownTicks--;

    if (this.screen === 'setup') return;

    this.stepBubbles();
    this.stepFoodPellets();
    this.stepFishAI();
    this.stepActiveEvent();

    // Occasional soft PC speaker bubble blip (respects Options toggle)
    if (
      this.screen === 'tank' &&
      this.save.soundEnabled &&
      this.save.bubblesAudioEnabled &&
      this.bubbleBlipCooldownTicks === 0 &&
      this.bubbles.length > 0 &&
      this.biosTick % 55 === 0 &&
      Math.random() < 0.42
    ) {
      this.bubbleBlipCooldownTicks = 60;
      this.audio.playBubbleBlip();
    }

    // Sad two-note tune occasionally when fish are very hungry
    if (
      this.screen === 'tank' &&
      this.save.soundEnabled &&
      this.hungryAlertCooldownTicks === 0 &&
      this.save.fish.some((f) => f.hungerHours >= AQUARIUM_CONFIG.veryHungryHours) &&
      this.biosTick % 240 === 120
    ) {
      this.hungryAlertCooldownTicks = 600;
      this.audio.playHungryTune();
    }
  }

  // ==================== 4. FISH AI, BUBBLES, FOOD & WATER QUALITY ====================

  private seedAmbientBubbles(): void {
    while (this.bubbles.length < 7) {
      this.bubbles.push({
        x: 3 + Math.floor(Math.random() * (TANK_BOUNDS.cols - 6)),
        y: TANK_BOUNDS.swimMinRow + 2 + Math.floor(Math.random() * 16),
        charIndex: Math.floor(Math.random() * BUBBLE_GLYPHS.length),
        tickAccum: 0,
        speedTicks: 2 + Math.floor(Math.random() * 3),
      });
    }
  }

  private spawnChestBurst(): void {
    for (const d of this.save.decorations) {
      if (d.type === 'chest') {
        for (let i = 0; i < 6; i++) {
          this.bubbles.push({
            x: d.x + 1 + (i % 4),
            y: Math.max(TANK_BOUNDS.swimMinRow, d.y - 1),
            charIndex: 2 + (i % 4),
            tickAccum: 0,
            speedTicks: 2,
          });
        }
      }
    }
  }

  private stepBubbles(): void {
    // Emit bubbles from bubbler, crtmonitor, and open chest
    for (const d of this.save.decorations) {
      const def = DECORATION_DEFS[d.type];
      if (!def?.emitsBubbles) continue;
      if (d.type === 'bubbler' && this.biosTick % 6 === 0) {
        this.bubbles.push({
          x: d.x + 2,
          y: Math.max(TANK_BOUNDS.swimMinRow, d.y - 1),
          charIndex: 1 + Math.floor(Math.random() * 4),
          tickAccum: 0,
          speedTicks: 2,
        });
      } else if (d.type === 'crtmonitor' && this.biosTick % 16 === 0) {
        this.bubbles.push({
          x: d.x + 3,
          y: Math.max(TANK_BOUNDS.swimMinRow, d.y - 1),
          charIndex: 0 + Math.floor(Math.random() * 3),
          tickAccum: 0,
          speedTicks: 3,
        });
      } else if (d.type === 'chest' && this.biosTick % 64 === 32) {
        this.bubbles.push({
          x: d.x + 2 + Math.floor(Math.random() * 2),
          y: Math.max(TANK_BOUNDS.swimMinRow, d.y - 1),
          charIndex: 3 + Math.floor(Math.random() * 3),
          tickAccum: 0,
          speedTicks: 2,
        });
      }
    }

    // Occasional fish breath bubble
    if (this.biosTick % 18 === 0 && this.save.fish.length > 0 && this.bubbles.length < 36) {
      const f = this.save.fish[Math.floor(Math.random() * this.save.fish.length)]!;
      const def = SPECIES_DEFS[f.species];
      this.bubbles.push({
        x: Math.max(1, Math.min(TANK_BOUNDS.cols - 2, f.x + (f.vx > 0 ? def.width - 1 : 0))),
        y: Math.max(TANK_BOUNDS.swimMinRow, f.y),
        charIndex: 0,
        tickAccum: 0,
        speedTicks: 3,
      });
    }

    // Advance bubbles upward in discrete cell steps
    const kept: BubbleParticle[] = [];
    for (const b of this.bubbles) {
      b.tickAccum++;
      if (b.tickAccum >= b.speedTicks) {
        b.tickAccum = 0;
        b.y -= 1;
        if (Math.random() < 0.25) {
          b.x = Math.max(1, Math.min(TANK_BOUNDS.cols - 2, b.x + (Math.random() < 0.5 ? -1 : 1)));
        }
        if (b.y % 4 === 0 && b.charIndex < BUBBLE_GLYPHS.length - 1) {
          b.charIndex++;
        }
      }
      if (b.y >= TANK_BOUNDS.swimMinRow) {
        kept.push(b);
      }
    }
    this.bubbles = kept.slice(-45);

    if (this.activeEvent?.kind === 'bubbles' && this.biosTick % 3 === 0) {
      this.bubbles.push({
        x: 2 + Math.floor(Math.random() * (TANK_BOUNDS.cols - 4)),
        y: TANK_BOUNDS.sandRowStart - 1,
        charIndex: 2 + Math.floor(Math.random() * 4),
        tickAccum: 0,
        speedTicks: 1,
      });
    }
  }

  private stepFoodPellets(): void {
    const kept: FoodPellet[] = [];
    for (const p of this.pellets) {
      p.tickAccum++;
      const sandY = this.getSandTopRowAt(p.x);
      if (p.y < sandY - 1) {
        if (p.tickAccum >= 5) {
          p.tickAccum = 0;
          p.y += 1;
          if (Math.random() < 0.3) {
            p.x = Math.max(1, Math.min(TANK_BOUNDS.cols - 2, p.x + (Math.random() < 0.5 ? -1 : 1)));
          }
        }
        kept.push(p);
      } else {
        p.settledTicks++;
        if (p.settledTicks < 90) {
          kept.push(p);
        }
      }
    }
    this.pellets = kept;
  }

  public getSandTopRowAt(col: number): number {
    // Gentle deterministic sand dune contour on rows 20..21
    const wave = Math.sin(col * 0.14) + Math.cos(col * 0.07);
    return wave > 0.6 ? 20 : 21;
  }

  private stepFishAI(): void {
    const hidingSpots = this.save.decorations.filter((d) => DECORATION_DEFS[d.type]?.isHidingSpot);

    for (const fish of this.save.fish) {
      const def = SPECIES_DEFS[fish.species];
      const spriteW = this.getEffectiveWidth(fish);
      const spriteH = this.getEffectiveHeight(fish);

      if (fish.puffedTicks > 0) fish.puffedTicks--;
      if (fish.scaredTicks > 0) fish.scaredTicks--;
      if (fish.turnTicks > 0) fish.turnTicks--;

      // Speed penalty when hungry or sick; speed boost when startled
      let cadence = def.moveEveryTicks;
      if (fish.scaredTicks > 0) {
        cadence = Math.max(1, Math.floor(def.moveEveryTicks * 0.5));
      } else if (fish.sick) {
        cadence = def.moveEveryTicks + 4;
      } else if (fish.hungerHours >= AQUARIUM_CONFIG.hungryHours) {
        cadence = def.moveEveryTicks + 2;
      }

      fish.tickAccum++;
      if (fish.tickAccum < cadence) continue;
      fish.tickAccum = 0;
      fish.animFrame = (fish.animFrame + 1) % 6;

      // 1. Check nearby food pellet to eat
      if (this.pellets.length > 0 && fish.scaredTicks === 0) {
        let eatenIdx = -1;
        for (let i = 0; i < this.pellets.length; i++) {
          const p = this.pellets[i]!;
          if (p.x >= fish.x - 1 && p.x <= fish.x + spriteW && p.y >= fish.y - 1 && p.y <= fish.y + spriteH) {
            eatenIdx = i;
            break;
          }
        }
        if (eatenIdx >= 0) {
          this.pellets.splice(eatenIdx, 1);
          this.audio.playFeedPlip();
        }
      }

      const maxX = Math.max(1, TANK_BOUNDS.cols - spriteW - 1);
      const minY = TANK_BOUNDS.swimMinRow;
      const maxY = Math.max(minY, TANK_BOUNDS.tankBottomRow - spriteH);

      // 2. Sick fish sink toward bottom
      if (fish.sick && def.behavior !== 'bottom' && def.behavior !== 'crawler') {
        if (fish.y < maxY - 1) {
          fish.y += 1;
        }
        if (Math.random() < 0.35) {
          this.advanceHorizontalWithBounce(fish, maxX);
        }
        continue;
      }

      // 3. Startled fish dart toward nearest hiding spot (plants/rocks/castle)
      if (fish.scaredTicks > 0 && hidingSpots.length > 0) {
        let best = hidingSpots[0]!;
        let bestDist = Infinity;
        for (const h of hidingSpots) {
          const dist = Math.abs(h.x - fish.x) + Math.abs(h.y - fish.y);
          if (dist < bestDist) {
            bestDist = dist;
            best = h;
          }
        }
        const targetX = Math.max(1, Math.min(maxX, best.x));
        const targetY = Math.max(minY, Math.min(maxY - 1, best.y));
        const dx = Math.sign(targetX - fish.x);
        const dy = Math.sign(targetY - fish.y);
        if (dx !== 0) {
          if (dx !== fish.vx) fish.turnTicks = 2;
          fish.vx = dx;
          fish.x += dx;
        }
        if (dy !== 0) {
          fish.y += dy;
        }
        fish.x = Math.max(1, Math.min(maxX, fish.x));
        fish.y = Math.max(minY, Math.min(maxY, fish.y));
        continue;
      }

      // 4. Seek food if pellets are falling
      if (this.pellets.length > 0 && def.behavior !== 'bottom' && def.behavior !== 'crawler') {
        let nearest = this.pellets[0]!;
        let nearestDist = Infinity;
        for (const p of this.pellets) {
          const d = Math.abs(p.x - (fish.x + Math.floor(spriteW / 2))) + Math.abs(p.y - fish.y) * 2;
          if (d < nearestDist) {
            nearestDist = d;
            nearest = p;
          }
        }
        const headX = fish.x + Math.floor(spriteW / 2);
        const dx = Math.sign(nearest.x - headX);
        const dy = Math.sign(nearest.y - fish.y);
        if (dx !== 0) {
          if (dx !== fish.vx) fish.turnTicks = 2;
          fish.vx = dx;
          fish.x += dx;
        }
        if (dy !== 0) fish.y += dy;
        fish.x = Math.max(1, Math.min(maxX, fish.x));
        fish.y = Math.max(minY, Math.min(maxY, fish.y));
        continue;
      }

      // 5. Species-specific natural steering
      if (def.behavior === 'bottom') {
        fish.y = this.getSandTopRowAt(fish.x + Math.floor(spriteW / 2)) - spriteH + 1;
        fish.y = Math.max(minY, Math.min(TANK_BOUNDS.tankBottomRow - spriteH, fish.y));
        if (Math.random() < 0.1) {
          fish.vx = -fish.vx;
          fish.turnTicks = 2;
        }
        this.advanceHorizontalWithBounce(fish, maxX);
      } else if (def.behavior === 'crawler') {
        // Snail crawls sand floor & occasionally climbs side glass
        if (fish.wallCrawlSide === 'left') {
          fish.x = 1;
          fish.vx = 1;
          fish.y += fish.vy || -1;
          if (fish.y <= 4) fish.vy = 1;
          if (fish.y >= maxY) {
            fish.wallCrawlSide = 'bottom';
            fish.vy = 0;
          }
        } else if (fish.wallCrawlSide === 'right') {
          fish.x = maxX;
          fish.vx = -1;
          fish.y += fish.vy || -1;
          if (fish.y <= 4) fish.vy = 1;
          if (fish.y >= maxY) {
            fish.wallCrawlSide = 'bottom';
            fish.vy = 0;
          }
        } else {
          fish.y = Math.min(maxY, this.getSandTopRowAt(fish.x) - spriteH + 1);
          fish.x += fish.vx;
          if (fish.x <= 1) {
            fish.x = 1;
            if (Math.random() < 0.45) {
              fish.wallCrawlSide = 'left';
              fish.vy = -1;
            } else {
              fish.vx = 1;
              fish.turnTicks = 2;
            }
          } else if (fish.x >= maxX) {
            fish.x = maxX;
            if (Math.random() < 0.45) {
              fish.wallCrawlSide = 'right';
              fish.vy = -1;
            } else {
              fish.vx = -1;
              fish.turnTicks = 2;
            }
          }
        }
      } else if (def.behavior === 'drift') {
        // Jellyfish pulses upward then drifts gently down
        if (fish.animFrame % 3 === 0) {
          fish.y = Math.max(minY, fish.y - 1);
        } else if (fish.animFrame % 3 === 2) {
          fish.y = Math.min(maxY - 2, fish.y + 1);
        }
        if (Math.random() < 0.35) {
          this.advanceHorizontalWithBounce(fish, maxX);
        }
      } else if (def.behavior === 'vertical') {
        // Seahorse bobs vertically with gentle horizontal drift
        if (Math.random() < 0.45) {
          fish.vy = fish.vy === 0 ? (Math.random() < 0.5 ? -1 : 1) : fish.vy;
          fish.y += fish.vy;
          if (fish.y <= minY + 1) fish.vy = 1;
          if (fish.y >= maxY - 2) fish.vy = -1;
        }
        if (Math.random() < 0.3) {
          this.advanceHorizontalWithBounce(fish, maxX);
        }
      } else if (def.behavior === 'school') {
        // Schooling fish align loosely toward peers of same species
        const peers = this.save.fish.filter((o) => o.id !== fish.id && o.species === fish.species);
        if (peers.length > 0 && Math.random() < 0.25) {
          const avgY = Math.round(peers.reduce((acc, o) => acc + o.y, 0) / peers.length);
          const avgX = Math.round(peers.reduce((acc, o) => acc + o.x, 0) / peers.length);
          if (Math.abs(avgY - fish.y) > 2) {
            fish.y += Math.sign(avgY - fish.y);
          }
          if (Math.abs(avgX - fish.x) > 14) {
            const wantVx = Math.sign(avgX - fish.x);
            if (wantVx !== 0 && wantVx !== fish.vx) {
              fish.vx = wantVx;
              fish.turnTicks = 2;
            }
          }
        } else if (Math.random() < 0.18) {
          fish.y += Math.random() < 0.5 ? -1 : 1;
        }
        this.advanceHorizontalWithBounce(fish, maxX);
        fish.y = Math.max(minY, Math.min(maxY - 2, fish.y));
      } else {
        // Wander
        if (Math.random() < 0.16) {
          fish.y += Math.random() < 0.5 ? -1 : 1;
        }
        if (Math.random() < 0.04) {
          fish.vx = -fish.vx;
          fish.turnTicks = 2;
        }
        this.advanceHorizontalWithBounce(fish, maxX);
        fish.y = Math.max(minY, Math.min(maxY - 2, fish.y));
      }
    }
  }

  private advanceHorizontalWithBounce(fish: FishEntity, maxX: number): void {
    fish.x += fish.vx;
    if (fish.x <= 1) {
      fish.x = 1;
      if (fish.vx !== 1) {
        fish.vx = 1;
        fish.turnTicks = 2;
      }
    } else if (fish.x >= maxX) {
      fish.x = maxX;
      if (fish.vx !== -1) {
        fish.vx = -1;
        fish.turnTicks = 2;
      }
    }
  }

  private stepActiveEvent(): void {
    if (!this.activeEvent) return;
    this.activeEvent.ticksLeft--;

    if (this.activeEvent.kind === 'visitor' && this.biosTick % 2 === 0) {
      const dir = this.activeEvent.visitorDir ?? 1;
      this.activeEvent.visitorX = (this.activeEvent.visitorX ?? 0) + dir;
      this.activeEvent.visitorFrame = ((this.activeEvent.visitorFrame ?? 0) + 1) % 2;
      if (dir === 1 && (this.activeEvent.visitorX ?? 0) > TANK_BOUNDS.cols + 2) {
        this.activeEvent = null;
        return;
      }
      if (dir === -1 && (this.activeEvent.visitorX ?? 0) < -16) {
        this.activeEvent = null;
        return;
      }
    } else if (this.activeEvent.kind === 'school' && this.biosTick % 2 === 0 && this.activeEvent.schoolFish) {
      const dir = this.activeEvent.visitorDir ?? 1;
      for (const sf of this.activeEvent.schoolFish) {
        sf.x += dir;
      }
    }

    if (this.activeEvent && this.activeEvent.ticksLeft <= 0) {
      this.activeEvent = null;
    }
  }

  public getEffectiveWidth(fish: FishEntity): number {
    const def = SPECIES_DEFS[fish.species];
    if (fish.puffedTicks > 0 && def.puffedRight) {
      return def.puffedRight[0]!.rows[0]!.length;
    }
    const adultHours = def.adultDays * 24;
    if (fish.ageHours < adultHours * 0.45 && def.fryRight) {
      return def.fryRight[0]!.rows[0]!.length;
    }
    return def.width;
  }

  public getEffectiveHeight(fish: FishEntity): number {
    const def = SPECIES_DEFS[fish.species];
    if (fish.puffedTicks > 0 && def.puffedRight) {
      return def.puffedRight[0]!.rows.length;
    }
    const adultHours = def.adultDays * 24;
    if (fish.ageHours < adultHours * 0.45 && def.fryRight) {
      return def.fryRight[0]!.rows.length;
    }
    return def.height;
  }

  public rebuildAlgaePatches(): void {
    const targetCount = Math.floor((this.save.dirtiness / 100) * 34);
    const next: AlgaePatch[] = [];
    // Deterministic seeded positions derived from tank name & index so patches don't flicker
    for (let i = 0; i < targetCount; i++) {
      const h = (i * 73856093) ^ (i * 19349663 + 41);
      const x = 1 + (Math.abs(h) % (TANK_BOUNDS.cols - 2));
      const y = 2 + (Math.abs(h >> 4) % 19);
      next.push({ x, y, char: i % 5 === 0 ? '▒' : '░' });
    }
    this.algaePatches = next;
  }

  // ==================== 5. CORE PLAYER CARE ACTIONS ====================

  public feedTank(): void {
    const now = this.nowProvider();
    const hoursSinceFed = Math.max(0, (now - this.save.lastFedMs) / 3_600_000);
    const foodDef = FOOD_TIERS.find((f) => f.id === this.save.activeFoodTier) ?? FOOD_TIERS[0]!;

    // Drop visual pellets at surface
    const pelletCount = Math.min(12, Math.max(4, this.save.fish.length * 2));
    for (let i = 0; i < pelletCount; i++) {
      this.pellets.push({
        x: 6 + Math.floor(Math.random() * (TANK_BOUNDS.cols - 12)),
        y: TANK_BOUNDS.swimMinRow,
        tier: foodDef.id,
        tickAccum: 0,
        settledTicks: 0,
      });
    }

    if (hoursSinceFed < AQUARIUM_CONFIG.overfeedThresholdHours) {
      // Overfeeding penalty: no coins, clouds water, small health loss
      this.save.dirtiness = Math.min(100, this.save.dirtiness + AQUARIUM_CONFIG.overfeedDirtPenalty);
      for (const f of this.save.fish) {
        f.health = Math.max(this.save.careMode === 'peaceful' ? 15 : 5, f.health - AQUARIUM_CONFIG.overfeedHealthPenalty);
      }
      this.rebuildAlgaePatches();
      this.audio.playBlocked();
      this.showNotice('OVERFED! WATER CLOUDED, NO COINS EARNED', 70);
      this.persistSave();
      return;
    }

    // Proper feeding! Calculate coin reward scaling with hunger & daily streak
    const avgHunger =
      this.save.fish.length > 0
        ? this.save.fish.reduce((a, b) => a + b.hungerHours, 0) / this.save.fish.length
        : hoursSinceFed;
    const hungerMult = Math.min(2.2, Math.max(0.8, avgHunger / 20));
    const today = dayKeyFromMs(now);
    const yesterday = dayKeyFromMs(now - 86_400_000);

    let streakNotice = '';
    if (this.save.lastStreakDayKey === yesterday) {
      this.save.streakDays += 1;
      this.save.lastStreakDayKey = today;
      streakNotice = ` (${this.save.streakDays}D STREAK!)`;
    } else if (this.save.lastStreakDayKey !== today) {
      this.save.streakDays = 1;
      this.save.lastStreakDayKey = today;
    }

    const streakBonus = Math.min(
      AQUARIUM_CONFIG.feedStreakBonusCap,
      (this.save.streakDays - 1) * AQUARIUM_CONFIG.feedStreakBonusPerDay
    );
    const rawReward = Math.round(
      (AQUARIUM_CONFIG.feedBaseCoins + this.save.fish.length * AQUARIUM_CONFIG.feedPerFishCoins) *
        hungerMult +
        streakBonus
    );
    const reward = Math.min(AQUARIUM_CONFIG.feedMaxSingleReward, Math.max(8, rawReward));
    this.save.coins += reward;
    this.save.lastFedMs = now;

    // Reset hunger & grant growth/health boost from chosen food tier
    for (const f of this.save.fish) {
      f.hungerHours = 0;
      f.health = Math.min(100, f.health + foodDef.healthHeal);
      f.ageHours += 1.5 * foodDef.growthMult;
    }

    this.audio.playFeedPlip();
    this.audio.playCoinJingle();
    this.showNotice(`FED WITH ${foodDef.name.toUpperCase()}! +${reward} COINS${streakNotice}`, 70);
    this.persistSave();
  }

  public cleanTank(): void {
    const now = this.nowProvider();
    const hadDirt = this.save.dirtiness;
    this.cleanSweepCol = 0;

    if (hadDirt < 4) {
      this.audio.playCleanSweep();
      this.showNotice('GLASS ALREADY SPARKLING CLEAN!', 50);
      return;
    }

    this.save.dirtiness = 0;
    this.rebuildAlgaePatches();
    this.audio.playCleanSweep();

    const canEarnReward =
      hadDirt >= AQUARIUM_CONFIG.cleanMinDirtForReward && now - this.lastCleanRewardMs > 60_000;

    if (canEarnReward) {
      this.lastCleanRewardMs = now;
      const reward = Math.min(
        AQUARIUM_CONFIG.cleanRewardMax,
        Math.max(AQUARIUM_CONFIG.cleanRewardMin, Math.round(hadDirt / 10))
      );
      this.save.coins += reward;
      this.audio.playCoinJingle();
      this.showNotice(`SCRUBBED ALGAE CLEAN! +${reward} COINS`, 65);
    } else {
      this.showNotice('SCRUBBED GLASS CLEAN!', 55);
    }
    this.persistSave();
  }

  public tapGlass(): void {
    this.tapFlashTicks = 3;
    this.audio.playTapThump();
    let puffed = 0;
    for (const f of this.save.fish) {
      f.scaredTicks = 65 + Math.floor(Math.random() * 35); // ~3.5-5.5 sec at 18.2Hz
      if (f.species === 'pufferfish') {
        f.puffedTicks = 95;
        puffed++;
      }
      // Scatter slightly
      if (Math.random() < 0.6) {
        f.vx = -f.vx;
        f.turnTicks = 2;
      }
    }
    this.showNotice(puffed > 0 ? 'TAP! PUFFERFISH INFLATED & FISH HID!' : 'TAP! FISH DARTED FOR COVER!', 55);
  }

  public toggleLamp(): void {
    const currentlyOn = this.isLampOn();
    this.save.lightSetting = currentlyOn ? 'off' : 'on';
    this.audio.playMenuSelect();
    this.showNotice(`TANK LAMP: ${currentlyOn ? 'OFF (NIGHT MODE)' : 'ON'}`, 55);
    this.persistSave();
  }

  // ==================== 6. INPUT HANDLING (ARROWS/ENTER/ESC/LETTERS/DIGITS ONLY) ====================

  private readTypedChar(input: InputState): string | null {
    for (const code of input.justPressedCodes) {
      if (code.startsWith('Key') && code.length === 4) {
        return code.slice(3);
      }
      if (code.startsWith('Digit') && code.length === 6) {
        return code.slice(5);
      }
      if (code.startsWith('Numpad') && code.length === 7 && /[0-9]/.test(code[6]!)) {
        return code[6]!;
      }
      if (code === 'Space') {
        return ' ';
      }
    }
    return null;
  }

  private handleInput(input: InputState): void {
    switch (this.screen) {
      case 'setup':
        this.handleSetupInput(input);
        return;
      case 'away':
        if (input.has('confirm') || input.has('cancel')) {
          this.audio.playMenuSelect();
          this.awaySummary = null;
          this.screen = 'tank';
        }
        return;
      case 'tombstoneEnd':
        this.handleTombstoneEndInput(input);
        return;
      case 'tank':
        this.handleTankInput(input);
        return;
      case 'shop':
        this.handleShopInput(input);
        return;
      case 'info':
        this.handleInfoInput(input);
        return;
      case 'place':
        this.handlePlaceInput(input);
        return;
      case 'menu':
        this.handleMenuInput(input);
        return;
      case 'options':
        this.handleOptionsInput(input);
        return;
      case 'exportSave':
        if (input.has('cancel') || input.has('confirm')) {
          this.audio.playMenuSelect();
          this.screen = 'menu';
        } else if (input.has('left') || input.has('up')) {
          this.exportPage = Math.max(0, this.exportPage - 1);
          this.audio.playMenuMove();
        } else if (input.has('right') || input.has('down')) {
          const maxPage = Math.max(0, Math.ceil(this.exportCode.length / 260) - 1);
          this.exportPage = Math.min(maxPage, this.exportPage + 1);
          this.audio.playMenuMove();
        }
        return;
      case 'importSave':
        this.handleImportSaveInput(input);
        return;
      case 'renameTank':
        this.handleRenameTankInput(input);
        return;
      case 'confirmReset':
        this.handleConfirmResetInput(input);
        return;
    }
  }

  public onEscapePressed(): boolean {
    if (this.screen === 'setup') {
      // Allow Esc on first-time setup to exit straight back to DOS
      return false;
    }
    if (this.screen === 'tank') {
      this.menuIdx = 0;
      this.screen = 'menu';
      this.audio.playMenuSelect();
      return true;
    }
    if (this.screen === 'menu') {
      this.screen = 'tank';
      this.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'options' || this.screen === 'exportSave' || this.screen === 'importSave' || this.screen === 'renameTank' || this.screen === 'confirmReset') {
      this.screen = 'menu';
      this.audio.playMenuMove();
      return true;
    }
    if (this.screen === 'info' && this.renamingFish) {
      this.renamingFish = false;
      this.audio.playMenuMove();
      return true;
    }
    // Shop, Info, Place, Away return to tank
    this.screen = 'tank';
    this.awaySummary = null;
    this.persistSave();
    this.audio.playMenuMove();
    return true;
  }

  private handleSetupInput(input: InputState): void {
    if (input.has('up') || input.has('down')) {
      const order: ('name' | 'mode' | 'start')[] = ['name', 'mode', 'start'];
      const cur = order.indexOf(this.setupFocus);
      const next = (cur + (input.has('down') ? 1 : -1) + order.length) % order.length;
      this.setupFocus = order[next]!;
      this.audio.playMenuMove();
      return;
    }

    if (this.setupFocus === 'mode' && (input.has('left') || input.has('right') || input.wasCodeJustPressed('Space'))) {
      this.setupMode = this.setupMode === 'peaceful' ? 'normal' : 'peaceful';
      this.audio.playMenuMove();
      return;
    }

    if (this.setupFocus === 'name') {
      if (input.wasCodeJustPressed('Backspace')) {
        this.setupName = this.setupName.slice(0, -1);
        this.audio.playMenuMove();
        return;
      }
      if (!input.wasCodeJustPressed('Enter')) {
        const ch = this.readTypedChar(input);
        if (ch && this.setupName.length < 18) {
          this.setupName += ch;
          this.audio.playMenuMove();
          return;
        }
      }
    }

    if (input.wasCodeJustPressed('Enter')) {
      if (this.setupFocus === 'name') {
        this.setupFocus = 'mode';
        this.audio.playMenuMove();
      } else if (this.setupFocus === 'mode') {
        this.setupFocus = 'start';
        this.audio.playMenuMove();
      } else {
        this.save = createStarterSave(this.setupName, this.setupMode, this.nowProvider());
        this.rebuildAlgaePatches();
        this.seedAmbientBubbles();
        this.persistSave();
        this.screen = 'tank';
        this.audio.playMenuSelect();
        this.showNotice(`WELCOME TO ${this.save.tankName}!`, 70);
      }
    }
  }

  private handleTombstoneEndInput(input: InputState): void {
    if (input.wasCodeJustPressed('KeyS')) {
      this.shopCatIdx = 0;
      this.shopItemIdx = 0;
      this.screen = 'shop';
      this.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('KeyN') || input.has('confirm')) {
      this.save = createStarterSave(this.save.tankName, this.save.careMode, this.nowProvider());
      this.rebuildAlgaePatches();
      this.seedAmbientBubbles();
      this.persistSave();
      this.screen = 'tank';
      this.audio.playMenuSelect();
    }
  }

  private handleTankInput(input: InputState): void {
    if (input.wasCodeJustPressed('KeyF')) {
      this.feedTank();
    } else if (input.wasCodeJustPressed('KeyS')) {
      this.shopCatIdx = 0;
      this.shopItemIdx = 0;
      this.recolorStep = 'fish';
      this.screen = 'shop';
      this.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('KeyC')) {
      this.cleanTank();
    } else if (input.wasCodeJustPressed('KeyL')) {
      this.toggleLamp();
    } else if (input.wasCodeJustPressed('KeyT')) {
      this.tapGlass();
    } else if (input.wasCodeJustPressed('KeyI')) {
      this.infoFishIdx = 0;
      this.renamingFish = false;
      this.screen = 'info';
      this.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('KeyP')) {
      if (this.save.decorations.length === 0) {
        this.audio.playBlocked();
        this.showNotice('NO DECORATIONS YET - BUY SOME IN [S]HOP!', 60);
      } else {
        this.placeDecoIdx = Math.min(this.placeDecoIdx, this.save.decorations.length - 1);
        this.screen = 'place';
        this.audio.playMenuSelect();
      }
    }
  }

  // -------------------- SHOP --------------------

  public getShopCategoryItems(cat: ShopCategory): number {
    switch (cat) {
      case 'fish':
        return BUYABLE_SPECIES_IDS.length;
      case 'decorations':
        return Object.values(DECORATION_DEFS).filter((d) => d.category === 'decorations').length;
      case 'plants':
        return Object.values(DECORATION_DEFS).filter((d) => d.category === 'plants').length;
      case 'food':
        return FOOD_TIERS.length;
      case 'recolor':
        return this.recolorStep === 'fish' ? Math.max(1, this.save.fish.length) : 16;
      case 'themes':
        return WATER_THEMES.length;
      case 'upgrades':
        return TANK_UPGRADES.length;
      case 'medicine':
        return 1;
    }
  }

  private handleShopInput(input: InputState): void {
    const cat = SHOP_CATEGORIES[this.shopCatIdx]!.id;

    // Quick category hotkeys 1..8
    for (let i = 0; i < 8; i++) {
      if (input.wasCodeJustPressed(`Digit${i + 1}`) || input.wasCodeJustPressed(`Numpad${i + 1}`)) {
        this.shopCatIdx = i;
        this.shopItemIdx = 0;
        this.recolorStep = 'fish';
        this.audio.playMenuMove();
        return;
      }
    }

    if (input.has('left')) {
      if (cat === 'recolor' && this.recolorStep === 'color') {
        this.recolorColorIdx = (this.recolorColorIdx + 15) % 16;
        this.audio.playMenuMove();
      } else {
        this.shopCatIdx = (this.shopCatIdx - 1 + SHOP_CATEGORIES.length) % SHOP_CATEGORIES.length;
        this.shopItemIdx = 0;
        this.recolorStep = 'fish';
        this.audio.playMenuMove();
      }
      return;
    }

    if (input.has('right')) {
      if (cat === 'recolor' && this.recolorStep === 'color') {
        this.recolorColorIdx = (this.recolorColorIdx + 1) % 16;
        this.audio.playMenuMove();
      } else {
        this.shopCatIdx = (this.shopCatIdx + 1) % SHOP_CATEGORIES.length;
        this.shopItemIdx = 0;
        this.recolorStep = 'fish';
        this.audio.playMenuMove();
      }
      return;
    }

    const count = this.getShopCategoryItems(cat);
    if (input.has('up')) {
      if (cat === 'recolor' && this.recolorStep === 'color') {
        this.recolorColorIdx = (this.recolorColorIdx + 12) % 16;
      } else {
        this.shopItemIdx = (this.shopItemIdx - 1 + count) % count;
      }
      this.audio.playMenuMove();
      return;
    }
    if (input.has('down')) {
      if (cat === 'recolor' && this.recolorStep === 'color') {
        this.recolorColorIdx = (this.recolorColorIdx + 4) % 16;
      } else {
        this.shopItemIdx = (this.shopItemIdx + 1) % count;
      }
      this.audio.playMenuMove();
      return;
    }

    if (cat === 'recolor' && this.recolorStep === 'color' && input.wasCodeJustPressed('KeyB')) {
      this.recolorStep = 'fish';
      this.audio.playMenuMove();
      return;
    }

    if (input.has('confirm')) {
      this.purchaseShopSelection();
    }
  }

  public purchaseShopSelection(): void {
    const cat = SHOP_CATEGORIES[this.shopCatIdx]!.id;

    if (cat === 'fish') {
      const spId = BUYABLE_SPECIES_IDS[this.shopItemIdx]!;
      const sp = SPECIES_DEFS[spId];
      if (this.save.fish.length >= this.save.capacity) {
        this.audio.playBlocked();
        this.showNotice(`TANK FULL (${this.save.capacity}/${this.save.capacity}) - UPGRADE TANK!`, 60);
        return;
      }
      if (this.save.coins < sp.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${sp.price} COINS FOR ${sp.name.toUpperCase()}`, 55);
        return;
      }
      this.save.coins -= sp.price;
      const used = new Set(this.save.fish.map((f) => f.name));
      const pickedName =
        RANDOM_FISH_NAMES.find((n) => !used.has(n)) ?? `${sp.name.toUpperCase().slice(0, 8)}${this.save.fish.length + 1}`;
      const fry = createFishEntity(sp.id, pickedName, sp.defaultColor, undefined, undefined, 0, 6);
      this.save.fish.push(fry);
      this.audio.playPurchaseBeep();
      this.showNotice(`ADOPTED ${fry.name} (${sp.name.toUpperCase()})!`, 65);
      this.persistSave();
      return;
    }

    if (cat === 'decorations' || cat === 'plants') {
      const list = Object.values(DECORATION_DEFS).filter((d) => d.category === cat);
      const def = list[this.shopItemIdx]!;
      if (this.save.coins < def.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${def.price} COINS FOR ${def.name.toUpperCase()}`, 55);
        return;
      }
      this.save.coins -= def.price;
      const inst = createDecorationInstance(def.id as DecorationId, 34 - Math.floor(def.width / 2));
      this.save.decorations.push(inst);
      this.placeDecoIdx = this.save.decorations.length - 1;
      this.audio.playPurchaseBeep();
      this.persistSave();
      this.screen = 'place';
      this.showNotice(`BOUGHT ${def.name.toUpperCase()}! PLACE WITH ARROWS`, 70);
      return;
    }

    if (cat === 'food') {
      const tier = FOOD_TIERS[this.shopItemIdx]!;
      if (this.save.unlockedFoodTiers.includes(tier.id)) {
        this.save.activeFoodTier = tier.id;
        this.audio.playMenuSelect();
        this.showNotice(`EQUIPPED ${tier.name.toUpperCase()}`, 55);
        this.persistSave();
        return;
      }
      if (this.save.coins < tier.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${tier.price} COINS`, 55);
        return;
      }
      this.save.coins -= tier.price;
      this.save.unlockedFoodTiers.push(tier.id);
      this.save.activeFoodTier = tier.id;
      this.audio.playPurchaseBeep();
      this.showNotice(`UNLOCKED ${tier.name.toUpperCase()}!`, 65);
      this.persistSave();
      return;
    }

    if (cat === 'recolor') {
      if (this.save.fish.length === 0) {
        this.audio.playBlocked();
        return;
      }
      if (this.recolorStep === 'fish') {
        this.recolorFishIdx = Math.min(this.shopItemIdx, this.save.fish.length - 1);
        this.recolorColorIdx = this.save.fish[this.recolorFishIdx]!.color;
        this.recolorStep = 'color';
        this.audio.playMenuSelect();
        return;
      }
      const targetFish = this.save.fish[this.recolorFishIdx];
      if (!targetFish) return;
      if (this.save.coins < AQUARIUM_CONFIG.recolorPrice) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${AQUARIUM_CONFIG.recolorPrice} COINS TO RECOLOR`, 55);
        return;
      }
      this.save.coins -= AQUARIUM_CONFIG.recolorPrice;
      targetFish.color = this.recolorColorIdx;
      this.recolorStep = 'fish';
      this.audio.playPurchaseBeep();
      this.showNotice(`RECOLORED ${targetFish.name}!`, 60);
      this.persistSave();
      return;
    }

    if (cat === 'themes') {
      const theme = WATER_THEMES[this.shopItemIdx]!;
      if (this.save.unlockedThemes.includes(theme.id)) {
        this.save.activeTheme = theme.id;
        this.audio.playMenuSelect();
        this.showNotice(`THEME SET: ${theme.name.toUpperCase()}`, 55);
        this.persistSave();
        return;
      }
      if (this.save.coins < theme.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${theme.price} COINS FOR ${theme.name.toUpperCase()}`, 55);
        return;
      }
      this.save.coins -= theme.price;
      this.save.unlockedThemes.push(theme.id);
      this.save.activeTheme = theme.id;
      this.audio.playPurchaseBeep();
      this.showNotice(`UNLOCKED THEME: ${theme.name.toUpperCase()}!`, 65);
      this.persistSave();
      return;
    }

    if (cat === 'upgrades') {
      const upg = TANK_UPGRADES[this.shopItemIdx]!;
      if (this.save.capacity >= upg.capacity) {
        this.audio.playBlocked();
        this.showNotice('ALREADY OWNED OR SURPASSED!', 50);
        return;
      }
      if (this.save.coins < upg.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${upg.price} COINS FOR UPGRADE`, 55);
        return;
      }
      this.save.coins -= upg.price;
      this.save.capacity = upg.capacity;
      this.audio.playPurchaseBeep();
      this.showNotice(`TANK EXPANDED TO ${upg.capacity} FISH!`, 70);
      this.persistSave();
      return;
    }

    if (cat === 'medicine') {
      const sickFish = this.save.fish.filter((f) => f.sick || f.health < 95);
      if (sickFish.length === 0) {
        this.audio.playBlocked();
        this.showNotice('ALL FISH ARE ALREADY HEALTHY!', 55);
        return;
      }
      if (this.save.coins < MEDICINE_DEF.price) {
        this.audio.playBlocked();
        this.showNotice(`NEED ${MEDICINE_DEF.price} COINS FOR MEDICINE`, 55);
        return;
      }
      this.save.coins -= MEDICINE_DEF.price;
      for (const f of this.save.fish) {
        f.sick = false;
        f.health = Math.min(100, f.health + AQUARIUM_CONFIG.medicineHealAmount);
      }
      this.audio.playPurchaseBeep();
      this.showNotice('MEDICINE APPLIED! ALL FISH CURED!', 70);
      this.persistSave();
    }
  }

  // -------------------- PLACEMENT MODE --------------------

  private handlePlaceInput(input: InputState): void {
    if (this.save.decorations.length === 0) {
      this.screen = 'tank';
      return;
    }
    this.placeDecoIdx = Math.max(0, Math.min(this.save.decorations.length - 1, this.placeDecoIdx));
    const dec = this.save.decorations[this.placeDecoIdx]!;
    const def = DECORATION_DEFS[dec.type]!;

    if (input.has('left')) {
      dec.x = Math.max(1, dec.x - 1);
      this.audio.playMenuMove();
    } else if (input.has('right')) {
      dec.x = Math.min(TANK_BOUNDS.cols - def.width - 1, dec.x + 1);
      this.audio.playMenuMove();
    } else if (input.has('up')) {
      dec.y = Math.max(TANK_BOUNDS.swimMinRow + 1, dec.y - 1);
      this.audio.playMenuMove();
    } else if (input.has('down')) {
      dec.y = Math.min(TANK_BOUNDS.tankBottomRow - def.height, dec.y + 1);
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyN')) {
      this.placeDecoIdx = (this.placeDecoIdx + 1) % this.save.decorations.length;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyX') || input.wasCodeJustPressed('Delete') || input.wasCodeJustPressed('Backspace')) {
      const refund = Math.floor(def.price * 0.5);
      this.save.coins += refund;
      this.save.decorations.splice(this.placeDecoIdx, 1);
      this.placeDecoIdx = Math.max(0, Math.min(this.placeDecoIdx, this.save.decorations.length - 1));
      this.audio.playCoinJingle();
      this.showNotice(`REMOVED ${def.name.toUpperCase()} (+${refund} COINS)`, 60);
      this.persistSave();
      if (this.save.decorations.length === 0) {
        this.screen = 'tank';
      }
    } else if (input.has('confirm')) {
      this.persistSave();
      this.screen = 'tank';
      this.audio.playMenuSelect();
      this.showNotice(`PLACED ${def.name.toUpperCase()}`, 45);
    }
  }

  // -------------------- FISH INFO & RENAME / SELL --------------------

  private handleInfoInput(input: InputState): void {
    if (this.save.fish.length === 0) {
      if (input.has('confirm') || input.has('cancel')) {
        this.screen = 'tank';
      }
      return;
    }
    this.infoFishIdx = Math.max(0, Math.min(this.save.fish.length - 1, this.infoFishIdx));
    const fish = this.save.fish[this.infoFishIdx]!;

    if (this.renamingFish) {
      if (input.wasCodeJustPressed('Backspace')) {
        this.renameBuffer = this.renameBuffer.slice(0, -1);
        this.audio.playMenuMove();
        return;
      }
      if (input.wasCodeJustPressed('Enter')) {
        const clean = this.renameBuffer.trim().toUpperCase().slice(0, 14);
        if (clean.length > 0) {
          fish.name = clean;
          this.persistSave();
          this.showNotice(`RENAMED TO ${fish.name}`, 50);
        }
        this.renamingFish = false;
        this.audio.playMenuSelect();
        return;
      }
      const ch = this.readTypedChar(input);
      if (ch && this.renameBuffer.length < 14) {
        this.renameBuffer += ch;
        this.audio.playMenuMove();
      }
      return;
    }

    if (input.has('up')) {
      this.infoFishIdx = (this.infoFishIdx - 1 + this.save.fish.length) % this.save.fish.length;
      this.audio.playMenuMove();
    } else if (input.has('down')) {
      this.infoFishIdx = (this.infoFishIdx + 1) % this.save.fish.length;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyR')) {
      this.renamingFish = true;
      this.renameBuffer = fish.name;
      this.audio.playMenuSelect();
    } else if (input.wasCodeJustPressed('KeyX')) {
      if (this.save.fish.length <= 1 && this.save.coins < SPECIES_DEFS.guppy.price) {
        this.audio.playBlocked();
        this.showNotice('CANNOT SELL YOUR VERY LAST FISH WITHOUT COINS!', 55);
        return;
      }
      const val = SPECIES_DEFS[fish.species].sellValue;
      this.save.coins += val;
      this.save.fish.splice(this.infoFishIdx, 1);
      this.infoFishIdx = Math.max(0, Math.min(this.infoFishIdx, this.save.fish.length - 1));
      this.audio.playCoinJingle();
      this.showNotice(`SOLD ${fish.name} FOR +${val} COINS`, 60);
      this.persistSave();
    } else if (input.has('confirm')) {
      this.screen = 'tank';
      this.audio.playMenuMove();
    }
  }

  // -------------------- MENU, OPTIONS, EXPORT/IMPORT, RENAME, RESET --------------------

  private handleMenuInput(input: InputState): void {
    const itemCount = 7;
    if (input.has('up')) {
      this.menuIdx = (this.menuIdx - 1 + itemCount) % itemCount;
      this.audio.playMenuMove();
      return;
    }
    if (input.has('down')) {
      this.menuIdx = (this.menuIdx + 1) % itemCount;
      this.audio.playMenuMove();
      return;
    }
    if (input.has('confirm')) {
      this.audio.playMenuSelect();
      switch (this.menuIdx) {
        case 0: // Resume
          this.screen = 'tank';
          return;
        case 1: // Options
          this.optionsIdx = 0;
          this.screen = 'options';
          return;
        case 2: // Export Save
          this.exportCode = encodeSaveExportCode(this.save);
          this.exportPage = 0;
          this.screen = 'exportSave';
          return;
        case 3: // Import Save
          this.importBuffer = '';
          this.importError = '';
          this.screen = 'importSave';
          return;
        case 4: // Rename Tank
          this.renameTankBuffer = this.save.tankName;
          this.screen = 'renameTank';
          return;
        case 5: // New Tank
          this.confirmResetYes = false;
          this.screen = 'confirmReset';
          return;
        case 6: // Exit to DOS
          this.persistSave();
          this.exitRequestedCallback?.();
          return;
      }
    }
  }

  public exitRequestedCallback: (() => void) | null = null;

  private handleOptionsInput(input: InputState): void {
    // Hidden Time Machine toggle via letter T
    if (input.wasCodeJustPressed('KeyT')) {
      this.save.timeMachineUnlocked = !this.save.timeMachineUnlocked;
      this.persistSave();
      this.audio.playMenuSelect();
      if (!this.save.timeMachineUnlocked && this.optionsIdx > 3) {
        this.optionsIdx = 3;
      }
      return;
    }

    const totalRows = this.save.timeMachineUnlocked ? 6 : 4;
    if (input.has('up')) {
      this.optionsIdx = (this.optionsIdx - 1 + totalRows) % totalRows;
      this.audio.playMenuMove();
      return;
    }
    if (input.has('down')) {
      this.optionsIdx = (this.optionsIdx + 1) % totalRows;
      this.audio.playMenuMove();
      return;
    }

    const toggle = input.has('confirm') || input.has('left') || input.has('right');
    if (!toggle) return;

    if (this.optionsIdx === 0) {
      this.save.soundEnabled = !this.save.soundEnabled;
      this.audio.playMenuSelect();
      this.persistSave();
    } else if (this.optionsIdx === 1) {
      this.save.bubblesAudioEnabled = !this.save.bubblesAudioEnabled;
      this.audio.playMenuSelect();
      this.persistSave();
    } else if (this.optionsIdx === 2) {
      this.save.careMode = this.save.careMode === 'peaceful' ? 'normal' : 'peaceful';
      this.audio.playMenuSelect();
      this.persistSave();
    } else if (this.optionsIdx === 3) {
      const order: ('auto' | 'on' | 'off')[] = ['auto', 'on', 'off'];
      const cur = order.indexOf(this.save.lightSetting);
      const dir = input.has('left') ? -1 : 1;
      this.save.lightSetting = order[(cur + dir + order.length) % order.length]!;
      this.audio.playMenuSelect();
      this.persistSave();
    } else if (this.optionsIdx === 4 && this.save.timeMachineUnlocked && input.has('confirm')) {
      this.audio.playMenuSelect();
      this.advanceTimeMachine(6);
    } else if (this.optionsIdx === 5 && this.save.timeMachineUnlocked && input.has('confirm')) {
      this.audio.playMenuSelect();
      this.advanceTimeMachine(24);
    }
  }

  public applyPastedSaveText(text: string): void {
    if (this.screen !== 'importSave') return;
    const clean = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length > 0) {
      this.importBuffer = clean.slice(0, 2048);
      this.importError = '';
      this.audio.playMenuMove();
    }
  }

  private handleImportSaveInput(input: InputState): void {
    if (input.wasCodeJustPressed('Backspace')) {
      this.importBuffer = this.importBuffer.slice(0, -1);
      this.importError = '';
      this.audio.playMenuMove();
      return;
    }
    if (input.wasCodeJustPressed('Enter')) {
      const decoded = decodeSaveExportCode(this.importBuffer);
      if (!decoded) {
        this.importError = 'INVALID OR CORRUPT SAVE CODE';
        this.audio.playBlocked();
        return;
      }
      this.save = decoded;
      const away = simulateElapsedTime(this.save, this.nowProvider(), 0.5);
      this.rebuildAlgaePatches();
      this.seedAmbientBubbles();
      this.persistSave();
      this.audio.playPurchaseBeep();
      if (away) {
        this.awaySummary = away;
        this.screen = 'away';
      } else {
        this.screen = 'tank';
        this.showNotice('SAVE IMPORTED SUCCESSFULLY!', 65);
      }
      return;
    }
    const ch = this.readTypedChar(input);
    if (ch && ch !== ' ' && this.importBuffer.length < 2048) {
      this.importBuffer += ch;
      this.importError = '';
      this.audio.playMenuMove();
    }
  }

  private handleRenameTankInput(input: InputState): void {
    if (input.wasCodeJustPressed('Backspace')) {
      this.renameTankBuffer = this.renameTankBuffer.slice(0, -1);
      this.audio.playMenuMove();
      return;
    }
    if (input.wasCodeJustPressed('Enter')) {
      const clean = this.renameTankBuffer.trim().toUpperCase().slice(0, 18);
      if (clean.length > 0) {
        this.save.tankName = clean;
        this.persistSave();
        this.showNotice(`TANK RENAMED: ${clean}`, 55);
      }
      this.screen = 'menu';
      this.audio.playMenuSelect();
      return;
    }
    const ch = this.readTypedChar(input);
    if (ch && this.renameTankBuffer.length < 18) {
      this.renameTankBuffer += ch;
      this.audio.playMenuMove();
    }
  }

  private handleConfirmResetInput(input: InputState): void {
    if (input.has('left') || input.has('right') || input.has('up') || input.has('down')) {
      this.confirmResetYes = !this.confirmResetYes;
      this.audio.playMenuMove();
    } else if (input.wasCodeJustPressed('KeyY')) {
      this.confirmResetYes = true;
      this.performReset();
    } else if (input.wasCodeJustPressed('KeyN')) {
      this.screen = 'menu';
      this.audio.playMenuMove();
    } else if (input.has('confirm')) {
      if (this.confirmResetYes) {
        this.performReset();
      } else {
        this.screen = 'menu';
        this.audio.playMenuMove();
      }
    }
  }

  private performReset(): void {
    clearAquariumSave();
    this.pellets = [];
    this.bubbles = [];
    this.activeEvent = null;
    this.setupName = AQUARIUM_CONFIG.defaultTankName;
    this.setupMode = 'peaceful';
    this.setupFocus = 'name';
    this.screen = 'setup';
    this.audio.playMenuSelect();
  }
}
