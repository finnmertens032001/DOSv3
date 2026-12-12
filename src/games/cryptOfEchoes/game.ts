import type { GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import {
  EVENTS,
  FLOORS,
  ITEMS,
  MONSTERS,
  generateProceduralFloor,
  type Facing,
  type FloorDef,
  type MonsterDef,
} from './data';
import { renderDungeon, type DungeonRenderState } from './renderer';

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const TRANSITION_DURATION = 0.12; // ~120ms smooth step/turn transition

/**
 * Pure simulation core for Crypt of Echoes (decoupled from DOM/Three/CRT).
 * Easily unit-tested via node:test.
 */
export class CryptOfEchoesCore {
  public phase: DungeonRenderState['phase'] = 'explore';
  public floor = 1;
  public floorName = '';
  public map: string[][] = [];
  public visited: boolean[][] = [];
  public logs: string[] = [];
  public clock = 0;

  public player = {
    x: 1,
    y: 4,
    facing: 0 as Facing,
    hp: 36,
    maxHp: 36,
    atk: 7,
    def: 2,
    gold: 10,
    potions: 1,
    hasKey: false,
    keyName: 'BRASS KEY',
    weaponName: 'RUSTY DAGGER',
    armorName: 'LINEN TUNIC',
    slainCount: 0,
  };

  public transition: DungeonRenderState['transition'] = {
    active: false,
    kind: 'none',
    progress: 0,
  };
  private transitionElapsed = 0;

  public combat: DungeonRenderState['combat'] = null;
  private combatMonsterPos: { x: number; y: number } | null = null;
  private prevPos: { x: number; y: number } = { x: 1, y: 4 };

  private currentEventId = 'fountain';
  private currentLootQueue: string[] = [];
  private pendingFlash: { intensity: number; rgb: [number, number, number] | null } | null = null;
  private pendingSounds: string[] = [];

  constructor() {
    this.resetRun();
  }

  public resetRun(): void {
    this.phase = 'explore';
    this.player = {
      x: 1,
      y: 4,
      facing: 0,
      hp: 36,
      maxHp: 36,
      atk: 7,
      def: 2,
      gold: 10,
      potions: 1,
      hasKey: false,
      keyName: 'BRASS KEY',
      weaponName: 'RUSTY DAGGER',
      armorName: 'LINEN TUNIC',
      slainCount: 0,
    };
    this.combat = null;
    this.combatMonsterPos = null;
    this.logs = ['You descend into the Crypt of Echoes.'];
    this.loadFloor(1);
  }

  public loadFloor(floorNum: number): void {
    const def: FloorDef =
      FLOORS.find((f) => f.floor === floorNum) ?? generateProceduralFloor(floorNum);

    this.floor = def.floor;
    this.floorName = def.name;
    this.player.keyName = def.keyName;
    this.player.hasKey = false;
    this.currentEventId = def.eventId;
    this.currentLootQueue = [...def.chestLoot];

    this.map = def.layout.map((row) => row.split(''));
    this.visited = this.map.map((row) => row.map(() => false));

    this.player.x = def.spawn.x;
    this.player.y = def.spawn.y;
    this.player.facing = def.spawn.facing;
    this.prevPos = { x: this.player.x, y: this.player.y };

    // Replace 'P' tile with floor '.' after reading spawn
    if (this.map[this.player.y]?.[this.player.x] === 'P') {
      this.map[this.player.y][this.player.x] = '.';
    }

    this.revealAroundPlayer();
    this.addLog(`Floor ${this.floor}: ${this.floorName}.`);
  }

  public addLog(msg: string): void {
    this.logs.push(msg);
    if (this.logs.length > 24) {
      this.logs.shift();
    }
  }

  private queueSound(sfx: string): void {
    this.pendingSounds.push(sfx);
  }

  private queueFlash(intensity: number, rgb: [number, number, number] | null = null): void {
    this.pendingFlash = { intensity, rgb };
  }

  public drainEffects(): {
    sounds: string[];
    flash: { intensity: number; rgb: [number, number, number] | null } | null;
  } {
    const sounds = this.pendingSounds;
    const flash = this.pendingFlash;
    this.pendingSounds = [];
    this.pendingFlash = null;
    return { sounds, flash };
  }

  private revealAroundPlayer(): void {
    const { x, y, facing } = this.player;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (ny >= 0 && ny < this.visited.length && nx >= 0 && nx < this.visited[0].length) {
          this.visited[ny][nx] = true;
        }
      }
    }
    // Also reveal up to 3 tiles down line of sight
    for (let d = 1; d <= 3; d++) {
      const lx = x + DX[facing] * d;
      const ly = y + DY[facing] * d;
      if (ly < 0 || ly >= this.map.length || lx < 0 || lx >= this.map[0].length) break;
      this.visited[ly][lx] = true;
      if (this.map[ly][lx] === '#' || this.map[ly][lx] === 'D') break;
    }
  }

  public stepTransition(dt: number): void {
    this.clock += dt;
    if (this.transition.active) {
      this.transitionElapsed += dt;
      this.transition.progress = Math.min(1, this.transitionElapsed / TRANSITION_DURATION);
      if (this.transition.progress >= 1) {
        this.transition.active = false;
        this.transition.kind = 'none';
      }
    }
    if (this.combat && this.combat.hitShakeTimer > 0) {
      this.combat.hitShakeTimer = Math.max(0, this.combat.hitShakeTimer - dt);
    }
  }

  private startTransition(kind: DungeonRenderState['transition']['kind']): void {
    this.transition.active = true;
    this.transition.kind = kind;
    this.transition.progress = 0;
    this.transitionElapsed = 0;
  }

  public update(input: InputState, dt: number): void {
    this.stepTransition(dt);

    if (this.phase === 'victory' || this.phase === 'gameover') {
      if (input.has('confirm')) {
        this.queueSound('select');
        this.resetRun();
      }
      return;
    }

    if (this.phase === 'combat') {
      this.updateCombat(input);
      return;
    }

    // Exploration input
    if (input.has('left')) {
      this.player.facing = ((this.player.facing + 3) % 4) as Facing;
      this.startTransition('turnLeft');
      this.revealAroundPlayer();
      this.queueSound('turn');
    } else if (input.has('right')) {
      this.player.facing = ((this.player.facing + 1) % 4) as Facing;
      this.startTransition('turnRight');
      this.revealAroundPlayer();
      this.queueSound('turn');
    } else if (input.has('up')) {
      this.tryMove(DX[this.player.facing], DY[this.player.facing], 'forward');
    } else if (input.has('down')) {
      this.tryMove(-DX[this.player.facing], -DY[this.player.facing], 'back');
    } else if (input.has('strafeLeft')) {
      const leftFacing = (this.player.facing + 3) % 4;
      this.tryMove(DX[leftFacing], DY[leftFacing], 'strafeLeft');
    } else if (input.has('strafeRight')) {
      const rightFacing = (this.player.facing + 1) % 4;
      this.tryMove(DX[rightFacing], DY[rightFacing], 'strafeRight');
    } else if (input.has('num1')) {
      this.usePotionOutOfCombat();
    }
  }

  public usePotionOutOfCombat(): boolean {
    if (this.player.potions <= 0) {
      this.addLog('No potions left.');
      this.queueSound('blocked');
      return false;
    }
    if (this.player.hp >= this.player.maxHp) {
      this.addLog('Health is already full.');
      this.queueSound('blocked');
      return false;
    }
    this.player.potions--;
    const heal = ITEMS.potion.power;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
    this.addLog(`Drank Elixir Vial (+${heal} HP).`);
    this.queueSound('pickup');
    this.queueFlash(0.45);
    return true;
  }

  public tryMove(dx: number, dy: number, kind: DungeonRenderState['transition']['kind']): boolean {
    const nx = this.player.x + dx;
    const ny = this.player.y + dy;
    if (ny < 0 || ny >= this.map.length || nx < 0 || nx >= this.map[0].length) {
      this.queueSound('blocked');
      return false;
    }

    const tile = this.map[ny][nx];
    if (tile === '#') {
      this.addLog('Stone wall blocks your path.');
      this.queueSound('blocked');
      return false;
    }

    if (tile === 'D') {
      if (!this.player.hasKey) {
        this.addLog(`Locked! Requires ${this.player.keyName}.`);
        this.queueSound('blocked');
        return false;
      }
      this.map[ny][nx] = '.';
      this.player.hasKey = false;
      this.addLog(`Unlocked door with ${this.player.keyName}!`);
      this.queueSound('door');
      this.queueFlash(0.75);
      // Step into doorway
    }

    this.prevPos = { x: this.player.x, y: this.player.y };
    this.player.x = nx;
    this.player.y = ny;
    this.startTransition(kind);
    this.revealAroundPlayer();
    this.queueSound('step');

    this.handleTileArrival(nx, ny, tile);
    return true;
  }

  private handleTileArrival(x: number, y: number, tile: string): void {
    if (tile === 'K') {
      this.player.hasKey = true;
      this.map[y][x] = '.';
      this.addLog(`Found the ${this.player.keyName}!`);
      this.queueSound('pickup');
      this.queueFlash(0.65);
    } else if (tile === 'C') {
      this.map[y][x] = '.';
      const lootId = this.currentLootQueue.shift() ?? 'gold_pouch';
      const item = ITEMS[lootId] ?? ITEMS.gold_pouch;
      this.applyLoot(item.id);
      this.queueSound('pickup');
      this.queueFlash(0.6);
    } else if (tile === 'E') {
      this.map[y][x] = '.';
      const ev = EVENTS[this.currentEventId] ?? EVENTS.fountain;
      if (ev.heal) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + ev.heal);
      }
      if (ev.gold) this.player.gold += ev.gold;
      if (ev.atkBonus) this.player.atk += ev.atkBonus;
      this.addLog(`${ev.title}: ${ev.message}`);
      this.queueSound('pickup');
      this.queueFlash(0.5);
    } else if (tile === 'S') {
      if (this.floor < 3) {
        this.addLog(`Descending to Floor ${this.floor + 1}...`);
        this.queueSound('door');
        this.queueFlash(0.8);
        this.loadFloor(this.floor + 1);
      } else {
        this.phase = 'victory';
        this.addLog('You claimed the Iron Crown!');
        this.queueSound('victory');
        this.queueFlash(1.0);
      }
    } else if (tile === '1' || tile === '2' || tile === '3' || tile === 'B') {
      const monsterKey =
        tile === '1' ? 'rat' : tile === '2' ? 'skeleton' : tile === '3' ? 'ghoul' : 'lich_boss';
      this.startCombat(MONSTERS[monsterKey], x, y);
    }
  }

  private applyLoot(itemId: string): void {
    const item = ITEMS[itemId];
    if (!item) return;
    if (item.kind === 'potion') {
      this.player.potions++;
      this.addLog(`Chest: ${item.name} (+1 potion).`);
    } else if (item.kind === 'weapon') {
      this.player.atk += item.power;
      this.player.weaponName = item.name;
      this.addLog(`Equipped ${item.name} (${item.description})`);
    } else if (item.kind === 'armor') {
      this.player.def += item.power;
      this.player.armorName = item.name;
      this.addLog(`Equipped ${item.name} (${item.description})`);
    } else if (item.kind === 'gold') {
      this.player.gold += item.power;
      this.addLog(`Chest: ${item.power} Gold.`);
    }
  }

  public startCombat(monster: MonsterDef, mx: number, my: number): void {
    this.phase = 'combat';
    this.combatMonsterPos = { x: mx, y: my };
    this.combat = {
      monster,
      monsterHp: monster.hp,
      monsterMaxHp: monster.hp,
      selectedAction: 0,
      defending: false,
      hitShakeTimer: 0,
      turnMessage: monster.taunt,
    };
    this.addLog(monster.taunt);
    this.queueFlash(monster.isBoss ? 0.95 : 0.7);
  }

  private updateCombat(input: InputState): void {
    if (!this.combat) return;

    if (input.has('up')) {
      this.combat.selectedAction = (this.combat.selectedAction + 2) % 4;
      this.queueSound('menuMove');
    } else if (input.has('down')) {
      this.combat.selectedAction = (this.combat.selectedAction + 2) % 4;
      this.queueSound('menuMove');
    } else if (input.has('left')) {
      this.combat.selectedAction = (this.combat.selectedAction + 3) % 4;
      this.queueSound('menuMove');
    } else if (input.has('right')) {
      this.combat.selectedAction = (this.combat.selectedAction + 1) % 4;
      this.queueSound('menuMove');
    } else if (input.has('num1')) {
      this.executeCombatAction(0);
    } else if (input.has('num2')) {
      this.executeCombatAction(1);
    } else if (input.has('num3')) {
      this.executeCombatAction(2);
    } else if (input.has('num4')) {
      this.executeCombatAction(3);
    } else if (input.has('confirm')) {
      this.executeCombatAction(this.combat.selectedAction);
    }
  }

  public executeCombatAction(actionIndex: number): void {
    if (!this.combat) return;
    this.combat.selectedAction = actionIndex;
    this.combat.defending = false;

    if (actionIndex === 0) {
      // Attack
      const dmg = Math.max(2, this.player.atk - this.combat.monster.def + (Math.random() < 0.25 ? 2 : 0));
      this.combat.monsterHp = Math.max(0, this.combat.monsterHp - dmg);
      this.combat.hitShakeTimer = 0.22;
      this.addLog(`You strike ${this.combat.monster.name} for ${dmg} DMG!`);
      this.queueSound('hit');
      this.queueFlash(0.8);

      if (this.combat.monsterHp <= 0) {
        this.handleMonsterDefeated();
        return;
      }
    } else if (actionIndex === 1) {
      // Defend
      this.combat.defending = true;
      this.addLog('You raise your guard (+DEF this turn).');
      this.queueSound('turn');
    } else if (actionIndex === 2) {
      // Use Item (Potion)
      if (this.player.potions <= 0) {
        this.addLog('No Elixir Vials remaining!');
        this.queueSound('blocked');
        return;
      }
      this.player.potions--;
      const heal = ITEMS.potion.power;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
      this.addLog(`Elixir restores ${heal} HP.`);
      this.queueSound('pickup');
      this.queueFlash(0.5);
    } else if (actionIndex === 3) {
      // Flee
      if (this.combat.monster.isBoss) {
        this.addLog('Cannot flee from the Echo Lich!');
        this.queueSound('blocked');
      } else {
        this.player.x = this.prevPos.x;
        this.player.y = this.prevPos.y;
        this.combat = null;
        this.combatMonsterPos = null;
        this.phase = 'explore';
        this.addLog('You retreat back into the corridor.');
        this.queueSound('step');
        return;
      }
    }

    // Monster counter-attack
    this.performEnemyTurn();
  }

  private performEnemyTurn(): void {
    if (!this.combat) return;
    const m = this.combat.monster;
    const defBonus = this.combat.defending ? Math.ceil(this.player.def * 1.5) + 2 : this.player.def;
    const rawDmg = Math.max(1, m.atk - defBonus);
    this.player.hp = Math.max(0, this.player.hp - rawDmg);
    this.addLog(`${m.name} hits you for ${rawDmg} DMG!`);
    this.queueSound('hurt');
    this.queueFlash(0.95);

    if (this.player.hp <= 0) {
      this.combat = null;
      this.phase = 'gameover';
      this.addLog('You have fallen in the crypt.');
      this.queueSound('defeat');
      this.queueFlash(1.0);
    }
  }

  private handleMonsterDefeated(): void {
    if (!this.combat) return;
    const m = this.combat.monster;
    const goldDrop = m.goldMin + Math.floor(Math.random() * (m.goldMax - m.goldMin + 1));
    this.player.gold += goldDrop;
    this.player.slainCount++;

    if (this.combatMonsterPos) {
      this.map[this.combatMonsterPos.y][this.combatMonsterPos.x] = '.';
    }

    this.addLog(`Defeated ${m.name}! (+${goldDrop} Gold)`);
    this.queueFlash(m.isBoss ? 1.0 : 0.75);
    this.queueSound(m.isBoss ? 'victory' : 'pickup');

    this.combat = null;
    this.combatMonsterPos = null;
    this.phase = 'explore';
  }

  public getRenderState(): DungeonRenderState {
    return {
      phase: this.phase,
      floor: this.floor,
      floorName: this.floorName,
      map: this.map,
      visited: this.visited,
      player: { ...this.player },
      transition: { ...this.transition },
      combat: this.combat ? { ...this.combat } : null,
      logs: this.logs,
      clock: this.clock,
    };
  }
}

