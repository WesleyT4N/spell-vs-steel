// Expedition: the roguelike run. Three acts (the Forest, the Crypt, the Volcano), each a seeded branching map of
// fights, elites, rest stops and a shop with a boss on top; a spell deck drafted as you go, gold and relics.
// The run is saved between steps (see saveRun), so a player can leave and pick it up later.
import { CARDS, MAX_COPIES, type CardDef } from './cards';
import { starterDeck, deckSize, countRarity, toList, DECK_SIZE, MAX_LEGENDARIES, type DeckCounts } from './deck';
import { seeded, randomSeed } from './rng';
import { TUNING } from './tuning';
import type { ClassId } from '../art/sprites';
import { Battle } from './battle';
import { setupPack, MOBS } from './mobs';
import { getSave, setSave } from '../engine/save';
import { PLAYABLE } from './classes';
import { pickEvents, EVENTS } from './expeditionEvents';
import { loadMeta, ownsRelic, boostValue, heatMobs, starterOf, MAX_HEAT, type Meta } from './expeditionMeta';

export type NodeKind = 'fight' | 'elite' | 'rest' | 'shop' | 'event' | 'boss';

export interface MapNode {
  id: number;
  floor: number;
  /** Lane 0..2, left to right. */
  lane: number;
  kind: NodeKind;
  /** Ids of the nodes on the next floor this one leads to. */
  next: number[];
  /** Monster ids for fight, elite and boss nodes. */
  pack: string[];
  /** The event's id, for event nodes (src/game/expeditionEvents.ts). */
  event?: string;
}

/** `camp`: bought at the BASE CAMP before it can drop in runs. */
export interface Relic { id: string; name: string; text: string; camp?: boolean }
export const RELICS: Relic[] = [
  { id: 'heartwood', name: 'HEARTWOOD', text: '+10% MAX HP' },
  { id: 'whetstone', name: 'WHETSTONE', text: 'YOU DEAL +10% DAMAGE' },
  { id: 'ironbark', name: 'IRONBARK', text: 'START FIGHTS WITH A 400 SHIELD' },
  { id: 'drum', name: 'BATTLE DRUM', text: 'START FIGHTS WITH +2 RESOURCE' },
  { id: 'tally', name: "HUNTER'S TALLY", text: '+5 GOLD AFTER EVERY FIGHT' },
  { id: 'sapflask', name: 'SAP FLASK', text: 'HEAL 5% AFTER EVERY FIGHT' },
  { id: 'clover', name: 'LUCKY CLOVER', text: 'SPELL REWARDS SHOW 4 CHOICES' },
  { id: 'moonwell', name: 'MOONWELL', text: 'REST STOPS HEAL 50%' },
  // bought at the camp, then found in runs
  { id: 'badge', name: "MERCHANT'S BADGE", text: 'SHOP PRICES -20%', camp: true },
  { id: 'idol', name: 'GOLDEN IDOL', text: '+25% GOLD FROM FIGHTS', camp: true },
  { id: 'chest', name: 'WAR CHEST', text: '+40 GOLD AT THE START OF EACH ACT', camp: true },
  { id: 'phoenix', name: 'PHOENIX FEATHER', text: 'LOSE A FIGHT: BACK TO THE MAP ON 20% HP INSTEAD (ONCE)', camp: true },
  { id: 'magnet', name: 'COIN MAGNET', text: 'SKIPPING A SPELL GIVES 30 GOLD', camp: true },
  { id: 'boots', name: 'TRAIL BOOTS', text: 'HEAL 3% ON EVERY NEW FLOOR', camp: true },
  { id: 'giantbelt', name: "GIANT'S BELT", text: '+20% MAX HP, SHOPS COST +20%', camp: true },
  { id: 'glass', name: 'GLASS EDGE', text: '+20% DAMAGE, -15% MAX HP', camp: true },
  { id: 'bounty', name: 'BOUNTY POSTER', text: 'ELITES GIVE +40 GOLD', camp: true },
  { id: 'root', name: 'RENEWAL ROOT', text: '+5% MAX HP AFTER EVERY ACT BOSS', camp: true },
];
/** Relics that can turn up in a run: the base ones, and the camp ones bought. */
export const relicPool = (meta: Meta = loadMeta()): Relic[] => RELICS.filter(r => !r.camp || ownsRelic(meta, r.id));
export const relicOf = (id: string): Relic => RELICS.find(r => r.id === id) ?? RELICS[0];

