// Expedition event rooms: map stops with a short story and two or three choices, then LEAVE. Plain data: each
// choice names what it costs and what it gives from a fixed list of outcome kinds (no code in the data), so events
// can be saved mid-run and later come from mods the same way relics do.
//
// Rules (decided with Wes, 2026-12-12): most choices show their exact result; a few are marked gambles and show
// their odds; a choice starts a fight only if the player picks it (never an ambush); three or four event rooms per
// act map; about four events per act plus some that can appear in any act. Events never take you below 1 HP.
import { CARDS, type CardDef } from './cards';
import { deckSize } from './deck';
import { canTake, rollRelic, addRelic, addSpell, removeSpell, heal, relicOf, type ExpeditionRun } from './expedition';

/** What a choice does. Shares are of max HP. Deck picks open a screen and only count once a spell is picked. */
export interface Outcome {
  gold?: number;
  /** Heal (+) or damage (-), as a share of max HP. Damage stops at 1 HP. */
  hp?: number;
  /** Max HP change for the rest of the run, as a share. A raise adds the same to your HP. */
  maxHp?: number;
  /** Random relics you don't have yet. */
  relics?: number;
  /** Give up your newest relic. */
  loseRelic?: boolean;
  /** One random spell in your deck becomes a random spell of the same rarity. */
  transform?: boolean;
  /** A fight with this pack, rewarded like an elite (gold, a relic, rarer spells). */
  fight?: string[];
  /** Pick from your deck to remove or copy, swap one out for 1 of 3 uncommons, or pick 1 of 3 uncommons or Legendaries. */
  deck?: 'remove' | 'copy' | 'swap' | 'legendary' | 'uncommon';
  /** A random spell in your deck gets one more copy. */
  copyRandom?: boolean;
}

export interface EventChoice {
  label: string;
  /** The result, shown before you pick. */
  text: string;
  /** Paid up front (gold). Greyed out when you can't. */
  cost?: number;
  outcome?: Outcome;
  /** A marked gamble: `chance` of `win`, else `lose`. The odds are shown. */
  gamble?: { chance: number; win: Outcome; lose: Outcome; winText: string; loseText: string };
}

export interface ExpEvent {
  id: string;
  name: string;
  /** The act it belongs to ('forest', 'crypt', 'volcano'), or '' for any act. */
  act: string;
  story: string;
  choices: EventChoice[];
}

