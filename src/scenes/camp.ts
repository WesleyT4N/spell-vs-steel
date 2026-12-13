// Title > EXPEDITION MODE opens the BASE CAMP: set out (or pick a saved run back up), and the CAMP SHOP, where the
// currency act bosses pay buys relics that can then drop in runs, starting spell decks and small boosts.
import { pushScene, popScene, drawMenu, hint, zone, isHot, listMouse, type Scene } from './scene';
import { CharSelectScene } from './select';
import { ExpeditionContinueScene, pointerPick, SETTLE } from './expedition';
import { useStage, getArena } from '../game/battleView';
import { drawStage } from '../art/arena';
import { getSprite, drawFighterSprite, defaultSkin } from '../art/sprites';
import { CARDS } from '../game/cards';
import { CLASS_INFO, PLAYABLE } from '../game/classes';
import { RELICS, ACTS, hasSavedRun } from '../game/expedition';
import {
  loadMeta, buy, campStarters, boostRank, boostPrice, BOOSTS, BOOST_RANKS, PRICE, CURRENCY, BOSS_PAY, type CampKind, type Meta,
} from '../game/expeditionMeta';
import { UW, screenRect, type Ctx } from '../engine/gfx';
import { drawText, drawTextCentered, textWidth, wrap } from '../engine/font';
import { wasPressed, navPressed, k, mouse } from '../engine/input';
import { playMusic, sfx } from '../engine/audio';
import { win, plaque, banner, INK, INK2, TRIM, RED_INK, BLUE_INK, GOLD } from './skin';

/** The Forest behind the camp's menus, washed out so the parchment reads. */
function campBackdrop(c: Ctx, tick: number): void {
  useStage(ACTS[0].stage);
  drawStage(c, getArena(), tick);
  c.fillStyle = 'rgba(40,20,0,0.45)';
  c.fillRect(...screenRect());
}

/** A little gold star: Renown's mark. */
function cup(ui: Ctx, x: number, y: number): void {
  ui.fillStyle = GOLD;
  ui.fillRect(x + 3, y, 1, 2); ui.fillRect(x, y + 2, 7, 2); ui.fillRect(x + 1, y + 4, 5, 1); ui.fillRect(x + 1, y + 5, 2, 2); ui.fillRect(x + 4, y + 5, 2, 2);
}

export class CampScene implements Scene {
  t = 0;
  sel = 0;
  private meta: Meta = loadMeta();
  enter(): void { playMusic('menu'); }
  resume(): void { this.meta = loadMeta(); playMusic('menu'); }
  private get items(): string[] { return [hasSavedRun() ? 'CONTINUE RUN' : 'NEW RUN', 'CAMP SHOP', 'BACK']; }

  private choose(i: number): void {
    const pick = this.items[i];
    if (pick === 'BACK') { sfx('back'); popScene(); return; }
    sfx('select');
    if (pick === 'CAMP SHOP') pushScene(new CampShopScene());
    else if (pick === 'CONTINUE RUN') pushScene(new ExpeditionContinueScene());
    else pushScene(new CharSelectScene(undefined, 0, 'expedition'));
  }

  update(dt: number): void {
    this.t += dt;
    if (this.t < SETTLE) return;
    const n = this.items.length;
    const clicked = listMouse('menu', this.sel, i => { this.sel = i; sfx('move'); });
    if (navPressed('up', dt)) { this.sel = (this.sel + n - 1) % n; sfx('move'); }
    if (navPressed('down', dt)) { this.sel = (this.sel + 1) % n; sfx('move'); }
    if (wasPressed('back') || mouse.rclick) { sfx('back'); popScene(); return; }
    if (wasPressed('confirm') || wasPressed('attack') || clicked >= 0) this.choose(clicked >= 0 ? clicked : this.sel);
  }

