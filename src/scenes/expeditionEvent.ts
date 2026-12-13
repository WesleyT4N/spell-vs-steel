// Expedition event rooms: the event's picture and story, its choices (each showing what it does, gambles with
// their odds), then what happened. Deck picks open the deck or a row of spell cards; a fight goes to the battle
// and is rewarded like an elite. The data and rules are in src/game/expeditionEvents.ts.
import { pushScene, popScene, replaceScene, hint, zone, type Scene } from './scene';
import { CARDS } from '../game/cards';
import { addSpell, saveRun, type ExpeditionRun, type MapNode } from '../game/expedition';
import { eventOf, choicesOf, blocked, applyOutcome, pickChoices, type ExpEvent, type EventChoice, type Outcome } from '../game/expeditionEvents';
import { getMobSprite } from '../art/mobSprites';
import { drawFighterSprite } from '../art/sprites';
import { assetImage } from '../engine/assets';
import { UW, P, type Ctx } from '../engine/gfx';
import { drawText, drawTextCentered, wrap } from '../engine/font';
import { wasPressed, navPressed, k } from '../engine/input';
import type { PadMode } from '../engine/touch';
import { playMusic, sfx } from '../engine/audio';
import { win, plaque, banner, INK, INK2, TRIM, RED_INK, BLUE_INK, GOLD, PAPER } from './skin';
import { drawCardFace, drawCardDetail, CARD_W, CARD_H } from './cardView';
import { ExpeditionMapScene, ExpeditionBattleScene, DeckScene, backdrop, runLine, pointerPick, SETTLE } from './expedition';

/** The picture's size on screen (the art is drawn 1:1, never stretched). */
const ART = 144;

export class EventScene implements Scene {
  t = 0;
  sel = 0;
  ev: ExpEvent;
  /** What happened, once a choice is made; empty while choosing. */
  result: string[] = [];
  /** A deck pick in progress: run `then` once the deck screen reports a pick. */
  private waiting: { then: () => void; picked: boolean } | null = null;
  constructor(private run: ExpeditionRun, private node: MapNode) { this.ev = eventOf(node.event ?? ''); }

  enter(): void { playMusic('menu'); }
  resume(): void {
    const w = this.waiting;
    if (!w) return;
    this.waiting = null;
    if (w.picked) w.then();
    // backed out of the deck: nothing happened, choose again
  }
  pad(): PadMode { return 'none'; }

  private get choices(): EventChoice[] { return choicesOf(this.ev); }

  /** The choice is made: show what happened. The run saves as back on the map, so the event can't be taken twice. */
  private done(lines: string[]): void {
    this.result = lines.length ? lines : ['NOTHING HAPPENS.'];
    this.sel = 0; this.t = 0;
    saveRun(this.run, { at: 'map' });
  }

  /** Open the deck to remove or copy a spell; `after` runs once one is picked. */
  private deckPick(mode: 'remove' | 'copy', after: () => void): void {
    const w = { then: after, picked: false };
    this.waiting = w;
    pushScene(new DeckScene(this.run, mode, () => { w.picked = true; }));
  }

  /** A row of spells to pick 1 from; `after` runs with the spell's name once one is taken. */
  private spellPick(rarity: 'uncommon' | 'legendary', title: string, after: (name: string) => void): void {
    const ids = pickChoices(this.run, rarity);
    if (!ids.length) { after(''); return; }
    const w = { then: () => after(CARDS[picked.id]?.name.toUpperCase() ?? ''), picked: false };
    const picked = { id: '' };
    this.waiting = w;
    pushScene(new SpellPickScene(this.run, ids, title, id => { picked.id = id; w.picked = true; }));
  }

