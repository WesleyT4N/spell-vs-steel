// Expedition event rooms: every act map gets three or four, none repeats in a run, each event's data is sound,
// and every choice applies without breaking the run (no HP below 1, no deck over its limits).
import { newRun, nextAct, ACTS, canTake, saveRun, loadRun, eventFightPack } from '../src/game/expedition';
import { resetSaveForTests } from '../src/engine/save';
import { EVENTS, eventOf, choicesOf, blocked, applyOutcome, pickChoices } from '../src/game/expeditionEvents';
import { MOBS } from '../src/game/mobs';
import { CARDS, MAX_COPIES } from '../src/game/cards';
import { deckSize, DECK_SIZE } from '../src/game/deck';
import { PLAYABLE } from '../src/game/classes';
import { defaultSkin } from '../src/art/sprites';

let fails = 0;
const check = (ok: boolean, msg: string): void => { if (!ok) { fails++; console.log(`FAIL ${msg}`); } };

// the data: unique ids, known acts and monsters, sane odds
const ids = new Set<string>();
for (const e of EVENTS) {
  check(!ids.has(e.id), `event ${e.id} listed twice`); ids.add(e.id);
  check(e.act === '' || ACTS.some(a => a.id === e.act), `event ${e.id}: unknown act ${e.act}`);
  // only characters the 5x7 font has
  for (const t of [e.name, e.story, ...e.choices.flatMap(c => [c.label, c.text, c.gamble?.winText ?? '', c.gamble?.loseText ?? ''])]) check(/^[0-9A-Z.,:!?\-+/%'() ]*$/.test(t), `event ${e.id}: text the font can't draw: ${t}`);
  check(e.choices.length >= 1 && e.choices.length <= 2, `event ${e.id}: ${e.choices.length} choices before LEAVE`);
  for (const c of e.choices) {
    for (const m of c.outcome?.fight ?? []) check(!!MOBS[m], `event ${e.id}: unknown monster ${m}`);
    if (c.gamble) check(c.gamble.chance > 0 && c.gamble.chance < 1, `event ${e.id}: odds ${c.gamble.chance}`);
  }
}
for (const a of ACTS) check(EVENTS.filter(e => e.act === a.id).length >= 4, `${a.id}: fewer than 4 events`);

// the maps: 3 or 4 event rooms an act, on floors 2 to 6, at most one a floor, none twice in a run
for (let seed = 1; seed <= 200; seed++) {
  const run = newRun(PLAYABLE[seed % PLAYABLE.length], defaultSkin(PLAYABLE[seed % PLAYABLE.length]), seed);
  const seen: string[] = [];
  do {
    const evs = run.map.filter(n => n.kind === 'event');
    check(evs.length >= 3 && evs.length <= 4, `seed ${seed} act ${run.act + 1}: ${evs.length} event rooms`);
    check(new Set(evs.map(n => n.floor)).size === evs.length, `seed ${seed} act ${run.act + 1}: two events on a floor`);
    for (const n of evs) {
      check(n.floor >= 1 && n.floor <= 5, `seed ${seed}: event on floor ${n.floor + 1}`);
      check(!seen.includes(n.event!), `seed ${seed}: ${n.event} twice in a run`);
      const ev = eventOf(n.event!);
      check(ev.act === '' || ev.act === ACTS[run.act].id, `seed ${seed}: ${ev.id} out of its act`);
      seen.push(n.event!);
    }
    check(run.map.some(n => n.kind === 'shop') && run.map.some(n => n.kind === 'elite'), `seed ${seed}: shop or elite missing`);
  } while (nextAct(run));
}

// every choice of every event, on a fresh run and a battered one
for (const e of EVENTS) for (const [ci, c] of choicesOf(e).entries()) for (const low of [false, true]) for (let k = 0; k < 6; k++) {
  const run = newRun('ranger', defaultSkin('ranger'), 50 + k);
  run.gold = low ? 0 : 500;
  if (low) run.hp = 1;
  else { run.relics.push('whetstone'); }
  const why = blocked(run, c);
  if (low && c.cost) check(!!why, `${e.id}/${c.label}: allowed with no gold`);
  if (why) continue;
  if (c.cost) run.gold -= c.cost;
  try {
    if (c.gamble) applyOutcome(run, run.roll() < c.gamble.chance ? c.gamble.win : c.gamble.lose);
    else if (c.outcome) {
      applyOutcome(run, { ...c.outcome, deck: undefined });
      if (c.outcome.deck === 'legendary' || c.outcome.deck === 'uncommon' || c.outcome.deck === 'swap') {
        const offer = pickChoices(run, c.outcome.deck === 'legendary' ? 'legendary' : 'uncommon');
        check(offer.length > 0 && offer.every(id => canTake(run, CARDS[id])), `${e.id}/${c.label}: bad spell offer ${offer}`);
      }
    }
  } catch (err) { check(false, `${e.id}/${c.label} (choice ${ci}): threw ${err}`); }
  check(run.hp >= 1 && run.hp <= run.maxHp, `${e.id}/${c.label}: HP ${run.hp}/${run.maxHp}`);
  check(run.gold >= 0, `${e.id}/${c.label}: gold ${run.gold}`);
  check(deckSize(run.deck) <= DECK_SIZE && Object.entries(run.deck).every(([id, n]) => n <= MAX_COPIES[CARDS[id].rarity]), `${e.id}/${c.label}: deck over its limits`);
}

// saved part way: event rooms, the events seen, and a fight an event started come back as they were
{
  resetSaveForTests();
  const run = newRun('priest', defaultSkin('priest'), 31337);
  const ev = run.map.find(n => n.kind === 'event')!;
  run.at = ev.id; run.path.push(ev.id);
  saveRun(run, { at: 'node' });
  const back = loadRun();
  check(!!back && back.run.map[ev.id].kind === 'event' && back.run.map[ev.id].event === ev.event, 'saved event room comes back');
  check(!!back && JSON.stringify(back.run.events) === JSON.stringify(run.events), 'seen events come back');
  const fightEv = EVENTS.find(e => e.choices.some(c => c.outcome?.fight))!;
  run.map[ev.id].event = fightEv.id;
  saveRun(run, { at: 'eventFight' });
  const back2 = loadRun();
  check(back2?.spot.at === 'eventFight' && JSON.stringify(eventFightPack(back2.run.map[ev.id])) === JSON.stringify(fightEv.choices.find(c => c.outcome?.fight)!.outcome!.fight), 'saved event fight comes back');
  run.map[ev.id].event = 'shrine';
  saveRun(run, { at: 'eventFight' });
  check(loadRun() === null, 'an event fight on an event with no fight is dropped');
}

if (fails) { console.log(`${fails} event checks failed`); process.exit(1); }
console.log(`expedition events: ok (${EVENTS.length} events)`);