  draw(c: Ctx, tick: number, ui: Ctx): void {
    campBackdrop(c, tick);
    banner(ui, 'BASE CAMP', UW / 2, 3);
    const m = this.meta, pw = 400, px = Math.round(UW / 2 - pw / 2), py = 36, ph = 152;
    win(ui, px, py, pw, ph, { accent: GOLD });
    const top = `${m.coins} ${CURRENCY}`;
    cup(ui, Math.round(UW / 2 - textWidth(top, 2) / 2) - 14, py + 11);
    drawTextCentered(ui, top, UW / 2, py + 10, BLUE_INK, 2, false);
    drawTextCentered(ui, `ACT BOSSES PAY ${BOSS_PAY.join(' / ')}. WIN TO UNLOCK HEAT.`, UW / 2, py + 30, INK2, 1, false);
    // each class and the Heat it may start at
    const cw = Math.floor((pw - 20) / PLAYABLE.length);
    PLAYABLE.forEach((cls, i) => {
      const cx = px + 10 + i * cw + cw / 2, best = m.heat[cls];
      drawFighterSprite(ui, getSprite(cls, defaultSkin(cls), false), cx, py + 96 - (i === Math.floor(tick / 30) % PLAYABLE.length ? (Math.floor(tick / 4) % 2) * 2 : 0), false, 'none', 1);
      drawTextCentered(ui, CLASS_INFO[cls].name, cx, py + 104, INK, 1, false);
      drawTextCentered(ui, best === undefined ? 'NO WINS' : `WON HEAT ${best}`, cx, py + 116, best === undefined ? TRIM : RED_INK, 1, false);
    });
    drawMenu(ui, this.items, this.sel, UW / 2, py + ph + 18, tick, { width: 180, gap: 22 });
    hint(ui, `CLICK OR ${k('up')}/${k('down')} + ${k('attack')}: CHOOSE   ${k('cast')}: BACK`);
  }
}

// ---------- the shop ----------

interface Row { kind: CampKind; id: string; name: string; group?: string }
const TABS: Array<{ kind: CampKind; name: string }> = [{ kind: 'relic', name: 'RELICS' }, { kind: 'starter', name: 'DECKS' }, { kind: 'boost', name: 'BOOSTS' }];

export class CampShopScene implements Scene {
  t = 0;
  tab = 0;
  sel = 0;
  private meta: Meta = loadMeta();
  /** A short line after a purchase (or why it didn't go through). */
  private note = '';
  private noteT = 0;
  enter(): void { playMusic('menu'); }

  private rows(): Row[] {
    const kind = TABS[this.tab].kind;
    if (kind === 'relic') return RELICS.filter(r => r.camp).map(r => ({ kind, id: r.id, name: r.name }));
    if (kind === 'starter') return campStarters().map(s => ({ kind, id: s.id, name: s.name, group: CLASS_INFO[s.cls].name }));
    return BOOSTS.map(b => ({ kind, id: b.id, name: b.name }));
  }

  /** Price, or null when owned / maxed. */
  private price(r: Row): number | null {
    const m = this.meta;
    if (r.kind === 'relic') return m.relics.includes(r.id) ? null : PRICE.relic;
    if (r.kind === 'starter') return m.starters.includes(r.id) ? null : PRICE.starter;
    return boostPrice(m, r.id as typeof BOOSTS[number]['id']);
  }

  private buyRow(i: number): void {
    const r = this.rows()[i];
    if (!r) return;
    const price = this.price(r);
    if (price === null) { sfx('back'); this.say('ALREADY YOURS'); return; }
    if (this.meta.coins < price) { sfx('back'); this.say(`NOT ENOUGH ${CURRENCY}`); return; }
    if (!buy(r.kind, r.id)) { sfx('back'); return; }
    this.meta = loadMeta();
    sfx('confirm');
    this.say(r.kind === 'relic' ? `${r.name} CAN NOW TURN UP IN RUNS` : r.kind === 'starter' ? `${r.name} ADDED TO ${r.group} STARTING DECKS` : `${r.name} RANK ${boostRank(this.meta, r.id as typeof BOOSTS[number]['id'])}`);
  }
  private say(s: string): void { this.note = s; this.noteT = 2.5; }

  private setTab(t: number): void { this.tab = (t + TABS.length) % TABS.length; this.sel = 0; sfx('move'); }

  update(dt: number): void {
    this.t += dt;
    this.noteT = Math.max(0, this.noteT - dt);
    if (this.t < SETTLE) return;
    if (mouse.click) for (let i = 0; i < TABS.length; i++) if (isHot(`tab:${i}`) && i !== this.tab) { this.setTab(i); return; }
    const n = this.rows().length;
    const act = pointerPick('camp', this.sel, i => { this.sel = i; });
    if (act >= 0) { this.buyRow(act); return; }
    if (navPressed('left', dt)) this.setTab(this.tab - 1);
    if (navPressed('right', dt)) this.setTab(this.tab + 1);
    if (navPressed('up', dt)) { this.sel = (this.sel + n - 1) % n; sfx('move'); }
    if (navPressed('down', dt)) { this.sel = (this.sel + 1) % n; sfx('move'); }
    if (wasPressed('back') || mouse.rclick) { sfx('back'); popScene(); return; }
    if (wasPressed('confirm') || wasPressed('attack')) this.buyRow(this.sel);
  }