export const FLOORS = 7;
export const BOSS_FLOOR = FLOORS;
export const PRICE = { common: 40, uncommon: 70, legendary: 150, relic: 120, remove: 60 };
export const REST_HEAL = 0.3;

export interface RunStats { fights: number; elites: number; kills: number; dealt: number; taken: number; secs: number; floors: number }

export interface ExpeditionRun {
  cls: ClassId;
  skin: string;
  seed: number;
  /** 0 the Forest, 1 the Crypt, 2 the Volcano. */
  act: number;
  map: MapNode[];
  /** The node you stand on (-1 before the first floor). */
  at: number;
  /** Nodes already cleared, in order. */
  path: number[];
  hp: number;
  maxHp: number;
  gold: number;
  deck: DeckCounts;
  relics: string[];
  /** Events already placed on this run's maps, so none comes up twice. */
  events: string[];
  removeCost: number;
  stats: RunStats;
  /** Rolls for rewards and shops, apart from the map's so a map plays the same whatever you buy. */
  roll: ReturnType<typeof seeded>;
  /** Heat step (0 = none), the camp starting deck ('' = the class's basic one), and boss pay earned so far. */
  heat: number;
  starter: string;
  earned: number;
  /** Damage multiplier from camp boosts, fixed when the run starts. */
  edge: number;
  /** Rest-stop heal added by camp boosts. */
  mending: number;
  /** The win opened a new Heat step (shown at the end; not saved). */
  heatUp?: boolean;
  /** How the run ended. */
  over: '' | 'dead' | 'won';
}

export const has = (run: ExpeditionRun, relic: string): boolean => run.relics.includes(relic);

/**
 * The Expedition starter: about half of the class starter's commons, 10 spells. No Legendary or Mythic: those
 * are found on the way.
 */
export function expeditionStarter(cls: ClassId): DeckCounts {
  const out: DeckCounts = {};
  let n = 0;
  for (const [id, k] of Object.entries(starterDeck(cls))) {
    if (CARDS[id]?.rarity !== 'common' || n >= 10) continue;
    const take = Math.min(10 - n, Math.max(1, Math.floor(k / 2)));
    out[id] = take;
    n += take;
  }
  return out;
}

// ---------- the map ----------

/** One act: its stage, its packs (early floors, later floors, elites) and its boss. */
export interface Act { id: string; name: string; stage: string; early: string[][]; late: string[][]; elites: string[][]; boss: string }

export const ACTS: Act[] = [
  {
    id: 'forest', name: 'THE FOREST', stage: 'elderwood', boss: 'oakheart',
    early: [['stumpkin'], ['wolf'], ['stumpkin', 'webspinner'], ['wolf', 'wolf'], ['stumpkin', 'stumpkin']],
    late: [['stumpkin', 'webspinner', 'wolf'], ['barkguard', 'wisp'], ['barkguard', 'stumpkin', 'wisp'], ['wolf', 'wolf', 'webspinner'], ['webspinner', 'stumpkin', 'wisp']],
    elites: [['alpha'], ['thornmother']],
  },
  {
    id: 'crypt', name: 'THE CRYPT', stage: 'crypt', boss: 'boneking',
    early: [['skelarcher', 'rattler'], ['rattler', 'rattler'], ['ghoul', 'skelarcher'], ['ghoul', 'rattler'], ['skelarcher', 'skelarcher']],
    late: [['ghoul', 'banshee', 'rattler'], ['gravebell', 'ghoul', 'skelarcher'], ['banshee', 'skelarcher', 'skelarcher'], ['gravebell', 'rattler', 'rattler'], ['banshee', 'ghoul', 'ghoul']],
    elites: [['deathknight'], ['colossus']],
  },
  {
    id: 'volcano', name: 'THE VOLCANO', stage: 'emberforge', boss: 'emberwyrm',
    early: [['salamander', 'imp'], ['imp', 'imp'], ['salamander', 'emberbat'], ['golem'], ['emberbat', 'emberbat']],
    late: [['golem', 'imp', 'shaman'], ['salamander', 'salamander', 'shaman'], ['emberbat', 'emberbat', 'imp'], ['golem', 'emberbat', 'imp'], ['shaman', 'salamander', 'imp']],
    elites: [['drakerider'], ['titan']],
  },
];
export const actOf = (run: ExpeditionRun): Act => ACTS[run.act] ?? ACTS[0];
/** The Forest's packs (kept for the screens and the balance check). */
export const EARLY = ACTS[0].early, LATE = ACTS[0].late, ELITES = ACTS[0].elites;
const pick = <T>(list: T[], rand: () => number): T => list[Math.floor(rand() * list.length)];

