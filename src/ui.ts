// Menus, leaderboard tower, tyre monitor, results, controls (EvoFox One S map + rebinding,
// keyboard list), settings and the touch pedals.
import { Input, ACTION_LABELS, KEYMAP, Action, PadBind } from './input';
import { TEAMS, Team, teamById } from './teams';
import { TRACKS, buildTrack } from './track';
import { DIFFICULTY, COMPOUNDS, Compound, Entry, Race } from './sim';
import { fmt, tyreColor } from './dash';
import type { Tyre } from './sim';

export interface Settings {
  mode: 'race' | 'trial'; track: string; team: string; difficulty: number; laps: number; gridPos: number; tla: string;
  compound: Compound; line: number; autoGear: boolean; abs: boolean; tc: boolean; autoAero: boolean;
  guide: 'full' | 'line' | 'off'; volume: number; voice: boolean; rumble: boolean; touchSteer: 'wheel' | 'tilt';
  sens: number; rot: number; deadzone: number; touch: boolean; tower: boolean; side: boolean;
}
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window || navigator.maxTouchPoints > 1;
export const DEFAULTS: Settings = {
  mode: 'race', track: 'veloce', team: 'mclaren', difficulty: 1, laps: 5, gridPos: 12, tla: 'YOU',
  compound: 'M', line: 0.5, autoGear: false, abs: true, tc: true, autoAero: false,
  guide: 'full', volume: 0.8, voice: true, rumble: true, touchSteer: 'wheel', sens: 1, rot: 110, deadzone: 0.06,
  touch: isTouch, tower: true, side: true,
};
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const svgEl = (tag: string, a: Record<string, string | number>, p?: Element) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  p?.appendChild(e); return e;
};

// EvoFox One S / Xbox layout
const PAD_CTLS: { idx: number; x: number; y: number; shape: 'c' | 'trig' | 'bump' | 'd' | 'pill' | 'stick'; g: string; name: string }[] = [
  { idx: 6, x: 150, y: 30, shape: 'trig', g: 'LT', name: 'LT' }, { idx: 7, x: 450, y: 30, shape: 'trig', g: 'RT', name: 'RT' },
  { idx: 4, x: 158, y: 70, shape: 'bump', g: 'LB', name: 'LB' }, { idx: 5, x: 442, y: 70, shape: 'bump', g: 'RB', name: 'RB' },
  { idx: 10, x: 180, y: 150, shape: 'stick', g: 'L', name: 'L3' }, { idx: 11, x: 372, y: 226, shape: 'stick', g: 'R', name: 'R3' },
  { idx: 12, x: 232, y: 202, shape: 'd', g: '▲', name: 'D-pad ▲' }, { idx: 13, x: 232, y: 250, shape: 'd', g: '▼', name: 'D-pad ▼' },
  { idx: 14, x: 208, y: 226, shape: 'd', g: '◀', name: 'D-pad ◀' }, { idx: 15, x: 256, y: 226, shape: 'd', g: '▶', name: 'D-pad ▶' },
  { idx: 3, x: 420, y: 120, shape: 'c', g: 'Y', name: 'Y' }, { idx: 0, x: 420, y: 180, shape: 'c', g: 'A', name: 'A' },
  { idx: 2, x: 390, y: 150, shape: 'c', g: 'X', name: 'X' }, { idx: 1, x: 450, y: 150, shape: 'c', g: 'B', name: 'B' },
  { idx: 8, x: 268, y: 150, shape: 'pill', g: '⧉', name: 'View' }, { idx: 9, x: 332, y: 150, shape: 'pill', g: '≡', name: 'Menu' },
  { idx: 16, x: 300, y: 104, shape: 'c', g: '⌂', name: 'Home' },
];
const BTN_NAME: Record<number, string> = Object.fromEntries(PAD_CTLS.map((c) => [c.idx, c.name]));
const bindName = (b: PadBind) => b.kind === 'button' ? BTN_NAME[b.index] ?? `Btn ${b.index}` : `Axis ${b.index}${b.dir > 0 ? '+' : '−'}`;
const PAD_ACTIONS: Action[] = ['upshift', 'downshift', 'ot', 'xmode', 'pl', 'radio', 'neutral', 'start', 'box', 'page', 'pause', 'plus1', 'minus1', 'multiPrev', 'multiNext', 'plus10', 'drink', 'ack', 'mark', 'recover'];