/**
 * LAYER 3: GAME MODULE EXPORT ("CRYPT OF ECHOES")
 * Implements the Layer 2 GameModule interface without touching CRT code.
 */
export class CryptOfEchoesGame implements GameModule {
  public readonly id = 'crypt';
  public readonly title = 'CRYPT OF ECHOES';
  public readonly subtitle = '3D ASCII DUNGEON';
  public readonly available = true;

  public core = new CryptOfEchoesCore();
  private ctx: GameContext | null = null;
  private pendingFlashForRender: { intensity: number; rgb: [number, number, number] | null } | null = null;

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.pendingFlashForRender = null;
    this.core.resetRun();
  }

  public update(input: InputState, dt: number): void {
    this.core.update(input, dt);
    const { sounds, flash } = this.core.drainEffects();
    if (flash) {
      if (!this.pendingFlashForRender || flash.intensity > this.pendingFlashForRender.intensity) {
        this.pendingFlashForRender = flash;
      }
    }
    if (this.ctx) {
      for (const s of sounds) {
        switch (s) {
          case 'step':
            this.ctx.audio.playStep();
            break;
          case 'turn':
            this.ctx.audio.playTurn();
            break;
          case 'blocked':
            this.ctx.audio.playBlocked();
            break;
          case 'door':
            this.ctx.audio.playDoorOpen();
            break;
          case 'pickup':
            this.ctx.audio.playPickup();
            break;
          case 'hit':
            this.ctx.audio.playHit();
            break;
          case 'hurt':
            this.ctx.audio.playHurt();
            break;
          case 'menuMove':
            this.ctx.audio.playMenuMove();
            break;
          case 'select':
            this.ctx.audio.playMenuSelect();
            break;
          case 'victory':
            this.ctx.audio.playVictory();
            break;
          case 'defeat':
            this.ctx.audio.playDefeat();
            break;
        }
      }
    }
  }

  public render(grid: CharGrid): void {
    if (this.pendingFlashForRender) {
      grid.triggerFlash(this.pendingFlashForRender.intensity, this.pendingFlashForRender.rgb);
      this.pendingFlashForRender = null;
    }
    renderDungeon(grid, this.core.getRenderState());
  }

  public exit(): void {
    this.ctx = null;
  }
}