/**
 * Seven floors, three lanes, the boss above. Each node leads to the one straight above and sometimes a
 * neighbor; every node can be reached. Floor 1 is all fights, the floor under the boss all rest stops.
 */
export function makeMap(seed: number, act = 0, heat = 0, seenEvents: string[] = []): MapNode[] {
  const A = ACTS[act] ?? ACTS[0];
  const rand = seeded((seed + act * 7919) ^ 0x5eed);
  const nodes: MapNode[] = [];
  const grid: MapNode[][] = [];
  let elites = 0, shop = false;
  for (let fl = 0; fl < FLOORS; fl++) {
    grid[fl] = [];
    for (let lane = 0; lane < 3; lane++) {
      let kind: NodeKind = 'fight';
      if (fl === FLOORS - 1) kind = 'rest';
      else if (fl >= 2) {
        const r = rand();
        if (!shop && fl <= 4 && r < 0.2) { kind = 'shop'; shop = true; }
        else if (elites < (heat >= 2 ? 3 : 2) && fl >= 2 && r > (heat >= 2 ? 0.6 : 0.72)) { kind = 'elite'; elites++; }
        else if (fl === 3 && r < 0.38) kind = 'rest';
      }
      const pack = kind === 'fight' ? pick(fl < 3 ? A.early : A.late, rand).slice() : kind === 'elite' ? pick(A.elites, rand).slice() : [];
      // Heat 8: later packs short of three bring one more of the act's early monsters
      if (heat >= 8 && kind === 'fight' && fl >= 3 && pack.length < 3) pack.push(pick(pick(A.early, rand), rand));
      const n: MapNode = { id: nodes.length, floor: fl, lane, kind, next: [], pack };
      nodes.push(n);
      grid[fl].push(n);
    }
  }
  // make sure the act has its shop and at least one elite
  if (!shop) { const n = grid[3][Math.floor(rand() * 3)]; n.kind = 'shop'; n.pack = []; }
  // Heat 2: at least two elites an act
  if (heat >= 2 && nodes.filter(n => n.kind === 'elite').length < 2) { const n = grid[5].find(x => x.kind === 'fight'); if (n) { n.kind = 'elite'; n.pack = pick(A.elites, rand).slice(); } }
  if (!nodes.some(n => n.kind === 'elite')) {
    // never over the shop
    const spots = grid[4].filter(n => n.kind !== 'shop'), n = spots[Math.floor(rand() * spots.length)];
    n.kind = 'elite'; n.pack = pick(A.elites, rand).slice();
  }
  // three or four event rooms in place of fights, on floors 2 to 6, at most one a floor
  const floors = [1, 2, 3, 4, 5].filter(fl => grid[fl].some(n => n.kind === 'fight'));
  for (let i = floors.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [floors[i], floors[j]] = [floors[j], floors[i]]; }
  const ids = pickEvents(A.id, rand() < 0.5 ? 3 : 4, rand, seenEvents);
  ids.forEach((id, i) => {
    const fl = floors[i];
    if (fl === undefined) return;
    const fights = grid[fl].filter(n => n.kind === 'fight'), n = fights[Math.floor(rand() * fights.length)];
    n.kind = 'event'; n.pack = []; n.event = id;
  });
  const boss: MapNode = { id: nodes.length, floor: BOSS_FLOOR, lane: 1, kind: 'boss', next: [], pack: [A.boss] };
  nodes.push(boss);
  for (let fl = 0; fl < FLOORS - 1; fl++) {
    for (const n of grid[fl]) {
      n.next.push(grid[fl + 1][n.lane].id);
      const side = n.lane === 0 ? 1 : n.lane === 2 ? -1 : rand() < 0.5 ? -1 : 1;
      if (rand() < 0.5) n.next.push(grid[fl + 1][n.lane + side].id);
    }
  }
  for (const n of grid[FLOORS - 1]) n.next.push(boss.id);
  return nodes;
}

