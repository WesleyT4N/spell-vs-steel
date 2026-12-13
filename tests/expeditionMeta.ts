// Expedition progress between runs: Renown from act bosses, the camp shop, starting decks, boosts, camp relics joining
// the drop pool, and the Heat ladder (per class, opened by winning; its rules reach the map, fights and shops).
// Runs in Node on in-memory files. Usage: npx tsx tests/expeditionMeta.ts
import { resetSaveForTests, flushSave, setSave } from '../src/engine/save';
import {
  loadMeta, earn, buy, winHeat, heatOpen, bossPay, campStarters, heatMobs, BOOSTS, PRICE, MAX_HEAT,
} from '../src/game/expeditionMeta';
import {
  newRun, makeMap, makeFight, relicPool, rollRelic, stock, spellChoices, restShare, nextAct, addRelic, saveRun, loadRun, RELICS,
} from '../src/game/expedition';
import { CARDS } from '../src/game/cards';
import { deckSize } from '../src/game/deck';
import { TUNING } from '../src/game/tuning';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed++;
}

async function main(): Promise<void> {
  const files = resetSaveForTests().files;
  let m = loadMeta();
  check('a fresh camp is empty', m.coins === 0 && !m.relics.length && !m.starters.length && heatOpen(m, 'mage') === 0);

  // ---- Renown ----
  check('boss pay by act', bossPay(0, 0) === 10 && bossPay(1, 0) === 15 && bossPay(2, 0) === 25);
  check('Heat adds 10% a step', bossPay(2, 10) === 50 && bossPay(0, 5) === 15);
  earn(30);
  m = loadMeta();
  check('earning adds up', m.coins === 30 && m.earned === 30);

  // ---- the shop ----
  check('a relic costs its price', buy('relic', 'badge') && loadMeta().coins === 30 - PRICE.relic);
  check('a relic is bought once', !buy('relic', 'badge'));
  check('too dear is refused', !buy('starter', 'mage:pyromancer') && loadMeta().coins === 10);
  earn(100);
  check('boost ranks cost more each time', buy('boost', 'hide') && buy('boost', 'hide') && buy('boost', 'hide') && loadMeta().coins === 110 - 60);
  check('boosts stop at rank 3', !buy('boost', 'hide') && loadMeta().boosts.hide === 3);
  check('a starter deck can be bought', buy('starter', 'mage:pyromancer') && loadMeta().starters.includes('mage:pyromancer'));
  check('unknown starters are refused', !buy('starter', 'mage:nope'));

  // ---- the save round trip, and hand edits ----
  await flushSave();
  resetSaveForTests({ ...files });
  m = loadMeta();
  check('progress survives a reload', m.relics.includes('badge') && m.boosts.hide === 3 && m.coins === 30);
  setSave('expeditionMeta', { coins: -5, relics: ['badge', 3, 'badge'], boosts: { hide: 99, edge: 'x' }, heat: { mage: 50, rogue: -1, bogus: 2 } });
  m = loadMeta();
  check('a hand-edited save is cleaned', m.coins === 0 && m.relics.length === 1 && m.boosts.hide === 3 && m.boosts.edge === undefined && m.heat.mage === MAX_HEAT && m.heat.rogue === undefined);
  resetSaveForTests();

  // ---- starting decks ----
  const starters = campStarters();
  check('three starting decks per class', starters.length === 15);
  check('each is 10 commons', starters.every(s => deckSize(s.cards) === 10 && Object.keys(s.cards).every(id => CARDS[id]?.rarity === 'common' && CARDS[id].cls === s.cls)));
  earn(PRICE.starter);
  buy('starter', 'warrior:bulwark');
  const wr = newRun('warrior', 'warrior-0', 5, { starter: 'warrior:bulwark' });
  check('a run starts with the picked deck', JSON.stringify(wr.deck) === JSON.stringify(starters.find(s => s.id === 'warrior:bulwark')!.cards) && wr.starter === 'warrior:bulwark');
  check("another class's deck is ignored", newRun('mage', 'mage-0', 5, { starter: 'warrior:bulwark' }).starter === '');

  // ---- boosts ----
  earn(300);
  for (const b of BOOSTS) for (let i = 0; i < 3; i++) buy('boost', b.id);
  const br = newRun('priest', 'priest-0', 9);
  check('Tough Hide: +9% max HP', br.maxHp === Math.round(TUNING.hp.priest * 1.09));
  check('Full Purse: +60 gold', br.gold === 110);
  check('Keen Edge: +6% damage', Math.abs(makeFight(br, ['stumpkin'], 1).f[0].power - 1.06) < 1e-9);
  check('Mending: rest stops +15%', Math.abs(restShare(br) - 0.45) < 1e-9);

  // ---- camp relics ----
  resetSaveForTests();
  const pool0 = relicPool().map(r => r.id);
  check('camp relics stay out of runs until bought', !pool0.includes('phoenix') && pool0.includes('heartwood'));
  const r0 = newRun('ranger', 'ranger-0', 3);
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) { const id = rollRelic(r0); if (id) seen.add(id); }
  check('rolls only base relics', [...seen].every(id => !RELICS.find(r => r.id === id)!.camp));
  earn(PRICE.relic); buy('relic', 'phoenix');
  check('a bought relic joins the pool', relicPool().some(r => r.id === 'phoenix'));
  const gr = newRun('rogue', 'rogue-0', 4);
  const hp0 = gr.maxHp;
  addRelic(gr, 'glass');
  check("Glass Edge: -15% max HP", gr.maxHp === hp0 - Math.round(hp0 * 0.15) && gr.hp <= gr.maxHp);

  // ---- Heat ----
  resetSaveForTests();
  check('Heat opens one step at a time, per class', winHeat('mage', 0) && heatOpen(loadMeta(), 'mage') === 1 && heatOpen(loadMeta(), 'rogue') === 0);
  check('a lower win changes nothing', winHeat('mage', 3) && !winHeat('mage', 2) && heatOpen(loadMeta(), 'mage') === 4);
  check('Heat tops out', winHeat('mage', MAX_HEAT) && heatOpen(loadMeta(), 'mage') === MAX_HEAT);
  const h0 = newRun('mage', 'mage-0', 11), h10 = newRun('mage', 'mage-0', 11, { heat: 10 });
  check('Heat 3: 25 less gold', h10.gold === h0.gold - 25);
  const f0 = makeFight(h0, ['stumpkin'], 1), f10 = makeFight(h10, ['stumpkin'], 1);
  check('Heat 1 and 10: monsters +20% HP', f10.mobs[0].maxHp === Math.round(f0.mobs[0].maxHp * 1.2));
  check('Heat 4 and 10: monsters +20% damage', Math.abs(f10.mobs[0].mob!.tier - 1.2) < 1e-9);
  const bossHp = makeFight(h10, ['oakheart'], 1).mobs[0].maxHp, bossHp0 = makeFight(h0, ['oakheart'], 1).mobs[0].maxHp;
  check('Heat 6: bosses +20% HP on top', bossHp === Math.round(bossHp0 * heatMobs(10, true).hp));
  const elites = (heat: number): number[] => Array.from({ length: 40 }, (_, s) => makeMap(s, 0, heat).filter(n => n.kind === 'elite').length);
  check('Heat 2: at least two elites an act', elites(2).every(n => n >= 2) && elites(0).some(n => n < 2));
  const late = makeMap(21, 1, 8).filter(n => n.kind === 'fight' && n.floor >= 3);
  check('Heat 8: later packs are full', late.every(n => n.pack.length === 3));
  check('Heat 3: shops cost more', stock(h10)[0].price > stock(h0)[0].price);
  check('Heat 5: rest stops heal 20%', Math.abs(restShare(h10) - 0.2) < 1e-9);
  check('Heat 9: one fewer spell choice', spellChoices(h10, 'fight').length === 2 && spellChoices(h0, 'fight').length === 3);
  h10.hp = 100;
  nextAct(h10);
  check('Heat 7: 75% between acts', h10.hp === Math.round(h10.maxHp * 0.75));

  // ---- saved runs keep their Heat ----
  saveRun(h10, { at: 'map' });
  const back = loadRun();
  check('a saved run keeps Heat, deck choice and pay', back?.run.heat === 10 && back.run.earned === 0 && back.run.starter === '');
  // a run saved by the build before meta progression
  const old = JSON.parse(JSON.stringify(h10)) as Record<string, unknown>;
  delete old.heat; delete old.starter; delete old.earned; delete old.edge; delete old.mending; delete old.roll;
  setSave('expedition', { v: 1, savedAt: 1, run: { ...old, rollState: 1 }, spot: { at: 'map' } });
  const older = loadRun();
  check('an older saved run loads at Heat 0', older?.run.heat === 0 && older.run.edge === 1 && older.run.mending === 0);

  console.log(failed ? `\n${failed} check(s) failed` : '\nall expedition meta checks passed');
  process.exit(failed ? 1 : 0);
}
void main();