export class UI {
  s: Settings;
  onStart?: () => void; onResume?: () => void; onRestart?: () => void; onQuit?: () => void; onRecover?: () => void;
  onSettings?: (s: Settings) => void;
  towerMode: 'int' | 'gap' = 'int';
  touchState = { thr: 0, brk: 0 };
  tilt = 0;
  private padEls = new Map<number, SVGElement>();
  private rowsPrev = new Map<number, number>();
  private returnTo: 'menu' | 'pause' = 'menu';

  constructor(private input: Input) {
    try { this.s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('f1w.settings') || '{}') }; } catch { this.s = { ...DEFAULTS }; }
    this.buildMenu(); this.buildPause(); this.buildControls(); this.buildSettings(); this.buildTouch();
    $('tw-mode').onclick = () => { this.towerMode = this.towerMode === 'int' ? 'gap' : 'int'; $('tw-mode').textContent = this.towerMode === 'int' ? 'INTERVAL' : 'GAP TO LEADER'; };
    input.onPadChange = () => this.padStatus();
    this.applyLayout();
  }
  save() { localStorage.setItem('f1w.settings', JSON.stringify(this.s)); }
  show(id: string) { $(id).classList.remove('hidden'); }
  hide(id: string) { $(id).classList.add('hidden'); }
  isOpen(id: string) { return !$(id).classList.contains('hidden'); }

  // ================================================================ menu
  private seg(id: string, get: () => string, set: (v: string) => void) {
    const box = $(id);
    const refresh = () => box.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('sel', b.dataset.v === get()));
    box.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => { set(b.dataset.v!); this.save(); refresh(); this.refreshMenu(); }));
    refresh();
  }
  private buildMenu() {
    const s = this.s;
    const diff = $('m-diff');
    DIFFICULTY.forEach((d, i) => { const b = document.createElement('button'); b.dataset.v = String(i); b.textContent = d.name; diff.appendChild(b); });
    this.seg('m-mode', () => s.mode, (v) => (s.mode = v as Settings['mode']));
    this.seg('m-diff', () => String(s.difficulty), (v) => (s.difficulty = +v));
    this.seg('m-cmp', () => s.compound, (v) => (s.compound = v as Compound));
    // circuits
    const tb = $('m-tracks');
    for (const d of TRACKS) {
      const t = buildTrack(d);
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.px[i]); x1 = Math.max(x1, t.px[i]); z0 = Math.min(z0, t.pz[i]); z1 = Math.max(z1, t.pz[i]); }
      const sc = 64 / Math.max(x1 - x0, z1 - z0), ox = (100 - (x1 - x0) * sc) / 2, oz = (70 - (z1 - z0) * sc) / 2;
      let p = '';
      for (let i = 0; i < t.n; i += 6) p += `${i ? 'L' : 'M'}${(ox + (t.px[i] - x0) * sc).toFixed(1)} ${(oz + (t.pz[i] - z0) * sc).toFixed(1)}`;
      const b = document.createElement('button');
      b.className = 'circuit'; b.dataset.id = d.id;
      b.innerHTML = `<svg viewBox="0 0 100 70"><path d="${p}Z"/><circle cx="${(ox + (t.px[0] - x0) * sc).toFixed(1)}" cy="${(oz + (t.pz[0] - z0) * sc).toFixed(1)}" r="3.5"/></svg><div class="n">${d.name}</div><div class="e">${(d.length / 1000).toFixed(2)} km</div>`;
      b.onclick = () => { s.track = d.id; this.save(); this.refreshMenu(); };
      tb.appendChild(b);
    }
    // teams
    const tm = $('m-teams');
    for (const t of TEAMS) {
      const b = document.createElement('button');
      b.className = 'team'; b.dataset.id = t.id; b.style.setProperty('--c', t.ui);
      b.innerHTML = `<div class="n">${t.name}</div><div class="e">${t.engine.supplier} · with ${t.drivers[0]}</div>`;
      b.onclick = () => { s.team = t.id; this.save(); this.refreshMenu(); };
      tm.appendChild(b);
    }
    const grid = $<HTMLSelectElement>('m-grid');
    for (let i = 1; i <= 22; i++) { const o = document.createElement('option'); o.value = String(i); o.textContent = `P${i}`; grid.appendChild(o); }
    const laps = $<HTMLSelectElement>('m-laps'), tla = $<HTMLInputElement>('m-tla');
    const line = $<HTMLSelectElement>('m-line'), gear = $<HTMLSelectElement>('m-gear');
    const abs = $<HTMLInputElement>('m-abs'), tc = $<HTMLInputElement>('m-tc'), aero = $<HTMLInputElement>('m-aero');
    laps.value = String(s.laps); grid.value = String(s.gridPos); tla.value = s.tla; line.value = String(s.line); gear.value = s.autoGear ? '1' : '0';
    abs.checked = s.abs; tc.checked = s.tc; aero.checked = s.autoAero;
    laps.onchange = () => { s.laps = +laps.value; this.save(); this.refreshMenu(); };
    grid.onchange = () => { s.gridPos = +grid.value; this.save(); };
    tla.oninput = () => { s.tla = tla.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3); tla.value = s.tla; this.save(); };
    line.onchange = () => { s.line = +line.value; this.save(); };
    gear.onchange = () => { s.autoGear = gear.value === '1'; this.save(); };
    abs.onchange = () => { s.abs = abs.checked; this.save(); };
    tc.onchange = () => { s.tc = tc.checked; this.save(); };
    aero.onchange = () => { s.autoAero = aero.checked; this.save(); };
    $('btn-go').onclick = () => this.onStart?.();
    $('btn-controls').onclick = () => { this.returnTo = 'menu'; this.show('controls'); };
    $('btn-settings').onclick = () => { this.returnTo = 'menu'; this.loadSettingsForm(); this.show('settings'); };
    $('btn-fs').onclick = () => this.fullscreen();
    this.refreshMenu();
  }
  refreshMenu() {
    const s = this.s;
    document.querySelectorAll<HTMLButtonElement>('.circuit').forEach((b) => b.classList.toggle('sel', b.dataset.id === s.track));
    document.querySelectorAll<HTMLButtonElement>('.team').forEach((b) => b.classList.toggle('sel', b.dataset.id === s.team));
    const t = teamById(s.team), d = TRACKS.find((x) => x.id === s.track) ?? TRACKS[0];
    document.documentElement.style.setProperty('--accent', t.ui);
    const best = localStorage.getItem(`f1w.best.${d.id}`);
    $('m-info').innerHTML = `<b>${d.name}</b> · ${d.country} · ${(d.length / 1000).toFixed(3)} km · ${s.mode === 'race' ? `${s.laps} laps vs 21 CPU drivers (${DIFFICULTY[s.difficulty].name})` : 'solo hot laps'}<br>` +
      `Driving for <b>${t.name}</b> · ${t.engine.supplier} power unit · Personal best here: <b class="purple">${best ? fmt(+best) : '—'}</b>`;
    $('m-grid').parentElement!.style.opacity = s.mode === 'race' ? '1' : '.35';
    $('m-laps').parentElement!.style.opacity = s.mode === 'race' ? '1' : '.35';
  }
  fullscreen() {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (!document.fullscreenElement) {
      const req = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
      if (!req) { alert('On iPad: Share → "Add to Home Screen", then launch F1 Wheel from the Home Screen for full-screen.'); return; }
      Promise.resolve(req()).then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.('landscape').catch(() => {})).catch(() => {});
    } else document.exitFullscreen?.();
  }

  // ================================================================ pause / results
  private buildPause() {
    $('p-resume').onclick = () => this.onResume?.();
    $('p-recover').onclick = () => this.onRecover?.();
    $('p-restart').onclick = () => this.onRestart?.();
    $('p-quit').onclick = () => this.onQuit?.();
    $('p-controls').onclick = () => { this.returnTo = 'pause'; this.show('controls'); };
    $('p-settings').onclick = () => { this.returnTo = 'pause'; this.loadSettingsForm(); this.show('settings'); };
    $('r-again').onclick = () => this.onRestart?.();
    $('r-menu').onclick = () => this.onQuit?.();
  }
  showResults(race: Race) {
    const rows = [...race.entries].sort((a, b) => a.pos - b.pos);
    const lead = rows[0];
    const P = race.player;
    $('res-sub').textContent = race.setup.mode === 'race' ? `${race.c.t.def.name.toUpperCase()} · ${race.setup.laps} LAPS · YOU FINISHED P${P.pos} (STARTED P${race.startPos})` : `${race.c.t.def.name.toUpperCase()} · TIME TRIAL`;
    let h = `<div class="res-row"><span class="h">POS</span><span></span><span class="h">DRIVER</span><span class="h">TEAM</span><span class="h tm">TIME</span><span class="h tm">BEST LAP</span><span class="h">PIT</span></div>`;
    for (const e of rows) {
      const time = e === lead ? fmt(e.finishT, 3) : e.finished ? (e.lap < lead.lap ? `+${lead.lap - e.lap} LAP` : `+${(e.finishT - lead.finishT).toFixed(3)}`) : 'DNF';
      const fl = race.fastest && race.fastest.tla === e.tla;
      h += `<div class="res-row ${e.isPlayer ? 'me' : ''}"><span>${e.pos}</span><span class="bar" style="background:${e.team.ui}"></span><span>${e.tla}</span><span>${e.team.name}</span><span class="tm">${time}${e.penalty ? ` <small>(+${e.penalty}s)</small>` : ''}</span><span class="tm ${fl ? 'purple' : ''}">${fmt(e.bestLap)}</span><span>${e.stops}</span></div>`;
    }
    $('res-table').innerHTML = h;
    this.show('results');
  }

  // ================================================================ tower
  renderTower(race: Race) {
    const P = race.player;
    $('tw-lap').innerHTML = race.setup.mode === 'race'
      ? `LAP <b>${Math.max(1, Math.min(P.lap || 1, race.setup.laps))}</b>/${race.setup.laps}` : `LAP <b>${Math.max(1, P.lap)}</b>`;
    $('tw-trk').textContent = race.c.t.def.name.toUpperCase();
    const rows = [...race.entries].sort((a, b) => a.pos - b.pos);
    const box = $('tw-rows');
    const avail = box.clientHeight, rowH = (box.firstElementChild as HTMLElement)?.offsetHeight || 26;
    const maxRows = Math.max(5, Math.floor(avail / (rowH + 0.5)) - 1);
    let show: (Entry | null)[] = rows;
    if (rows.length > maxRows) {
      const top = Math.max(3, maxRows - 7);
      const pi = P.pos - 1;
      const from = Math.max(top, Math.min(rows.length - (maxRows - top - 1), pi - 3));
      show = [...rows.slice(0, top), null, ...rows.slice(from, from + maxRows - top - 1)];
      if (pi < top + 3) show = rows.slice(0, maxRows);
    }
    if (race.setup.mode === 'trial') { this.renderTrialTower(race); return; }
    let h = '';
    for (const e of show) {
      if (!e) { h += '<div class="tw-sep"></div>'; continue; }
      const prev = this.rowsPrev.get(e.id);
      const cls = [e.isPlayer ? 'me' : '', e.pit !== 'none' ? 'pit' : '', race.fastest?.tla === e.tla ? 'fl' : '', prev && prev > e.pos ? 'up' : prev && prev < e.pos ? 'down' : ''].join(' ');
      const g = e.dnf ? 'DNF' : e.pit !== 'none' ? 'PIT' : e.finished && e.pos === 1 ? '🏁' : e.pos === 1 ? (race.phase === 'race' ? 'Leader' : '—')
        : this.towerMode === 'int' ? `+${e.int.toFixed(1)}` : `+${e.gap.toFixed(1)}`;
      const c = COMPOUNDS[e.compound];
      h += `<div class="tw-row ${cls}"><span class="p">${e.pos}</span><span class="bar" style="background:${e.team.ui}"></span><span>${e.tla}${e.penalty ? `<small style="color:#ff3b3b"> +${e.penalty}</small>` : ''}</span><span class="g">${g}</span><span class="c" style="color:${c.color}">${e.compound}</span></div>`;
    }
    for (const e of rows) this.rowsPrev.set(e.id, e.pos);
    box.innerHTML = h;
  }
  lapLog: number[] = [];
  private renderTrialTower(race: Race) {
    const best = race.player.bestLap;
    let h = '';
    this.lapLog.slice(-14).forEach((t, i, arr) => {
      const n = this.lapLog.length - arr.length + i + 1;
      h += `<div class="tw-row ${t === best ? 'fl' : ''}"><span class="p">${n}</span><span class="bar" style="background:${t === best ? '#b26bff' : '#3a3f49'}"></span><span>LAP</span><span class="g">${fmt(t)}</span><span class="c"></span></div>`;
    });
    $('tw-rows').innerHTML = h || '<div class="tw-row"><span></span><span></span><span style="color:#8a93a1">NO LAPS YET</span></div>';
  }

  // ================================================================ tyre monitor
  private tyreBuilt = false;
  renderTyres(t: Tyre[], cmp: Compound, brakes: number[]) {
    const g = $('tm-tyres');
    const pos = [[16, 30], [118, 30], [12, 128], [122, 128]];
    if (!this.tyreBuilt) {
      g.innerHTML = '';
      pos.forEach(([x, y], i) => {
        svgEl('rect', { id: `tmr${i}`, x, y, width: 30, height: 48, rx: 6, fill: '#22d36b', stroke: '#000', 'stroke-width': 2 }, g);
        const tx = i % 2 === 0 ? x - 4 : x + 34, anchor = i % 2 === 0 ? 'end' : 'start';
        svgEl('text', { id: `tmt${i}`, x: x + 15, y: y + 29, 'text-anchor': 'middle', class: 'tm-t', fill: '#000' }, g);
        const a = svgEl('text', { id: `tmw${i}`, x: tx, y: y + 14, 'text-anchor': anchor, class: 'tm-s' }, g);
        const b = svgEl('text', { id: `tmp${i}`, x: tx, y: y + 28, 'text-anchor': anchor, class: 'tm-s' }, g);
        const c = svgEl('text', { id: `tmc${i}`, x: tx, y: y + 42, 'text-anchor': anchor, class: 'tm-s' }, g);
        void a; void b; void c;
      });
      this.tyreBuilt = true;
    }
    t.forEach((ty, i) => {
      $(`tmr${i}`).setAttribute('fill', tyreColor(ty.surf));
      $(`tmt${i}`).textContent = String(Math.round(ty.surf));
      $(`tmw${i}`).textContent = `${Math.round(ty.wear * 100)}%`;
      $(`tmp${i}`).textContent = `${ty.press.toFixed(1)}psi`;
      $(`tmc${i}`).textContent = `${Math.round(ty.core)}°c`;
    });
    $('tm-bf').textContent = `${Math.round(brakes[0])}°`;
    $('tm-br').textContent = `${Math.round(brakes[1])}°`;
    const c = COMPOUNDS[cmp];
    const el = $('tm-cmp'); el.textContent = c.name; el.style.color = c.color;
  }

  // ================================================================ controls
  private buildControls() {
    document.querySelectorAll<HTMLButtonElement>('#c-tabs button').forEach((b) => (b.onclick = () => {
      document.querySelectorAll('#c-tabs button').forEach((x) => x.classList.toggle('sel', x === b));
      ['pad', 'kb', 'touch'].forEach((t) => $(`tab-${t}`).classList.toggle('hidden', t !== b.dataset.t));
    }));
    $('c-close').onclick = () => { this.hide('controls'); };
    this.drawPad(); this.padList(); this.kbList();
    const rs = $<HTMLInputElement>('pad-rs'), inv = $<HTMLInputElement>('pad-inv');
    rs.checked = this.input.pad.rstick; inv.checked = this.input.pad.steer.invert;
    rs.onchange = () => { this.input.pad.rstick = rs.checked; this.input.savePad(); };
    inv.onchange = () => { this.input.pad.steer.invert = inv.checked; this.input.savePad(); };
    $('pad-reset').onclick = () => { this.input.resetPad(); rs.checked = true; inv.checked = false; this.padList(); };
    $('cap-cancel').onclick = () => { this.input.cancelCapture(); this.hide('capture'); };
    this.padStatus();
  }
  padStatus() {
    const el = $('pad-status');
    if (this.input.padName) { el.className = 'padstat ok'; el.textContent = `Connected: ${this.input.padName}${this.input.getPad()?.mapping === 'standard' ? ' — standard layout ✓' : ' — non-standard: rebind below if needed'}`; }
    else { el.className = 'padstat'; el.textContent = 'No controller detected — connect the EvoFox One S (XInput / PC mode) and press any button.'; }
  }
  private drawPad() {
    const svg = $('padsvg') as unknown as SVGSVGElement;
    svg.innerHTML = '';
    svgEl('path', { class: 'body', d: 'M128 82 C88 88 58 150 48 240 C40 312 70 352 112 342 C150 332 174 282 210 272 L390 272 C426 282 450 332 488 342 C530 352 560 312 552 240 C542 150 512 88 472 82 C424 76 384 90 300 90 C216 90 176 76 128 82 Z' }, svg);
    for (const c of PAD_CTLS) {
      let el: SVGElement;
      if (c.shape === 'trig') el = svgEl('rect', { class: 'ctl', x: c.x - 34, y: c.y - 14, width: 68, height: 26, rx: 10 }, svg);
      else if (c.shape === 'bump') el = svgEl('rect', { class: 'ctl', x: c.x - 44, y: c.y - 9, width: 88, height: 18, rx: 8 }, svg);
      else if (c.shape === 'stick') el = svgEl('circle', { class: 'ctl', cx: c.x, cy: c.y, r: 24 }, svg);
      else if (c.shape === 'd') el = svgEl('rect', { class: 'ctl', x: c.x - 12, y: c.y - 12, width: 24, height: 24, rx: 4 }, svg);
      else if (c.shape === 'pill') el = svgEl('rect', { class: 'ctl', x: c.x - 14, y: c.y - 9, width: 28, height: 18, rx: 9 }, svg);
      else el = svgEl('circle', { class: 'ctl', cx: c.x, cy: c.y, r: 16 }, svg);
      this.padEls.set(c.idx, el);
      const t = svgEl('text', { class: 'glyph', x: c.x, y: c.y + 4, 'text-anchor': 'middle' }, svg);
      t.textContent = c.g;
    }
    const t1 = svgEl('text', { x: 180, y: 196, 'text-anchor': 'middle' }, svg); t1.textContent = 'STEER';
    const t2 = svgEl('text', { x: 372, y: 272, 'text-anchor': 'middle' }, svg); t2.textContent = 'BB ◀▶ · STRAT ▲▼';
  }
  private padList() {
    const box = $('padlist');
    box.innerHTML = '';
    const m = this.input.pad;
    const row = (label: string, cur: string, onCap: () => void) => {
      const d = document.createElement('div'); d.className = 'prow';
      d.innerHTML = `<span>${label}</span>`;
      const b = document.createElement('button'); b.textContent = cur; b.onclick = onCap;
      d.appendChild(b); box.appendChild(d);
    };
    const cap = (title: string, done: (b: PadBind) => void) => {
      $('cap-title').textContent = `Press for: ${title}`; this.show('capture');
      this.input.captureNext((b) => { done(b); this.input.savePad(); this.hide('capture'); this.padList(); });
    };
    row('Throttle', bindName(m.throttle), () => cap('Throttle', (b) => (m.throttle = b)));
    row('Brake', bindName(m.brake), () => cap('Brake', (b) => (m.brake = b)));
    row('Steering', `Axis ${m.steer.index}`, () => cap('Steering (move the stick)', (b) => { if (b.kind === 'axis') m.steer.index = b.index; }));
    for (const a of PAD_ACTIONS) {
      const idx = m.buttons[a];
      row(ACTION_LABELS[a], idx === undefined ? '—' : BTN_NAME[idx] ?? `Btn ${idx}`, () => cap(ACTION_LABELS[a], (b) => {
        if (b.kind !== 'button') return;
        for (const k of Object.keys(m.buttons) as Action[]) if (m.buttons[k] === b.index) delete m.buttons[k];
        m.buttons[a] = b.index;
      }));
    }
  }
  private kbList() {
    const names: Record<string, string> = { ShiftRight: 'R-Shift', ControlRight: 'R-Ctrl', BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '−', Backslash: '\\', Comma: ',', Period: '.', Semicolon: ';', Quote: "'", NumpadAdd: 'Num +', NumpadSubtract: 'Num −', Escape: 'Esc', Backspace: '⌫' };
    const by = new Map<Action, string[]>();
    for (const [code, a] of Object.entries(KEYMAP)) { if (!by.has(a)) by.set(a, []); by.get(a)!.push(names[code] ?? code.replace(/^(Key|Digit)/, '')); }
    let h = `<div><span>Throttle / Brake</span><span><kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd></span></div><div><span>Steer</span><span><kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd></span></div><div><span>Clutch (hold)</span><span><kbd>C</kbd></span></div>`;
    for (const [a, ks] of by) h += `<div><span>${ACTION_LABELS[a]}</span><span>${ks.map((k) => `<kbd>${k}</kbd>`).join(' ')}</span></div>`;
    h += `<div><span>+10 (multi-function)</span><span><kbd>Shift</kbd>+<kbd>=</kbd></span></div>`;
    $('kblist').innerHTML = h;
  }
  livePad() {
    if (!this.isOpen('controls')) return;
    const p = this.input.getPad();
    for (const [idx, el] of this.padEls) el.classList.toggle('on', !!p?.buttons[idx]?.pressed);
  }

  // ================================================================ settings
  private buildSettings() {
    $('s-close').onclick = () => { this.hide('settings'); };
    const bind = (id: string, key: keyof Settings, kind: 'num' | 'bool' | 'str') => {
      const el = $<HTMLInputElement>(id);
      const ev = el.type === 'range' ? 'oninput' : 'onchange';
      (el as unknown as Record<string, unknown>)[ev] = () => {
        const v = kind === 'bool' ? el.checked : kind === 'num' ? +el.value : el.value;
        (this.s as unknown as Record<string, unknown>)[key] = v;
        this.save(); this.applyLayout(); this.onSettings?.(this.s);
      };
    };
    bind('s-guide', 'guide', 'str'); bind('s-vol', 'volume', 'num'); bind('s-voice', 'voice', 'bool'); bind('s-rumble', 'rumble', 'bool');
    bind('s-tsteer', 'touchSteer', 'str'); bind('s-sens', 'sens', 'num'); bind('s-rot', 'rot', 'num'); bind('s-dz', 'deadzone', 'num');
    bind('s-touch', 'touch', 'bool'); bind('s-tower', 'tower', 'bool'); bind('s-side', 'side', 'bool');
  }
  loadSettingsForm() {
    const s = this.s;
    const set = (id: string, v: unknown) => { const el = $<HTMLInputElement>(id); if (el.type === 'checkbox') el.checked = !!v; else el.value = String(v); };
    set('s-guide', s.guide); set('s-vol', s.volume); set('s-voice', s.voice); set('s-rumble', s.rumble); set('s-tsteer', s.touchSteer);
    set('s-sens', s.sens); set('s-rot', s.rot); set('s-dz', s.deadzone); set('s-touch', s.touch); set('s-tower', s.tower); set('s-side', s.side);
  }
  applyLayout() {
    $('app').classList.toggle('no-tower', !this.s.tower);
    $('app').classList.toggle('no-side', !this.s.side);
    $('guidewrap').classList.toggle('hidden', this.s.guide === 'off');
    document.body.classList.toggle('touchmode', this.s.touch);
    $('touch').classList.toggle('hidden', !this.s.touch);
    dispatchEvent(new Event('resize'));
  }

  // ================================================================ touch pedals + tilt
  private buildTouch() {
    const ts = this.touchState;
    const pedal = (id: string, key: 'thr' | 'brk') => {
      const el = $(id);
      let pid: number | null = null;
      const val = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const v = Math.min(1, 0.2 + Math.max(0, Math.min(1, (r.bottom - e.clientY) / r.height)));
        ts[key] = v; el.style.setProperty('--v', String(v)); el.querySelector('b')!.textContent = `${Math.round(v * 100)}%`;
      };
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); pid = e.pointerId; try { el.setPointerCapture(e.pointerId); } catch { /* */ } this.input.touch.active = true; el.classList.add('on'); val(e); });
      el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) val(e); });
      const off = (e: PointerEvent) => { if (e.pointerId !== pid) return; pid = null; ts[key] = 0; el.classList.remove('on'); el.style.setProperty('--v', '0'); el.querySelector('b')!.textContent = ''; };
      el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off);
    };
    pedal('t-thr', 'thr'); pedal('t-brake', 'brk');
    $('t-pause').onclick = () => this.input.fire('pause');
    addEventListener('deviceorientation', (e) => {
      if (this.s.touchSteer !== 'tilt' || e.beta == null) return;
      const ang = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
      const v = ang === 90 ? e.beta : ang === 270 || ang === -90 ? -e.beta : (e.gamma ?? 0);
      this.tilt = Math.max(-1, Math.min(1, v / 40));
    });
  }
  async requestTilt() {
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (DOE?.requestPermission) { try { await DOE.requestPermission(); } catch { /* ignore */ } }
  }

  // ================================================================ messages
  private bannerT = 0;
  banner(t: string, sub = '', secs = 2.5, color?: string) {
    $('bn-t').textContent = t; $('bn-s').textContent = sub;
    const b = $('banner'); b.style.borderLeftColor = color ?? ''; b.classList.remove('hidden');
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    this.bannerT = secs;
  }
  private radioT = 0;
  radio(text: string, secs = 4.5) { $('radio-text').textContent = text; this.show('radio'); this.radioT = secs; }
  private hintT = 0;
  hint(html: string, secs = 6) { $('hint').innerHTML = html; this.show('hint'); this.hintT = secs; }
  tick(dt: number) {
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) this.hide('banner');
    if (this.radioT > 0 && (this.radioT -= dt) <= 0) this.hide('radio');
    if (this.hintT > 0 && (this.hintT -= dt) <= 0) this.hide('hint');
  }
  team(): Team { return teamById(this.s.team); }
}