export const EVENTS: ExpEvent[] = [
  // ---------- the Forest ----------
  {
    id: 'shrine', name: 'MOSSY SHRINE', act: 'forest',
    story: 'A STONE SHRINE HALF EATEN BY MOSS. SOMETHING OLD STILL LISTENS HERE.',
    choices: [{ label: 'PRAY', text: 'LOSE 10% HP. GAIN A RANDOM RELIC.', outcome: { hp: -0.1, relics: 1 } }],
  },
  {
    id: 'alpha', name: 'SLEEPING ALPHA', act: 'forest',
    story: 'THE PACK LEADER SLEEPS ACROSS THE PATH, A GLINT OF TREASURE UNDER ITS PAWS.',
    choices: [
      { label: 'WAKE IT', text: 'FIGHT THE ALPHA WOLF. WIN: A RELIC AND RARER SPELLS.', outcome: { fight: ['alpha'] } },
      { label: 'SNEAK PAST', text: '50%: +50 GOLD, OR TAKE 15% DAMAGE.', gamble: { chance: 0.5, win: { gold: 50 }, lose: { hp: -0.15 }, winText: 'YOU SLIP BY WITH 50 GOLD.', loseText: 'IT SNAPS AWAKE AND MAULS YOU.' } },
    ],
  },
  {
    id: 'fairyring', name: 'FAIRY RING', act: 'forest',
    story: 'A CIRCLE OF GLOWING MUSHROOMS HUMS WITH WILD MAGIC.',
    choices: [
      { label: 'STEP IN', text: 'GAMBLE: A RANDOM SPELL IN YOUR DECK BECOMES A RANDOM SPELL OF THE SAME RARITY.', outcome: { transform: true } },
      { label: 'EAT THE MUSHROOMS', text: 'HEAL 20%.', outcome: { hp: 0.2 } },
    ],
  },
  {
    id: 'camp', name: "LOST HUNTER'S CAMP", act: 'forest',
    story: 'A COLD CAMPFIRE, A TORN PACK, NO HUNTER. THEIR THINGS ARE STILL HERE.',
    choices: [
      { label: 'TAKE SUPPLIES', text: '+30 GOLD.', outcome: { gold: 30 } },
      { label: 'SWAP A SPELL', text: 'GIVE UP A SPELL FROM YOUR DECK, THEN PICK 1 OF 3 UNCOMMON SPELLS.', outcome: { deck: 'swap' } },
    ],
  },
  // ---------- the Crypt ----------
  {
    id: 'sarcophagus', name: 'CURSED SARCOPHAGUS', act: 'crypt',
    story: 'A SEALED COFFIN CARVED WITH WARNINGS. SOMETHING VALUABLE RATTLES INSIDE.',
    choices: [{ label: 'OPEN IT', text: 'GAIN A RANDOM RELIC. MAX HP -10% FOR THE REST OF THE RUN.', outcome: { relics: 1, maxHp: -0.1 } }],
  },
  {
    id: 'grave', name: "FALLEN KNIGHT'S GRAVE", act: 'crypt',
    story: 'A KNIGHT IN BLACK ARMOR KNEELS OVER A GRAVE. IT HAS NOT MOVED IN CENTURIES. YET.',
    choices: [
      { label: 'CHALLENGE', text: 'FIGHT THE DEATH KNIGHT. WIN: A RELIC AND RARER SPELLS.', outcome: { fight: ['deathknight'] } },
      { label: 'PAY RESPECTS', text: 'HEAL 15%.', outcome: { hp: 0.15 } },
    ],
  },
  {
    id: 'skull', name: "GAMBLER'S SKULL", act: 'crypt',
    story: 'A GRINNING SKULL SITS BEHIND A PILE OF COINS. IT ASKS: DOUBLE OR NOTHING?',
    choices: [{ label: 'BET 50 GOLD', text: '50%: WIN 100 GOLD, OR LOSE THE 50.', cost: 50, gamble: { chance: 0.5, win: { gold: 100 }, lose: {}, winText: 'THE SKULL PAYS OUT 100 GOLD.', loseText: 'THE SKULL KEEPS YOUR 50 GOLD.' } }],
  },
  {
    id: 'scribe', name: 'GHOST SCRIBE', act: 'crypt',
    story: 'A PALE SCRIBE COPIES SPELLS INTO A BOOK THAT NEVER ENDS.',
    choices: [
      { label: 'COPY A SPELL', text: 'PAY 40 GOLD: ONE MORE COPY OF A SPELL IN YOUR DECK.', cost: 40, outcome: { deck: 'copy' } },
      { label: 'ERASE A SPELL', text: 'LOSE 10% HP: REMOVE A SPELL FROM YOUR DECK.', outcome: { deck: 'remove', hp: -0.1 } },
    ],
  },
  // ---------- the Volcano ----------
  {
    id: 'nest', name: "DRAKE'S NEST", act: 'volcano',
    story: 'A NEST OF WARM EGGS AND STOLEN GOLD. ITS RIDER IS NEVER FAR AWAY.',
    choices: [
      { label: 'RAID IT', text: 'FIGHT THE DRAKE RIDER. WIN: A RELIC AND RARER SPELLS.', outcome: { fight: ['drakerider'] } },
      { label: 'GRAB AND RUN', text: '50%: +75 GOLD, OR TAKE 20% DAMAGE.', gamble: { chance: 0.5, win: { gold: 75 }, lose: { hp: -0.2 }, winText: 'YOU ESCAPE WITH 75 GOLD.', loseText: 'THE DRAKE SCORCHES YOU AS YOU FLEE.' } },
    ],
  },
  {
    id: 'spring', name: 'EMBER SPRING', act: 'volcano',
    story: 'A POOL OF GLOWING WATER BUBBLES UP THROUGH THE ROCK. IT LOOKS HOT.',
    choices: [
      { label: 'BATHE', text: 'TAKE 10% DAMAGE. MAX HP +5% FOR THE REST OF THE RUN.', outcome: { hp: -0.1, maxHp: 0.05 } },
      { label: 'DRINK', text: 'HEAL 25%.', outcome: { hp: 0.25 } },
    ],
  },
  {
    id: 'peddler', name: 'CINDER PEDDLER', act: 'volcano',
    story: 'A SOOTY MERCHANT WITH A CART OF STRANGE SCROLLS. BUYING OR SELLING?',
    choices: [
      { label: 'BUY A LEGENDARY', text: 'PAY 120 GOLD: PICK 1 OF 3 LEGENDARY SPELLS.', cost: 120, outcome: { deck: 'legendary' } },
      { label: 'SELL A SPELL', text: 'REMOVE A SPELL FROM YOUR DECK. +40 GOLD.', outcome: { deck: 'remove', gold: 40 } },
    ],
  },
  {
    id: 'altar', name: 'ASHEN ALTAR', act: 'volcano',
    story: 'AN ALTAR OF BLACK GLASS. IT WANTS SOMETHING YOU CARRY, AND OFFERS MORE.',
    choices: [{ label: 'TRADE A RELIC', text: 'GIVE UP YOUR NEWEST RELIC. GAIN TWO RANDOM RELICS.', outcome: { loseRelic: true, relics: 2 } }],
  },
  // ---------- any act ----------
  {
    id: 'well', name: 'WISHING WELL', act: '',
    story: 'AN OLD WELL, ITS BOTTOM GLITTERING WITH COINS. MAKE A WISH?',
    choices: [{ label: 'TOSS 20 GOLD', text: '30%: GAIN A RANDOM RELIC, OR NOTHING.', cost: 20, gamble: { chance: 0.3, win: { relics: 1 }, lose: {}, winText: 'THE WELL GRANTS YOUR WISH.', loseText: 'THE COIN SINKS. NOTHING HAPPENS.' } }],
  },
  {
    id: 'adventurer', name: 'WOUNDED ADVENTURER', act: '',
    story: 'A HURT ADVENTURER LEANS ON A TREE, CLUTCHING A SPELL BOOK AND A FAT PURSE.',
    choices: [
      { label: 'TEND THEIR WOUNDS', text: 'LOSE 10% HP. PICK 1 OF 3 UNCOMMON SPELLS THEY TEACH YOU.', outcome: { hp: -0.1, deck: 'uncommon' } },
      { label: 'TAKE THEIR PURSE', text: '+40 GOLD.', outcome: { gold: 40 } },
    ],
  },
  {
    id: 'mirror', name: 'STRANGE MIRROR', act: '',
    story: 'A TALL MIRROR STANDS ALONE. YOUR REFLECTION IS HOLDING A DIFFERENT SPELL.',
    choices: [
      { label: 'LOOK INTO IT', text: 'A RANDOM SPELL IN YOUR DECK GETS ONE MORE COPY.', outcome: { copyRandom: true } },
      { label: 'SHATTER IT', text: '+35 GOLD.', outcome: { gold: 35 } },
    ],
  },
  {
    id: 'caravan', name: 'LOST CARAVAN', act: '',
    story: 'A MERCHANT CARAVAN, WAGONS STUCK IN THE MUD. CHEAP GOODS, NO QUESTIONS ASKED!',
    choices: [{ label: 'BUY A MYSTERY RELIC', text: 'PAY 90 GOLD: A RANDOM RELIC.', cost: 90, outcome: { relics: 1 } }],
  },
];

