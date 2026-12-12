// Steering-wheel display: RACE / LAP / TYRES / ENERGY / SETUP pages, change popups,
// warnings, start lights and the engine-off / boot screens.
import type { Tyre, Compound } from './sim';
import { COMPOUNDS } from './sim';

export const PAGES = ['RACE', 'LAP', 'TYRES', 'ENERGY', 'SETUP'];

export interface DashState {
  page: number; accent: string; t: number; bright: number;
  ignition: boolean; engine: string; bootT: number;
  gear: number; kmh: number; rpm: number; throttle: number; brake: number;
  pos: number; cars: number; lap: number; laps: number; mode: 'race' | 'trial';
  lapTime: number; last: number | null; best: number | null; delta: number | null;
  sectors: (number | null)[]; sectorColors: string[];
  gapAhead: number | null; gapBehind: number | null; aheadTla: string; behindTla: string;
  soc: number; ersP: number; deployLap: number; harvestLap: number; fuel: number; fuelTarget: number;
  strat: string; rech: string; bb: number; bmig: number; eb: number; entry: number; mid: number; hispd: number;
  multiKey: string; multiVal: string; pitCmp: Compound;
  tyres: Tyre[]; compound: Compound; brakeT: number[];
  xmode: boolean; xAvail: boolean; ot: boolean; otAvail: boolean; pl: boolean; box: boolean; inPit: boolean;
  popup: { title: string; value: string; color?: string; t: number } | null;
  warn: { text: string; color: string; t: number } | null;
  lights: number; damage: number; limits: number; penalty: number;
}