/** The nodes you may step to next. */
export function choices(run: ExpeditionRun): MapNode[] {
  if (run.at < 0) return run.map.filter(n => n.floor === 0);
  return run.map[run.at].next.map(id => run.map[id]);
}

export interface RunSetup { heat?: number; starter?: string }

/** A fresh run. Camp boosts apply; `starter` must be a camp starting deck of this class (else the basic one). */
export function newRun(cls: ClassId, skin: string, seed = randomSeed(), setup: RunSetup = {}, meta: Meta = loadMeta()): ExpeditionRun {
  const heat = Math.max(0, Math.min(MAX_HEAT, Math.floor(setup.heat ?? 0)));
  const maxHp = Math.round(TUNING.hp[cls] * (1 + boostValue(meta, 'hide')));
  const st = setup.starter ? starterOf(setup.starter) : null;
  const starter = st && st.cls === cls ? st : null;
  const run: ExpeditionRun = {
    cls, skin, seed, act: 0, map: [], at: -1, path: [],
    hp: maxHp, maxHp, gold: 50 + boostValue(meta, 'purse') - (heat >= 3 ? 25 : 0),
    deck: starter ? { ...starter.cards } : expeditionStarter(cls), relics: [], events: [], removeCost: PRICE.remove,
    stats: { fights: 0, elites: 0, kills: 0, dealt: 0, taken: 0, secs: 0, floors: 0 },
    roll: seeded(seed ^ 0xa11),
    heat, starter: starter?.id ?? '', earned: 0, edge: 1 + boostValue(meta, 'edge'), mending: boostValue(meta, 'mending'),
    over: '',
  };
  setMap(run);
  return run;
}

/** Lay out the current act's map and note its events as seen. */
function setMap(run: ExpeditionRun): void {
  run.map = makeMap(run.seed, run.act, run.heat, run.events);
  for (const n of run.map) if (n.event) run.events.push(n.event);
}

/** Shop price multiplier: Heat 3, the badge and the belt. */
export const priceMult = (run: ExpeditionRun): number =>
  (run.heat >= 3 ? 1.15 : 1) * (has(run, 'badge') ? 0.8 : 1) * (has(run, 'giantbelt') ? 1.2 : 1);

/** Share of max HP a rest stop heals. */
export const restShare = (run: ExpeditionRun): number =>
  has(run, 'moonwell') ? 0.5 + run.mending : REST_HEAL - (run.heat >= 5 ? 0.1 : 0) + run.mending;

/** Gold for skipping a spell reward. */
export const skipGold = (run: ExpeditionRun): number => (has(run, 'magnet') ? 30 : 10);

/** After an act's boss: the next act's map, and a full heal. False after the last act (the run is won). */
export function nextAct(run: ExpeditionRun): boolean {
  if (run.act >= ACTS.length - 1) return false;
  run.act++;
  setMap(run);
  run.at = -1;
  run.path = [];
  if (has(run, 'root')) run.maxHp += Math.round(run.maxHp * 0.05);
  // Heat 7: only up to 75% between acts
  run.hp = run.heat >= 7 ? Math.max(run.hp, Math.round(run.maxHp * 0.75)) : run.maxHp;
  if (has(run, 'chest')) run.gold += 40;
  return true;
}

/** Floors in the whole run, and floors cleared so far (for the run-over stats). */
export const RUN_FLOORS = ACTS.length * (BOSS_FLOOR + 1);

// ---------- rewards ----------

/** Can one more copy of `card` go into the run's deck? */
export function canTake(run: ExpeditionRun, card: CardDef): boolean {
  const have = run.deck[card.id] ?? 0;
  if (deckSize(run.deck) >= DECK_SIZE || have >= MAX_COPIES[card.rarity]) return false;
  if (card.rarity === 'legendary' && countRarity(run.deck, 'legendary') >= MAX_LEGENDARIES) return false;
  return card.rarity !== 'mythic';
}

