// Expedition progress kept between runs: the currency act bosses pay, what it bought at the BASE CAMP (relics that
// can then drop in runs, starting spell decks, small capped boosts), and how far up the Heat ladder each class has won.
// Heat is a numbered difficulty ladder per class: beating the final boss with a class opens its next step.
import { getSave, setSave } from '../engine/save';
import { presetsFor, type DeckCounts } from './deck';
import { CARDS } from './cards';
import { PLAYABLE } from './classes';
import type { ClassId } from '../art/sprites';

/** What the between-runs currency is called on screen. */
export const CURRENCY = 'RENOWN';

/** Paid for each act boss beaten (Forest, Crypt, Volcano), before the Heat bonus. */
export const BOSS_PAY = [10, 15, 25];
/** Each Heat step adds this share to a boss's pay. */
export const HEAT_PAY = 0.1;

export const PRICE = { relic: 20, starter: 20, boost: [10, 20, 30] };

// ---------- boosts ----------

export type BoostId = 'hide' | 'edge' | 'purse' | 'mending';
export interface Boost { id: BoostId; name: string; text: string; per: number }
/** Small permanent boosts, 3 ranks each. `per` is what one rank adds. */
export const BOOSTS: Boost[] = [
  { id: 'hide', name: 'TOUGH HIDE', text: '+3% MAX HP', per: 0.03 },
  { id: 'edge', name: 'KEEN EDGE', text: '+2% DAMAGE', per: 0.02 },
  { id: 'purse', name: 'FULL PURSE', text: '+20 STARTING GOLD', per: 20 },
  { id: 'mending', name: 'MENDING', text: 'REST STOPS HEAL +5%', per: 0.05 },
];
export const BOOST_RANKS = 3;

// ---------- Heat ----------

export const MAX_HEAT = 10;
/** The rule each Heat step adds, on top of every step below it. */
export const HEAT_RULES: string[] = [
  '',
  'MONSTERS HAVE +10% HP',
  'MORE ELITE FIGHTS',
  'START WITH 25 LESS GOLD, SHOPS COST +15%',
  'MONSTERS DEAL +10% DAMAGE',
  'REST STOPS HEAL 10% LESS',
  'ACT BOSSES HAVE +20% HP',
  'HEAL TO 75% BETWEEN ACTS, NOT FULL',
  'LATE PACKS BRING ONE MORE MONSTER',
  'SPELL REWARDS SHOW ONE FEWER CHOICE',
  'MONSTERS HAVE +10% MORE HP AND DAMAGE',
];

/** Monster HP and damage multipliers at a Heat step. Bosses take the boss HP rule on top. */
export function heatMobs(heat: number, boss: boolean): { hp: number; dmg: number } {
  const hp = 1 + (heat >= 1 ? 0.1 : 0) + (heat >= 10 ? 0.1 : 0);
  const dmg = 1 + (heat >= 4 ? 0.1 : 0) + (heat >= 10 ? 0.1 : 0);
  return { hp: hp * (boss && heat >= 6 ? 1.2 : 1), dmg };
}

// ---------- starting decks ----------

/** An Expedition starting deck: about 10 commons of a ready-made deck, in its proportions. No rare spells. */
export function commonsOf(cards: DeckCounts, size = 10): DeckCounts {
  const commons = Object.entries(cards).filter(([id]) => CARDS[id]?.rarity === 'common').sort((a, b) => b[1] - a[1]);
  const total = commons.reduce((a, [, n]) => a + n, 0);
  const want = Math.min(size, total);
  // each common's share of `want`, rounded down, then the biggest remainders get the rest
  const share = commons.map(([id, k]) => ({ id, exact: (k * want) / total, n: Math.floor((k * want) / total) }));
  let left = want - share.reduce((a, s) => a + s.n, 0);
  for (const s of [...share].sort((a, b) => (b.exact - b.n) - (a.exact - a.n))) { if (left <= 0) break; s.n++; left--; }
  return Object.fromEntries(share.filter(s => s.n > 0).map(s => [s.id, s.n]));
}