export function fmt(t: number | null | undefined, dp = 3) {
  if (t === null || t === undefined || !isFinite(t)) return '-:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(dp).padStart(dp + 3, '0')}`;
}
const sgn = (v: number, dp = 2) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(dp);
export const tyreColor = (t: number) => (t < 70 ? '#3aa0ff' : t < 85 ? '#29d3ff' : t < 108 ? '#22d36b' : t < 120 ? '#ffb31a' : '#ff3b3b');

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export function drawDash(cv: HTMLCanvasElement, d: DashState) {
  const g = cv.getContext('2d')!;
  const W = cv.width, H = cv.height, S = W / 296; // design units: 296 x 190
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.setTransform(S, 0, 0, S, 0, 0);
  g.globalAlpha = 1;
  const F = (sz: number, f = 'F1Bold') => `${sz}px ${f}, Arial, sans-serif`;
  const txt = (s: string, x: number, y: number, sz: number, col = '#fff', al: CanvasTextAlign = 'left', f = 'F1Bold') => {
    g.font = F(sz, f); g.fillStyle = col; g.textAlign = al; g.fillText(s, x, y);
  };
  const box = (x: number, y: number, w: number, h: number, col: string, fill = 'rgba(255,255,255,.04)') => {
    rr(g, x, y, w, h, 3); g.fillStyle = fill; g.fill(); g.strokeStyle = col; g.lineWidth = 1.2; g.stroke();
  };

  // ---------- off / boot ----------
  if (!d.ignition) {
    g.fillStyle = '#020203'; g.fillRect(0, 0, 296, 190);
    txt('IGNITION OFF', 148, 98, 10, '#30343c', 'center');
    finish(); return;
  }
  if (d.bootT < 1.6) {
    const p = Math.min(1, d.bootT / 1.4);
    txt('F1 WHEEL', 148, 82, 22, d.accent, 'center', 'F1Wide');
    txt('ECU  ·  ERS  ·  GEARBOX  ·  DRS-X', 148, 102, 6.5, '#8a93a1', 'center');
    rr(g, 68, 118, 160, 5, 2.5); g.fillStyle = '#16181d'; g.fill();
    rr(g, 68, 118, 160 * p, 5, 2.5); g.fillStyle = d.accent; g.fill();
    txt(p < 1 ? 'SYSTEM CHECK…' : 'READY', 148, 138, 7, '#cfd4db', 'center');
    finish(); return;
  }

  const p = d.page;
  // ---------- top bar ----------
  g.fillStyle = '#0c0e12'; g.fillRect(0, 0, 296, 16);
  txt(PAGES[p], 6, 11.5, 7, d.accent);
  if (d.mode === 'race') txt(`P${d.pos}/${d.cars}`, 74, 11.5, 7.5);
  txt(d.mode === 'race' ? `LAP ${Math.max(1, Math.min(d.lap, d.laps))}/${d.laps}` : `LAP ${Math.max(1, d.lap)}`, 148, 11.5, 7.5, '#fff', 'center');
  const cp = COMPOUNDS[d.compound];
  g.beginPath(); g.arc(214, 8, 4.6, 0, Math.PI * 2); g.strokeStyle = cp.color; g.lineWidth = 2; g.stroke();
  txt(d.compound, 214, 10.8, 5.5, cp.color, 'center');
  txt(d.strat, 290, 11.5, 7, '#ffd400', 'right');

  if (d.engine === 'off') {
    txt('ENGINE OFF', 148, 82, 18, '#ff3b3b', 'center', 'F1Wide');
    txt(d.gear === 0 ? 'N  ·  PRESS START' : 'SELECT NEUTRAL  ·  THEN START', 148, 104, 8.5, '#cfd4db', 'center');
    txt(`FUEL ${d.fuel.toFixed(1)} kg   ·   SOC ${Math.round(d.soc * 100)}%`, 148, 124, 7, '#8a93a1', 'center');
  } else if (d.engine === 'crank') {
    txt('CRANKING', 148, 88, 18, '#ffb31a', 'center', 'F1Wide');
    rr(g, 88, 100, 120, 4, 2); g.fillStyle = '#222'; g.fill();
    rr(g, 88, 100, 120 * ((d.t * 1.2) % 1), 4, 2); g.fillStyle = '#ffb31a'; g.fill();
  } else if (p === 0) pageRace();
  else if (p === 1) pageLap();
  else if (p === 2) pageTyres();
  else if (p === 3) pageEnergy();
  else pageSetup();

  // ---------- popups ----------
  if (d.popup && d.popup.t > 0) {
    const a = Math.min(1, d.popup.t * 4);
    g.globalAlpha = a;
    rr(g, 58, 50, 180, 84, 6); g.fillStyle = 'rgba(6,7,9,.94)'; g.fill(); g.strokeStyle = d.popup.color ?? d.accent; g.lineWidth = 2; g.stroke();
    txt(d.popup.title, 148, 72, 9, d.popup.color ?? d.accent, 'center');
    txt(d.popup.value, 148, 112, d.popup.value.length > 8 ? 18 : 28, '#fff', 'center', 'F1Wide');
    g.globalAlpha = 1;
  }
  if (d.warn && d.warn.t > 0) {
    const on = Math.floor(d.t * 6) % 2 === 0 || d.warn.t < 0.6;
    rr(g, 4, 160, 288, 24, 4); g.fillStyle = on ? d.warn.color : '#111'; g.fill();
    txt(d.warn.text, 148, 176, 10, on ? '#000' : d.warn.color, 'center');
  }
  // start lights
  if (d.lights > 0) {
    rr(g, 70, 18, 156, 26, 5); g.fillStyle = '#050505'; g.fill();
    for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(86 + i * 31, 31, 9, 0, Math.PI * 2); g.fillStyle = i < d.lights ? '#ff1a1a' : '#2a0505'; g.fill(); }
  }
  finish();

  function finish() {
    if (d.bright < 1) { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = `rgba(0,0,0,${(1 - d.bright).toFixed(2)})`; g.fillRect(0, 0, W, H); }
  }

  // ======================================================== pages
  function rpmBar(y: number) {
    const f = Math.min(1, d.rpm / 12500);
    rr(g, 6, y, 284, 7, 2); g.fillStyle = '#121419'; g.fill();
    const grd = g.createLinearGradient(6, 0, 290, 0);
    grd.addColorStop(0, '#22d36b'); grd.addColorStop(0.72, '#22d36b'); grd.addColorStop(0.8, '#ff2a2a'); grd.addColorStop(0.92, '#7a3cff'); grd.addColorStop(1, '#3aa0ff');
    rr(g, 6, y, 284 * f, 7, 2); g.fillStyle = grd; g.fill();
  }
  function gearBox(cx: number, cy: number, size: number) {
    const gtxt = d.gear === 0 ? 'N' : String(d.gear);
    const lim = d.rpm > 12150 && Math.floor(d.t * 14) % 2 === 0;
    txt(gtxt, cx, cy, size, d.gear === 0 ? '#ffd400' : lim ? '#3aa0ff' : '#fff', 'center', 'F1Wide');
  }
  function pageRace() {
    rpmBar(19);
    // left column
    box(5, 30, 82, 34, '#3aa0ff'); txt('DELTA', 10, 39, 5.5, '#8a93a1');
    txt(d.delta === null ? '+-.--' : sgn(d.delta), 46, 58, 15, d.delta === null ? '#666' : d.delta <= 0 ? '#22d36b' : '#ff3b3b', 'center', 'F1Wide');
    box(5, 68, 82, 34, '#ffd400'); txt('BBAL', 10, 77, 5.5, '#8a93a1'); txt(d.bb.toFixed(1), 46, 96, 15, '#fff', 'center', 'F1Wide');
    box(5, 106, 82, 34, '#22d36b'); txt(d.mode === 'race' ? `GAP ${d.aheadTla}` : 'LAST', 10, 115, 5.5, '#8a93a1');
    txt(d.mode === 'race' ? (d.gapAhead === null ? 'P1' : `−${d.gapAhead.toFixed(1)}`) : fmt(d.last), 46, 134, d.mode === 'race' ? 13 : 10, '#fff', 'center', 'F1Wide');
    box(5, 144, 82, 34, '#ff7a1a'); txt(d.mode === 'race' ? `BEHIND ${d.behindTla}` : 'BEST', 10, 153, 5.5, '#8a93a1');
    txt(d.mode === 'race' ? (d.gapBehind === null ? '—' : `+${d.gapBehind.toFixed(1)}`) : fmt(d.best), 46, 172, d.mode === 'race' ? 13 : 10, '#fff', 'center', 'F1Wide');
    // centre
    gearBox(148, 104, 70);
    txt(String(Math.round(d.kmh)), 148, 132, 18, '#fff', 'center', 'F1Wide');
    txt('KM/H', 148, 141, 5.5, '#8a93a1', 'center');
    txt(fmt(d.lapTime, 1), 148, 157, 10, '#fff', 'center');
    // status chips
    const chips: [string, boolean, string][] = [['X', d.xmode, '#19c95a'], ['OT', d.ot, '#1f7cff'], ['PL', d.pl, '#f2d21b'], ['BOX', d.box, '#fff']];
    chips.forEach(([lab, on, col], i) => {
      const x = 101 + i * 24;
      const avail = (lab === 'X' && d.xAvail && !on) || (lab === 'OT' && d.otAvail && !on);
      rr(g, x, 162, 22, 12, 2); g.fillStyle = on ? col : avail && Math.floor(d.t * 4) % 2 ? col + '55' : '#15171c'; g.fill();
      txt(lab, x + 11, 171, 6, on ? '#000' : avail ? col : '#555', 'center');
    });
    // right column
    box(209, 30, 82, 34, '#a24bff'); txt('ERS', 214, 39, 5.5, '#8a93a1');
    txt(`${Math.round(d.soc * 100)}%`, 286, 39, 5.5, '#fff', 'right');
    rr(g, 214, 44, 72, 7, 2); g.fillStyle = '#16181d'; g.fill();
    rr(g, 214, 44, 72 * d.soc, 7, 2); g.fillStyle = d.ersP > 0 ? '#ffd400' : d.ersP < 0 ? '#22d36b' : '#a24bff'; g.fill();
    txt(d.ersP > 1000 ? `DEPLOY ${Math.round(d.ersP / 1000)}kW` : d.ersP < -1000 ? `HARVEST ${Math.round(-d.ersP / 1000)}kW` : 'NEUTRAL', 250, 60, 5.5, '#cfd4db', 'center');
    box(209, 68, 82, 34, '#17d3b5'); txt('RECH', 214, 77, 5.5, '#8a93a1'); txt(d.rech, 250, 96, 12, '#fff', 'center', 'F1Wide');
    box(209, 106, 82, 34, '#e10600'); txt('LAST', 214, 115, 5.5, '#8a93a1'); txt(fmt(d.last), 250, 133, 10, '#fff', 'center');
    box(209, 144, 82, 34, '#b26bff'); txt('BEST', 214, 153, 5.5, '#8a93a1'); txt(fmt(d.best), 250, 171, 10, '#b26bff', 'center');
    if (d.penalty > 0) txt(`+${d.penalty}s`, 101, 30, 7, '#ff3b3b');
    if (d.damage > 0.15) txt('DAMAGE', 195, 30, 6.5, '#ff7a1a', 'right');
  }
  function pageLap() {
    rpmBar(19);
    gearBox(40, 80, 44);
    txt(String(Math.round(d.kmh)), 40, 100, 12, '#fff', 'center', 'F1Wide');
    txt('CURRENT', 160, 40, 6, '#8a93a1', 'center'); txt(fmt(d.lapTime), 160, 60, 18, '#fff', 'center', 'F1Wide');
    txt('LAST', 110, 82, 6, '#8a93a1', 'center'); txt(fmt(d.last), 110, 96, 11, '#fff', 'center');
    txt('BEST', 210, 82, 6, '#8a93a1', 'center'); txt(fmt(d.best), 210, 96, 11, '#b26bff', 'center');
    for (let i = 0; i < 3; i++) {
      const x = 82 + i * 70, col = d.sectorColors[i] === 'purple' ? '#b26bff' : d.sectorColors[i] === 'green' ? '#22d36b' : d.sectorColors[i] === 'yellow' ? '#ffd400' : '#333';
      rr(g, x, 108, 64, 30, 3); g.fillStyle = '#101216'; g.fill(); g.fillStyle = col; g.fillRect(x, 108, 64, 3);
      txt(`S${i + 1}`, x + 5, 120, 6, '#8a93a1'); txt(d.sectors[i] === null ? '--.---' : d.sectors[i]!.toFixed(3), x + 60, 133, 10, '#fff', 'right');
    }
    txt('DELTA', 20, 130, 6, '#8a93a1'); txt(d.delta === null ? '--' : sgn(d.delta), 20, 146, 12, d.delta !== null && d.delta <= 0 ? '#22d36b' : '#ff3b3b');
    txt(`TRACK LIMITS ${d.limits}/3`, 148, 156, 7, d.limits >= 3 ? '#ff3b3b' : '#cfd4db', 'center');
  }
  function pageTyres() {
    const pos = [[30, 26], [176, 26], [30, 104], [176, 104]];
    const lab = ['FL', 'FR', 'RL', 'RR'];
    d.tyres.forEach((ty, i) => {
      const [x, y] = pos[i];
      rr(g, x, y, 90, 70, 5); g.fillStyle = '#0d0f13'; g.fill();
      rr(g, x + 4, y + 6, 22, 58, 5); g.fillStyle = tyreColor(ty.surf); g.fill();
      txt(lab[i], x + 15, y + 40, 6, '#000', 'center');
      txt(`${Math.round(ty.surf)}°`, x + 86, y + 22, 14, tyreColor(ty.surf), 'right', 'F1Wide');
      txt(`CORE ${Math.round(ty.core)}°`, x + 86, y + 34, 6, '#cfd4db', 'right');
      txt(`${ty.press.toFixed(1)} PSI`, x + 86, y + 46, 6, '#cfd4db', 'right');
      txt(`WEAR ${Math.round(ty.wear * 100)}%`, x + 86, y + 60, 7, ty.wear > 0.6 ? '#ff7a1a' : '#fff', 'right');
    });
    txt('BRAKES', 148, 60, 6, '#8a93a1', 'center');
    txt(`${Math.round(d.brakeT[0])}°`, 148, 74, 9, d.brakeT[0] > 1000 ? '#ff3b3b' : '#fff', 'center');
    txt(`${Math.round(d.brakeT[1])}°`, 148, 128, 9, d.brakeT[1] > 1000 ? '#ff3b3b' : '#fff', 'center');
    const c = COMPOUNDS[d.compound];
    txt(c.name, 148, 100, 7, c.color, 'center');
    txt(`PIT: ${COMPOUNDS[d.pitCmp].name}`, 148, 186, 6, '#8a93a1', 'center');
  }
  function pageEnergy() {
    txt('STATE OF CHARGE', 12, 32, 6, '#8a93a1');
    rr(g, 12, 38, 272, 16, 3); g.fillStyle = '#121419'; g.fill();
    rr(g, 12, 38, 272 * d.soc, 16, 3); g.fillStyle = '#a24bff'; g.fill();
    txt(`${(d.soc * 4).toFixed(2)} MJ`, 148, 50, 9, '#fff', 'center');
    txt('DEPLOYED THIS LAP', 12, 72, 6, '#8a93a1'); txt(`${(d.deployLap / 1e6).toFixed(2)} MJ`, 12, 88, 13, '#ffd400');
    txt('HARVESTED THIS LAP', 160, 72, 6, '#8a93a1'); txt(`${(d.harvestLap / 1e6).toFixed(2)} MJ`, 160, 88, 13, '#22d36b');
    txt('MGU-K', 12, 108, 6, '#8a93a1');
    const k = d.ersP / 350e3;
    rr(g, 12, 113, 272, 10, 2); g.fillStyle = '#121419'; g.fill();
    g.fillStyle = k >= 0 ? '#ffd400' : '#22d36b';
    g.fillRect(148, 113, 136 * Math.max(-1, Math.min(1, k)), 10);
    txt('FUEL', 12, 142, 6, '#8a93a1'); txt(`${d.fuel.toFixed(1)} kg`, 12, 158, 13, '#fff');
    txt('TARGET', 110, 142, 6, '#8a93a1'); txt(`${d.fuelTarget >= 0 ? '+' : ''}${d.fuelTarget.toFixed(2)} laps`, 110, 158, 11, d.fuelTarget < 0 ? '#ff3b3b' : '#22d36b');
    txt('STRAT', 230, 142, 6, '#8a93a1'); txt(d.strat, 230, 158, 11, '#ffd400');
  }
  function pageSetup() {
    const rows: [string, string, string][] = [
      ['BBAL', d.bb.toFixed(1) + '%', 'BBAL'], ['BMIG', String(d.bmig), 'BMIG'], ['ENG BRAKE', String(d.eb), 'EB'],
      ['DIFF ENTRY', String(d.entry), 'ENTRY'], ['DIFF MID', String(d.mid), 'MID'], ['DIFF HI-SPD', String(d.hispd), 'HISPD'],
      ['PIT TYRE', COMPOUNDS[d.pitCmp].name, 'TYRE'], ['STRAT', d.strat, ''], ['RECHARGE', d.rech, ''],
    ];
    rows.forEach(([k, v, key], i) => {
      const y = 30 + i * 17;
      const sel = key === d.multiKey;
      if (sel) { rr(g, 6, y - 11, 284, 15, 2); g.fillStyle = 'rgba(138,43,226,.35)'; g.fill(); }
      txt(k, 14, y, 8, sel ? '#fff' : '#8a93a1'); txt(v, 282, y, 9, '#fff', 'right');
    });
    txt(`MULTI: ${d.multiKey} = ${d.multiVal}   ·   +1 / +10 / −1 TO ADJUST`, 148, 186, 5.5, '#a24bff', 'center');
  }
}