/** Spell choices after a win: common/uncommon odds by node, Legendaries from the boss. No repeats. */
export function spellChoices(run: ExpeditionRun, kind: NodeKind, n = (has(run, 'clover') ? 4 : 3) - (run.heat >= 9 ? 1 : 0)): string[] {
  const pool = Object.values(CARDS).filter(c => c.cls === run.cls && canTake(run, c));
  const out: string[] = [];
  for (let tries = 0; out.length < n && tries < 80; tries++) {
    const r = run.roll();
    const rarity = kind === 'boss' ? 'legendary' : kind === 'elite' ? (r < 0.5 ? 'common' : r < 0.9 ? 'uncommon' : 'legendary') : r < 0.7 ? 'common' : 'uncommon';
    const of = pool.filter(c => c.rarity === rarity && !out.includes(c.id));
    const from = of.length ? of : pool.filter(c => !out.includes(c.id) && c.rarity !== 'legendary');
    if (!from.length) break;
    out.push(pick(from, run.roll).id);
  }
  return out;
}

export function goldFor(run: ExpeditionRun, kind: NodeKind): number {
  const base = kind === 'boss' ? 100 : kind === 'elite' ? 40 : 15 + Math.floor(run.roll() * 11);
  return Math.round(base * (has(run, 'idol') ? 1.25 : 1)) + (has(run, 'tally') ? 5 : 0) + (kind === 'elite' && has(run, 'bounty') ? 40 : 0);
}

/** A relic you don't have yet (null when you have them all). */
export function rollRelic(run: ExpeditionRun, not: string[] = []): string | null {
  const left = relicPool().filter(r => !run.relics.includes(r.id) && !not.includes(r.id));
  return left.length ? pick(left, run.roll).id : null;
}

export function addRelic(run: ExpeditionRun, id: string): void {
  if (run.relics.includes(id)) return;
  run.relics.push(id);
  const grow = id === 'heartwood' ? 0.1 : id === 'giantbelt' ? 0.2 : id === 'glass' ? -0.15 : 0;
  if (grow) {
    const more = Math.round(run.maxHp * grow);
    run.maxHp += more;
    run.hp = Math.max(1, Math.min(run.maxHp, run.hp + more));
  }
}

export function addSpell(run: ExpeditionRun, id: string): void { run.deck[id] = (run.deck[id] ?? 0) + 1; }
export function removeSpell(run: ExpeditionRun, id: string): void {
  if (!run.deck[id]) return;
  run.deck[id]--;
  if (!run.deck[id]) delete run.deck[id];
}
export const deckList = (run: ExpeditionRun): string[] => toList(run.deck);
export const heal = (run: ExpeditionRun, share: number): number => {
  const before = run.hp;
  run.hp = Math.min(run.maxHp, run.hp + Math.round(run.maxHp * share));
  return run.hp - before;
};

export interface ShopItem { kind: 'spell' | 'relic' | 'remove'; id: string; price: number; sold: boolean }

/** Three spells (two commons, an uncommon or Legendary), two relics, and a spell removal. */
export function stock(run: ExpeditionRun): ShopItem[] {
  const pool = Object.values(CARDS).filter(c => c.cls === run.cls && canTake(run, c));
  const items: ShopItem[] = [];
  const add = (rarity: CardDef['rarity']): void => {
    const of = pool.filter(c => c.rarity === rarity && !items.some(i => i.id === c.id));
    if (of.length) { const c = pick(of, run.roll); items.push({ kind: 'spell', id: c.id, price: Math.round((PRICE[rarity as 'common'] ?? 40) * priceMult(run)), sold: false }); }
  };
  add('common'); add('common'); add(run.roll() < 0.35 ? 'legendary' : 'uncommon');
  const r1 = rollRelic(run), r2 = rollRelic(run, r1 ? [r1] : []);
  for (const r of [r1, r2]) if (r) items.push({ kind: 'relic', id: r, price: Math.round(PRICE.relic * priceMult(run)), sold: false });
  items.push({ kind: 'remove', id: 'remove', price: Math.round(run.removeCost * priceMult(run)), sold: false });
  return items;
}

// ---------- fights ----------

/**
 * A fight for the run: your fighter with the run's deck and HP against a pack. Relics that act in battle
 * are applied here. The right-hand fighter the Battle builds is replaced by the pack.
 */