  draw(c: Ctx, tick: number, ui: Ctx): void {
    campBackdrop(c, tick);
    banner(ui, 'CAMP SHOP', UW / 2, 3);
    const m = this.meta, rows = this.rows();
    // tabs
    const tw = 80, tx0 = 12;
    TABS.forEach((t, i) => {
      const x = tx0 + i * (tw + 4);
      zone(`tab:${i}`, x, 32, tw, 16);
      const ink = plaque(ui, x, 32, tw, 16, i === this.tab);
      drawTextCentered(ui, t.name, x + tw / 2, 37, i === this.tab ? ink : INK2, 1, false);
    });
    const coins = `${m.coins} ${CURRENCY}`;
    cup(ui, UW - 16 - textWidth(coins) - 12, 36);
    drawText(ui, coins, UW - 16 - textWidth(coins), 37, GOLD, 1);
    // the list
    const x0 = 12, w = 3 * tw + 8, y0 = 54, rowH = rows.length > 10 ? 15 : 20, gap = rows.length > 10 ? 1 : 3;
    rows.forEach((r, i) => {
      const y = y0 + i * (rowH + gap), on = i === this.sel, price = this.price(r);
      zone(`camp:${i}`, x0, y, w, rowH);
      const ink = plaque(ui, x0, y, w, rowH, on);
      const ty = y + Math.round((rowH - 7) / 2);
      const label = r.group ? `${r.group}: ${r.name}` : r.name;
      drawText(ui, label, x0 + 8, ty, price === null ? TRIM : on ? ink : INK, 1);
      const tag = r.kind === 'boost' ? `${boostRank(m, r.id as typeof BOOSTS[number]['id'])}/${BOOST_RANKS}  ${price === null ? 'MAX' : price}` : price === null ? 'OWNED' : `${price}`;
      drawText(ui, tag, x0 + w - 8 - textWidth(tag), ty, price === null ? TRIM : m.coins < price ? (on ? '#fcb8a0' : RED_INK) : on ? ink : INK, 1);
    });
    // what the picked row is
    const r = rows[this.sel], px = x0 + w + 10, pw = UW - px - 12, py = 54, ph = 296 - py;
    win(ui, px, py, pw, ph);
    if (r) this.detail(ui, r, px, py, pw);
    if (this.noteT > 0) drawTextCentered(ui, this.note, UW / 2, 286, '#fcfcfc', 1, true);
    hint(ui, `CLICK OR ${k('up')}/${k('down')}: PICK   ${k('left')}/${k('right')}: TAB   ${k('attack')}: BUY   ${k('cast')}: BACK`);
  }

  private detail(ui: Ctx, r: Row, x: number, y: number, w: number): void {
    const cx = x + w / 2, cols = Math.floor((w - 12) / 6);
    let yy = y + 10;
    drawTextCentered(ui, r.kind === 'relic' ? 'RELIC' : r.kind === 'starter' ? 'STARTING DECK' : 'BOOST', cx, yy, BLUE_INK, 1, false);
    yy += 14;
    for (const l of wrap(r.name, cols)) { drawTextCentered(ui, l, cx, yy, INK, 1, false); yy += 10; }
    yy += 6;
    const text: string[] = [];
    if (r.kind === 'relic') text.push(RELICS.find(x => x.id === r.id)?.text ?? '', '', 'ONCE BOUGHT IT CAN DROP FROM ELITES AND SHOPS IN ANY RUN.');
    if (r.kind === 'boost') {
      const b = BOOSTS.find(x => x.id === r.id)!;
      text.push(`${b.text} PER RANK.`, '', `RANK ${boostRank(this.meta, b.id)} OF ${BOOST_RANKS}. EVERY CLASS, EVERY RUN.`);
    }
    for (const t of text) for (const l of wrap(t, cols)) { drawTextCentered(ui, l, cx, yy, INK2, 1, false); yy += 10; }
    if (r.kind === 'starter') {
      const s = campStarters().find(x => x.id === r.id)!;
      drawFighterSprite(ui, getSprite(s.cls, defaultSkin(s.cls), false), cx, yy + 26, false, 'none', 1);
      yy += 34;
      drawTextCentered(ui, `10 SPELLS FOR ${CLASS_INFO[s.cls].name}`, cx, yy, INK2, 1, false);
      yy += 12;
      for (const [id, n] of Object.entries(s.cards)) { drawText(ui, `${n}X ${CARDS[id].name.toUpperCase()}`, x + 10, yy, INK, 1); yy += 10; }
    }
  }
}