  private choose(i: number): void {
    const c = this.choices[i], run = this.run;
    if (c.label === 'LEAVE' && !c.outcome && !c.gamble) { sfx('select'); replaceScene(new ExpeditionMapScene(run)); return; }
    if (blocked(run, c)) { sfx('back'); return; }
    sfx('select');
    const pay = (): void => { if (c.cost) run.gold -= c.cost; };
    if (c.gamble) {
      pay();
      const won = run.roll() < c.gamble.chance;
      const said = applyOutcome(run, won ? c.gamble.win : c.gamble.lose);
      sfx(won ? 'confirm' : 'back');
      this.done([won ? c.gamble.winText : c.gamble.loseText, ...said]);
      return;
    }
    const o: Outcome = c.outcome ?? {};
    if (o.fight) {
      // rewarded like an elite: gold, a relic and rarer spells
      pay();
      saveRun(run, { at: 'eventFight' });
      replaceScene(new ExpeditionBattleScene(run, { ...this.node, kind: 'elite', pack: o.fight.slice(), event: undefined }));
      return;
    }
    const finish = (extra: string[] = []): void => { pay(); this.done([...extra, ...applyOutcome(run, { ...o, deck: undefined })]); sfx('confirm'); };
    if (o.deck === 'remove') { this.deckPick('remove', () => finish(['SPELL REMOVED'])); return; }
    if (o.deck === 'copy') { this.deckPick('copy', () => finish(['SPELL COPIED'])); return; }
    if (o.deck === 'swap') {
      this.deckPick('remove', () => {
        // the new spell's screen opens on top once the deck has closed
        queueMicrotask(() => this.spellPick('uncommon', 'PICK A NEW SPELL', name => finish([name ? `SWAPPED FOR ${name}` : 'SPELL REMOVED'])));
      });
      return;
    }
    if (o.deck === 'uncommon' || o.deck === 'legendary') {
      // the price (gold, HP) is paid up front: the pick that follows can't be backed out of
      pay();
      const said = applyOutcome(run, { ...o, deck: undefined });
      this.spellPick(o.deck, o.deck === 'legendary' ? 'PICK A LEGENDARY' : 'PICK A SPELL', name => { this.done([name ? `LEARNED ${name}` : 'NOTHING FITS YOUR DECK', ...said]); sfx('confirm'); });
      return;
    }
    finish();
  }

  update(dt: number): void {
    this.t += dt;
    if (this.t < SETTLE) return;
    if (this.result.length) {
      const act = pointerPick('go', 0, () => undefined);
      if (act >= 0 || wasPressed('confirm') || wasPressed('attack') || wasPressed('back')) { sfx('select'); replaceScene(new ExpeditionMapScene(this.run)); }
      return;
    }
    const n = this.choices.length;
    const act = pointerPick('choice', this.sel, i => { this.sel = i; });
    if (act >= 0) { this.choose(act); return; }
    if (navPressed('up', dt)) { this.sel = (this.sel + n - 1) % n; sfx('move'); }
    if (navPressed('down', dt)) { this.sel = (this.sel + 1) % n; sfx('move'); }
    if (wasPressed('confirm') || wasPressed('attack')) this.choose(this.sel);
  }

  draw(c: Ctx, tick: number, ui: Ctx): void {
    backdrop(c, tick, this.run);
    const run = this.run, ev = this.ev;
    banner(ui, ev.name, UW / 2, 3);
    drawTextCentered(ui, runLine(run), UW / 2, 30, '#fcfcfc', 1, true);
    // the picture
    const ax = 14, ay = 44;
    win(ui, ax - 4, ay - 4, ART + 8, ART + 8);
    this.drawArt(ui, ax, ay, tick);
    // the story
    const tx = ax + ART + 16, tw = UW - tx - 12;
    let y = ay - 4;
    const story = wrap(ev.story, Math.floor((tw - 16) / 6));
    win(ui, tx, y, tw, story.length * 10 + 12);
    story.forEach((l, i) => drawText(ui, l, tx + 8, y + 7 + i * 10, INK, 1));
    y += story.length * 10 + 20;
    if (this.result.length) { this.drawResult(ui, tx, y, tw); return; }
    // the choices: name, what it does, and why not when it can't be picked
    this.choices.forEach((ch, i) => {
      const why = blocked(run, ch), lines = wrap(ch.text, Math.floor((tw - 16) / 6)), h = 18 + lines.length * 9 + (why ? 9 : 0);
      zone(`choice:${i}`, tx, y, tw, h);
      const on = i === this.sel, ink = plaque(ui, tx, y, tw, h, on);
      const head = ch.cost ? `${ch.label}  (${ch.cost}G)` : ch.label;
      drawText(ui, head, tx + 8, y + 5, why ? TRIM : on ? ink : ch.gamble ? RED_INK : BLUE_INK, 1);
      if (ch.gamble) { const odds = `GAMBLE ${Math.round(ch.gamble.chance * 100)}%`; drawText(ui, odds, tx + tw - 8 - odds.length * 6, y + 5, on ? ink : RED_INK, 1); }
      lines.forEach((l, j) => drawText(ui, l, tx + 8, y + 16 + j * 9, why ? TRIM : on ? ink : INK2, 1));
      if (why) drawText(ui, why, tx + 8, y + 16 + lines.length * 9, on ? ink : RED_INK, 1);
      y += h + 5;
    });
    hint(ui, `CLICK OR ${k('up')}/${k('down')}: PICK   ${k('attack')}: CHOOSE`);
  }