export function makeFight(run: ExpeditionRun, pack: string[], seed = randomSeed(), tier = 1): Battle {
  const b = new Battle({ cls: run.cls, deck: deckList(run), name: 'YOU', skin: run.skin }, { cls: run.cls === 'warrior' ? 'mage' : 'warrior', deck: [], name: 'PACK' }, seed);
  setupPack(b, pack, tier);
  const me = b.f[0];
  me.maxHp = run.maxHp;
  me.hp = Math.max(1, run.hp);
  me.power = run.edge * (has(run, 'whetstone') ? 1.1 : 1) * (has(run, 'glass') ? 1.2 : 1);
  // Heat: tougher monsters (a monster's tier multiplies all its damage)
  const h = heatMobs(run.heat, ACTS.some(a => pack.includes(a.boss)));
  if (h.hp !== 1 || h.dmg !== 1) for (const m of b.mobs) {
    m.hp = m.maxHp = Math.round(m.maxHp * h.hp);
    if (m.mob) m.mob.tier *= h.dmg;
  }
  if (has(run, 'ironbark')) b.addShield(me, 'barrier', 400, 30);
  if (has(run, 'drum')) me.res = Math.min(Math.max(me.resMax, 5), me.res + 2);
  return b;
}

/** The pack an event room's fight choice brings (null when the node is no event, or its event has no fight). */
export function eventFightPack(node: MapNode | undefined): string[] | null {
  const ev = node?.kind === 'event' ? EVENTS.find(e => e.id === node.event) : undefined;
  return ev?.choices.find(c => c.outcome?.fight)?.outcome?.fight?.slice() ?? null;
}

// ---------- saving the run ----------

/**
 * Where a saved run picks up. `map`: choosing the next node. `node`: inside the node you stand on (a fight starts
 * over from the HP you came in with, a rest stop opens again). `shop`: the shop, with what it had and what was sold.
 * `reward`: the spoils after a win (gold and any relic already added), still to pick a spell. `eventFight`: the
 * fight an event room's choice started (an event room itself saves as `node` until a choice is made, then `map`).
 */
export type RunSpot =
  | { at: 'map' }
  | { at: 'node' }
  | { at: 'shop'; items: ShopItem[] }
  | { at: 'reward'; gold: number; relic: string | null; offer: string[] }
  | { at: 'eventFight' };

/** Bump when the saved run changes shape. Older saved runs are dropped (they are short-lived), newer ones too. */
export const RUN_SAVE_VERSION = 1;

/** A run as plain data: the reward/shop roller becomes its state. */
type RunData = Omit<ExpeditionRun, 'roll'> & { rollState: number };
interface SavedRun { v: number; savedAt: number; run: RunData; spot: RunSpot }

/** Save the run at `spot`. Finished runs are never saved (they clear the save instead). */
export function saveRun(run: ExpeditionRun, spot: RunSpot): void {
  if (run.over) { clearRun(); return; }
  const { roll, ...rest } = run;
  const saved: SavedRun = { v: RUN_SAVE_VERSION, savedAt: Date.now(), run: { ...structuredClone(rest), rollState: roll.state() }, spot: structuredClone(spot) };
  setSave('expedition', saved as unknown as Record<string, unknown>);
}

/** Forget the saved run (it ended, or was abandoned). */
export function clearRun(): void {
  if (getSave('expedition') !== null) setSave('expedition', null);
}

export const hasSavedRun = (): boolean => getSave('expedition') !== null;

type O = Record<string, unknown>;
const isO = (v: unknown): v is O => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, lo = 0, hi = Number.MAX_SAFE_INTEGER): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

function readNode(v: unknown, i: number, size: number): MapNode | null {
  if (!isO(v) || v.id !== i || !int(v.floor, 0, BOSS_FLOOR) || !int(v.lane, 0, 2)) return null;
  if (!['fight', 'elite', 'rest', 'shop', 'event', 'boss'].includes(v.kind as string)) return null;
  if (!Array.isArray(v.next) || !v.next.every(n => int(n, 0, size - 1)) || !strs(v.pack) || !v.pack.every(id => MOBS[id])) return null;
  if (v.kind === 'event' && !EVENTS.some(e => e.id === v.event)) return null;
  const n: MapNode = { id: i, floor: v.floor, lane: v.lane, kind: v.kind as NodeKind, next: v.next as number[], pack: v.pack };
  if (v.kind === 'event') n.event = v.event as string;
  return n;
}