export const eventOf = (id: string): ExpEvent => EVENTS.find(e => e.id === id) ?? EVENTS[0];
/** The events that can show up in an act: its own and the any-act ones. */
export const eventsFor = (act: string): ExpEvent[] => EVENTS.filter(e => e.act === act || e.act === '');

const LEAVE: EventChoice = { label: 'LEAVE', text: 'WALK ON. NOTHING HAPPENS.' };
/** An event's choices with LEAVE on the end. */
export const choicesOf = (e: ExpEvent): EventChoice[] => [...e.choices, LEAVE];

/** Spells in the deck that can take one more copy. */
export const copyable = (run: ExpeditionRun): string[] => Object.keys(run.deck).filter(id => CARDS[id] && canTake(run, CARDS[id]));

/** Why a choice can't be picked right now, or '' when it can. */
export function blocked(run: ExpeditionRun, c: EventChoice): string {
  if (c.cost && run.gold < c.cost) return `NEEDS ${c.cost} GOLD`;
  const o = c.outcome;
  if (!o) return '';
  if ((o.deck === 'remove' || o.deck === 'swap') && deckSize(run.deck) < 2) return 'YOUR DECK IS TOO SMALL';
  if (o.deck === 'copy' && !copyable(run).length) return 'NO SPELL HAS ROOM FOR A COPY';
  if (o.deck === 'legendary' && !pickPool(run, 'legendary').length) return 'NO LEGENDARY FITS YOUR DECK';
  if ((o.deck === 'swap' || o.deck === 'uncommon') && !pickPool(run, 'uncommon').length) return 'NO UNCOMMON FITS YOUR DECK';
  if (o.copyRandom && !copyable(run).length) return 'NO SPELL HAS ROOM FOR A COPY';
  if (o.loseRelic && !run.relics.length) return 'YOU HAVE NO RELIC';
  if (o.relics && !rollRelic(run)) return 'NO RELICS LEFT TO FIND';
  if (o.transform && !deckSize(run.deck)) return 'YOUR DECK IS EMPTY';
  return '';
}