  private drawResult(ui: Ctx, x: number, y: number, w: number): void {
    const lines = this.result.flatMap(l => wrap(l, Math.floor((w - 16) / 6)));
    win(ui, x, y, w, lines.length * 11 + 14, { accent: GOLD });
    lines.forEach((l, i) => drawText(ui, l, x + 8, y + 8 + i * 11, i === 0 ? BLUE_INK : INK, 1));
    y += lines.length * 11 + 24;
    zone('go:0', x, y, w, 18);
    const ink = plaque(ui, x, y, w, 18, true);
    drawTextCentered(ui, 'CONTINUE', x + w / 2, y + 6, ink, 1, false);
    hint(ui, `CLICK OR ${k('attack')}: CONTINUE`);
  }

  /** The event's painting (assets/events/<id>.png); until it has one, its monster or a question mark. */
  private drawArt(ui: Ctx, x: number, y: number, tick: number): void {
    const img = assetImage(`events/${this.ev.id}.png`);
    if (img) { ui.drawImage(img, x + Math.round((ART - img.width) / 2), y + Math.round((ART - img.height) / 2)); return; }
    P(ui, PAPER, x, y, ART, ART);
    const fight = this.ev.choices.find(ch => ch.outcome?.fight)?.outcome?.fight?.[0];
    if (fight) { const s = getMobSprite(fight); drawFighterSprite(ui, s, x + ART / 2, y + ART / 2 + s.h, true, 'none', 2); return; }
    drawTextCentered(ui, '?', x + ART / 2, y + ART / 2 - 14 + (tick % 40 < 20 ? 0 : 1), BLUE_INK, 4, false);
  }
}

/** Pick 1 of a few spells (no skipping: the price is already paid). */
export class SpellPickScene implements Scene {
  t = 0;
  sel = 0;
  constructor(private run: ExpeditionRun, private ids: string[], private title: string, private onPick: (id: string) => void) {}
  pad(): PadMode { return 'none'; }

  private take(i: number): void {
    const id = this.ids[i];
    if (!id) return;
    addSpell(this.run, id);
    sfx('confirm');
    this.onPick(id);
    popScene();
  }

  update(dt: number): void {
    this.t += dt;
    if (this.t < SETTLE) return;
    const n = this.ids.length;
    const act = pointerPick('pick', this.sel, i => { this.sel = i; });
    if (act >= 0) { this.take(act); return; }
    if (navPressed('left', dt) || navPressed('up', dt)) { this.sel = (this.sel + n - 1) % n; sfx('move'); }
    if (navPressed('right', dt) || navPressed('down', dt)) { this.sel = (this.sel + 1) % n; sfx('move'); }
    if (wasPressed('confirm') || wasPressed('attack')) this.take(this.sel);
  }

  draw(c: Ctx, tick: number, ui: Ctx): void {
    backdrop(c, tick, this.run);
    banner(ui, this.title, UW / 2, 3);
    let y = 40;
    const n = this.ids.length, gap = 10, rowW = n * CARD_W + (n - 1) * gap, x0 = Math.round(UW / 2 - rowW / 2);
    this.ids.forEach((id, i) => {
      const x = x0 + i * (CARD_W + gap), lift = i === this.sel ? -6 : 0;
      zone(`pick:${i}`, x, y, CARD_W, CARD_H);
      drawCardFace(ui, CARDS[id], x, y + lift, { lit: i === this.sel });
      const have = this.run.deck[id] ?? 0;
      if (have) drawTextCentered(ui, `YOU HAVE ${have}`, x + CARD_W / 2, y + CARD_H + 4, '#fcfcfc', 1, true);
    });
    y += CARD_H + 18;
    const card = CARDS[this.ids[this.sel]];
    if (card) { win(ui, 70, y, UW - 140, 296 - y); drawCardDetail(ui, card, 80, y + 8, UW - 160, 1); }
    hint(ui, `CLICK OR ${k('left')}/${k('right')}: PICK   ${k('attack')}: TAKE`);
  }
}