function readSpot(v: unknown): RunSpot | null {
  if (!isO(v)) return null;
  if (v.at === 'map' || v.at === 'node' || v.at === 'eventFight') return { at: v.at };
  if (v.at === 'shop' && Array.isArray(v.items)) {
    const items: ShopItem[] = [];
    for (const it of v.items) {
      if (!isO(it) || !['spell', 'relic', 'remove'].includes(it.kind as string) || typeof it.id !== 'string' || !int(it.price) || typeof it.sold !== 'boolean') return null;
      if (it.kind === 'spell' && !CARDS[it.id]) continue;
      if (it.kind === 'relic' && !RELICS.some(r => r.id === it.id)) continue;
      items.push({ kind: it.kind as ShopItem['kind'], id: it.id, price: it.price, sold: it.sold });
    }
    return { at: 'shop', items };
  }
  if (v.at === 'reward' && int(v.gold) && (v.relic === null || typeof v.relic === 'string') && strs(v.offer)) {
    return { at: 'reward', gold: v.gold, relic: v.relic as string | null, offer: v.offer.filter(id => CARDS[id]) };
  }
  return null;
}

/**
 * The saved run, checked field by field (an old build's save, a hand edit, a mod that is now off). Anything that
 * doesn't hold together drops the save rather than starting a broken run. Spells and relics that no longer exist
 * are left out.
 */
export function loadRun(): { run: ExpeditionRun; spot: RunSpot; savedAt: number } | null {
  const raw = getSave('expedition') as unknown;
  if (raw === null) return null;
  const s: O = isO(raw) ? raw : {};
  const r = s.v === RUN_SAVE_VERSION && isO(s.run) ? s.run : null;
  const bad = (): null => { console.warn('[expedition] the saved run could not be read; dropping it'); clearRun(); return null; };
  if (!r || !PLAYABLE.includes(r.cls as ClassId) || typeof r.skin !== 'string' || !int(r.seed, 0, 0xffffffff) || !int(r.act, 0, ACTS.length - 1)) return bad();
  if (!Array.isArray(r.map) || !r.map.length) return bad();
  const map: MapNode[] = [];
  for (let i = 0; i < r.map.length; i++) { const n = readNode(r.map[i], i, r.map.length); if (!n) return bad(); map.push(n); }
  if (!int(r.at, -1, map.length - 1) || !Array.isArray(r.path) || !r.path.every(n => int(n, 0, map.length - 1))) return bad();
  if (!num(r.hp) || !int(r.maxHp, 1) || r.hp <= 0 || !int(r.gold) || !int(r.removeCost) || !strs(r.relics) || !int(r.rollState, 0, 0xffffffff)) return bad();
  if (!isO(r.deck) || !isO(r.stats)) return bad();
  const deck: DeckCounts = {};
  for (const [id, n] of Object.entries(r.deck)) if (CARDS[id] && int(n, 1, 9)) deck[id] = n;
  const st = r.stats, stats: RunStats = { fights: 0, elites: 0, kills: 0, dealt: 0, taken: 0, secs: 0, floors: 0 };
  for (const key of Object.keys(stats) as Array<keyof RunStats>) if (num(st[key]) && st[key] >= 0) stats[key] = st[key];
  const spot = readSpot(s.spot);
  if (!spot || (spot.at !== 'map' && r.at < 0)) return bad();
  if (spot.at === 'eventFight' && !eventFightPack(map[r.at])) return bad();
  const roll = seeded(0);
  roll.setState(r.rollState);
  const run: ExpeditionRun = {
    cls: r.cls as ClassId, skin: r.skin, seed: r.seed, act: r.act, map, at: r.at, path: r.path as number[],
    hp: Math.min(r.hp, r.maxHp), maxHp: r.maxHp, gold: r.gold, deck, relics: r.relics.filter(id => RELICS.some(x => x.id === id)),
    events: strs(r.events) ? r.events : map.flatMap(n => (n.event ? [n.event] : [])),
    removeCost: r.removeCost, stats, roll,
    // runs saved before meta progression have none of these
    heat: int(r.heat, 0, MAX_HEAT) ? r.heat : 0, starter: typeof r.starter === 'string' ? r.starter : '', earned: int(r.earned) ? r.earned : 0,
    edge: num(r.edge) && r.edge >= 1 && r.edge < 2 ? r.edge : 1, mending: num(r.mending) && r.mending >= 0 && r.mending < 1 ? r.mending : 0,
    over: '',
  };
  return { run, spot, savedAt: num(s.savedAt) ? s.savedAt : 0 };
}
