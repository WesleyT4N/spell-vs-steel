// Expedition runs saved part way: a run comes back exactly as it was left (map, deck, relics, the reward and shop
// rolls still in step), at the spot it was left, and a damaged or outdated saved run is dropped instead of starting
// broken. Runs in Node on in-memory files. Usage: npx tsx tests/expeditionSave.ts
import { resetSaveForTests, flushSave, getSave, setSave } from '../src/engine/save';
import {
  newRun, saveRun, loadRun, clearRun, hasSavedRun, choices, addRelic, addSpell, spellChoices, stock, nextAct,
  RUN_SAVE_VERSION, type ExpeditionRun,
} from '../src/game/expedition';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed++;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** The run without its roller, for comparing. */
const plain = (r: ExpeditionRun): unknown => { const { roll, ...rest } = r; return { ...rest, rollState: roll.state() }; };

/** A run a few floors in, with gold, relics, extra spells and some reward rolls spent. */
function midRun(): ExpeditionRun {
  const r = newRun('rogue', 'rogue-0', 777);
  for (let f = 0; f < 3; f++) { const n = choices(r)[0]; r.at = n.id; r.path.push(n.id); }
  addRelic(r, 'heartwood'); addRelic(r, 'clover');
  spellChoices(r, 'fight'); spellChoices(r, 'elite');
  const extra = spellChoices(r, 'fight')[0];
  addSpell(r, extra);
  r.gold = 123; r.hp = 4321; r.stats.fights = 3; r.stats.secs = 95.5;
  return r;
}

async function main(): Promise<void> {
  // ---- round trip through the file ----
  const files = resetSaveForTests().files;
  check('no saved run at first', !hasSavedRun() && loadRun() === null);
  const run = midRun();
  saveRun(run, { at: 'map' });
  await flushSave();
  check('save.json holds the run', JSON.parse(files['save.json']).data.expedition?.v === RUN_SAVE_VERSION);
  resetSaveForTests({ ...files });
  const back = loadRun();
  check('the run comes back', !!back && back.spot.at === 'map');
  check('every field comes back the same', !!back && same(plain(back.run), plain(run)), JSON.stringify(back && plain(back.run)).slice(0, 200));
  // the reward and shop rolls carry on where they were: what you'd be offered next is the same
  if (back) {
    check('next spell offer matches', same(spellChoices(back.run, 'fight'), spellChoices(run, 'fight')));
    check('next shop stock matches', same(stock(back.run), stock(run)));
    check('next act matches', nextAct(back.run) === nextAct(run) && same(back.run.map, run.map));
  }

  // ---- each spot comes back ----
  const r2 = midRun();
  const items = stock(r2);
  items[0].sold = true;
  saveRun(r2, { at: 'shop', items });
  check('shop stock and what was sold come back', same(loadRun()?.spot, { at: 'shop', items }));
  saveRun(r2, { at: 'reward', gold: 22, relic: 'whetstone', offer: ['r-stab'] });
  const rw = loadRun()?.spot;
  check('reward comes back', rw?.at === 'reward' && rw.gold === 22 && rw.relic === 'whetstone');
  saveRun(r2, { at: 'node' });
  check('node spot comes back', loadRun()?.spot.at === 'node');

  // ---- a finished run is never saved ----
  r2.over = 'dead';
  saveRun(r2, { at: 'map' });
  check('a dead run clears the save', !hasSavedRun());
  saveRun(midRun(), { at: 'map' });
  clearRun();
  check('clearRun forgets it', getSave('expedition') === null);

  // ---- damaged and outdated saves are dropped ----
  const good = (): Record<string, unknown> => { saveRun(midRun(), { at: 'map' }); return JSON.parse(JSON.stringify(getSave('expedition'))); };
  const drops = (name: string, edit: (s: any) => void): void => {
    const s = good();
    edit(s);
    setSave('expedition', s);
    const warn = console.warn; console.warn = () => {};
    const out = loadRun();
    console.warn = warn;
    check(`dropped: ${name}`, out === null && !hasSavedRun());
  };
  drops('older version', s => { s.v = RUN_SAVE_VERSION - 1; });
  drops('newer version', s => { s.v = RUN_SAVE_VERSION + 1; });
  drops('unknown class', s => { s.run.cls = 'bard'; });
  drops('map node pointing off the map', s => { s.run.map[0].next = [999]; });
  drops('unknown monster', s => { s.run.map[0].pack = ['dragonzilla']; });
  drops('no HP left', s => { s.run.hp = 0; });
  drops('stepped off the map', s => { s.run.at = 500; });
  drops('unknown spot', s => { s.spot = { at: 'tavern' }; });
  drops('not an object', s => { s.run = 'hi'; });

  // ---- what's gone is left out, the rest kept ----
  const s = good();
  (s.run as any).deck['not-a-spell'] = 2;
  (s.run as any).relics.push('not-a-relic');
  setSave('expedition', s);
  const kept = loadRun();
  check('unknown spells and relics are left out', !!kept && !kept.run.deck['not-a-spell'] && !kept.run.relics.includes('not-a-relic') && kept.run.relics.length === 2);
  check('hand-edited prototype keys do nothing', ({} as any).polluted === undefined);

  console.log(failed ? `\n${failed} check(s) failed` : '\nall expedition save checks passed');
  if (failed) process.exit(1);
}

void main();