export interface Starter { id: string; cls: ClassId; name: string; cards: DeckCounts }
/** The starting decks the camp sells: one per Mythic theme deck of each class. Ids are `<class>:<deck>`. */
export function campStarters(): Starter[] {
  return PLAYABLE.flatMap(cls => presetsFor(cls).filter(p => p.id !== 'starter').map(p => ({ id: `${cls}:${p.id}`, cls, name: p.name.toUpperCase(), cards: commonsOf(p.cards) })));
}
export const starterOf = (id: string): Starter | null => campStarters().find(s => s.id === id) ?? null;

// ---------- the save ----------

export interface Meta {
  /** Currency on hand, and all ever earned. */
  coins: number;
  earned: number;
  /** Camp relic ids bought (they can drop in runs from then on). */
  relics: string[];
  /** Starting deck ids bought. */
  starters: string[];
  boosts: Partial<Record<BoostId, number>>;
  /** Highest Heat won with each class (missing: never won). */
  heat: Partial<Record<ClassId, number>>;
}

const blank = (): Meta => ({ coins: 0, earned: 0, relics: [], starters: [], boosts: {}, heat: {} });
type O = Record<string, unknown>;
const isO = (v: unknown): v is O => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, hi: number): number => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(hi, v as number) : 0);

/** The camp's section of the save, checked field by field (old builds, hand edits). */
export function loadMeta(): Meta {
  const raw = getSave('expeditionMeta') as unknown;
  if (!isO(raw)) return blank();
  const strs = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
  const m = blank();
  m.coins = count(raw.coins, 1e9);
  m.earned = Math.max(m.coins, count(raw.earned, 1e9));
  m.relics = strs(raw.relics);
  m.starters = strs(raw.starters);
  if (isO(raw.boosts)) for (const b of BOOSTS) { const r = count(raw.boosts[b.id], BOOST_RANKS); if (r) m.boosts[b.id] = r; }
  if (isO(raw.heat)) for (const cls of PLAYABLE) { const h = raw.heat[cls]; if (Number.isInteger(h) && (h as number) >= 0) m.heat[cls] = Math.min(MAX_HEAT, h as number); }
  return m;
}

export function saveMeta(m: Meta): void { setSave('expeditionMeta', JSON.parse(JSON.stringify(m)) as O); }

export const boostRank = (m: Meta, id: BoostId): number => m.boosts[id] ?? 0;
export const boostValue = (m: Meta, id: BoostId): number => boostRank(m, id) * (BOOSTS.find(b => b.id === id)?.per ?? 0);
/** The highest Heat a class may start at: one above its best win (0 before any). */
export const heatOpen = (m: Meta, cls: ClassId): number => Math.min(MAX_HEAT, (m.heat[cls] ?? -1) + 1);
export const ownsRelic = (m: Meta, id: string): boolean => m.relics.includes(id);

/** What a boss pays at this act and Heat. */
export const bossPay = (act: number, heat: number): number => Math.round((BOSS_PAY[act] ?? BOSS_PAY[BOSS_PAY.length - 1]) * (1 + heat * HEAT_PAY));

/** Pay for an act boss. */
export function earn(amount: number): void {
  const m = loadMeta();
  m.coins += amount;
  m.earned += amount;
  saveMeta(m);
}

/** The whole Expedition won with `cls` at `heat`: the next step opens. True when that's a new best. */
export function winHeat(cls: ClassId, heat: number): boolean {
  const m = loadMeta();
  if ((m.heat[cls] ?? -1) >= heat) return false;
  m.heat[cls] = heat;
  saveMeta(m);
  return true;
}

// ---------- the shop ----------

export type CampKind = 'relic' | 'starter' | 'boost';

export function boostPrice(m: Meta, id: BoostId): number | null {
  const r = boostRank(m, id);
  return r >= BOOST_RANKS ? null : PRICE.boost[r];
}

/** Buy something at the camp. False if it's owned, maxed or too dear. */
export function buy(kind: CampKind, id: string): boolean {
  const m = loadMeta();
  let price: number | null;
  if (kind === 'boost') price = boostPrice(m, id as BoostId);
  else if (kind === 'relic') price = m.relics.includes(id) ? null : PRICE.relic;
  else price = m.starters.includes(id) || !starterOf(id) ? null : PRICE.starter;
  if (price === null || m.coins < price) return false;
  m.coins -= price;
  if (kind === 'boost') m.boosts[id as BoostId] = boostRank(m, id as BoostId) + 1;
  else if (kind === 'relic') m.relics.push(id);
  else m.starters.push(id);
  saveMeta(m);
  return true;
}