const pickPool = (run: ExpeditionRun, rarity: CardDef['rarity']): CardDef[] =>
  Object.values(CARDS).filter(c => c.cls === run.cls && c.rarity === rarity && canTake(run, c));

/** Up to `n` different spells of a rarity that fit the deck, for the swap and Legendary picks. */
export function pickChoices(run: ExpeditionRun, rarity: 'uncommon' | 'legendary', n = 3): string[] {
  const pool = pickPool(run, rarity).map(c => c.id), out: string[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(run.roll() * pool.length), 1)[0]);
  return out;
}

/**
 * Apply an outcome's plain effects (everything but the fight and the deck picks, which the screens run).
 * Returns the lines that say what happened.
 */
export function applyOutcome(run: ExpeditionRun, o: Outcome): string[] {
  const said: string[] = [];
  if (o.loseRelic && run.relics.length) {
    const id = run.relics.pop()!;
    if (id === 'heartwood') { const less = Math.round(run.maxHp - run.maxHp / 1.1); run.maxHp -= less; run.hp = Math.min(run.hp, run.maxHp); }
    said.push(`LOST ${relicOf(id).name}`);
  }
  if (o.gold) { run.gold = Math.max(0, run.gold + o.gold); said.push(`${o.gold > 0 ? '+' : ''}${o.gold} GOLD`); }
  if (o.maxHp) {
    const d = Math.round(run.maxHp * o.maxHp);
    run.maxHp = Math.max(1, run.maxHp + d);
    run.hp = d > 0 ? run.hp + d : Math.min(run.hp, run.maxHp);
    said.push(`MAX HP ${d > 0 ? '+' : ''}${d}`);
  }
  if (o.hp && o.hp > 0) { const got = heal(run, o.hp); said.push(`HEALED ${got} HP`); }
  if (o.hp && o.hp < 0) {
    const before = run.hp;
    run.hp = Math.max(1, run.hp - Math.round(run.maxHp * -o.hp));
    run.stats.taken += before - run.hp;
    said.push(`LOST ${before - run.hp} HP`);
  }
  for (let i = 0; i < (o.relics ?? 0); i++) {
    const id = rollRelic(run);
    if (!id) break;
    addRelic(run, id);
    said.push(`RELIC: ${relicOf(id).name} - ${relicOf(id).text}`);
  }
  if (o.transform) {
    const owned = Object.entries(run.deck).flatMap(([id, n]) => Array<string>(n).fill(id));
    if (owned.length) {
      const from = owned[Math.floor(run.roll() * owned.length)], rarity = CARDS[from].rarity;
      removeSpell(run, from);
      const pool = pickPool(run, rarity).filter(c => c.id !== from);
      const to = pool.length ? pool[Math.floor(run.roll() * pool.length)].id : from;
      addSpell(run, to);
      said.push(to === from ? `${CARDS[from].name.toUpperCase()} RESISTS THE MAGIC` : `${CARDS[from].name.toUpperCase()} BECAME ${CARDS[to].name.toUpperCase()}`);
    }
  }
  if (o.copyRandom) {
    const ids = copyable(run);
    if (ids.length) { const id = ids[Math.floor(run.roll() * ids.length)]; addSpell(run, id); said.push(`+1 ${CARDS[id].name.toUpperCase()}`); }
  }
  return said;
}

/**
 * Place an act's event rooms on its map: `count` events, never one twice in a run (`seen`), drawn from the act's
 * pool with `rand`. Returns the ids picked.
 */
export function pickEvents(act: string, count: number, rand: () => number, seen: string[] = []): string[] {
  const pool = eventsFor(act).map(e => e.id).filter(id => !seen.includes(id)), out: string[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
}
