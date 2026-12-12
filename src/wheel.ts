// The steering wheel: a detailed SVG model (carbon faceplate, rubber grips, shift/clutch
// paddles, 15 shift LEDs + 6 flag LEDs, 14 buttons, 3 centre rotaries, 2 small rotaries,
// 2 thumbwheels, START button) with a live canvas display. Every control is tappable /
// clickable, and the wheel itself can be grabbed and turned on touch screens.
import type { Action } from './input';

export const MULTI = ['BBAL', 'BMIG', 'EB', 'ENTRY', 'MID', 'HISPD', 'TYRE', 'DASH', 'BRT', 'VOL'] as const;
export type MultiKey = typeof MULTI[number];
export const STRAT_LABELS = ['1', '2', '3', '4', '5', '6'];
export const RECH_LABELS = ['LOW', 'MED', 'HIGH', 'MAX'];

const W = 1000, H = 640;

interface Btn { id: Action; x: number; y: number; r: number; color: string; label: string; text?: string; sub?: string; dark?: boolean }
const BUTTONS: Btn[] = [
  { id: 'xmode', x: 268, y: 108, r: 22, color: '#19c95a', label: 'X', sub: 'X-MODE' },
  { id: 'plus10', x: 322, y: 150, r: 17, color: '#7a7f8a', label: '+10' },
  { id: 'neutral', x: 296, y: 212, r: 22, color: '#13b3a6', label: 'N' },
  { id: 'drink', x: 300, y: 330, r: 19, color: '#ff7a1a', label: 'DR' },
  { id: 'ack', x: 292, y: 392, r: 19, color: '#e0243a', label: '✕' },
  { id: 'bbDown', x: 300, y: 462, r: 22, color: '#2a2e36', label: 'BB−', dark: true },
  { id: 'ot', x: 732, y: 108, r: 22, color: '#1f7cff', label: 'OT' },
  { id: 'plus1', x: 678, y: 150, r: 17, color: '#8d3cff', label: '+1' },
  { id: 'pl', x: 704, y: 212, r: 22, color: '#f2d21b', label: 'PL', dark: true },
  { id: 'radio', x: 700, y: 330, r: 19, color: '#18b84a', label: '◉', sub: 'RADIO' },
  { id: 'box', x: 708, y: 392, r: 19, color: '#eceff3', label: 'BOX', dark: true },
  { id: 'bbUp', x: 700, y: 462, r: 22, color: '#2a2e36', label: 'BB+', dark: true },
  { id: 'mark', x: 352, y: 512, r: 15, color: '#3a3f49', label: 'M' },
  { id: 'minus1', x: 648, y: 512, r: 15, color: '#3a3f49', label: '−1' },
];

interface Rot { id: 'strat' | 'multi' | 'rech'; x: number; y: number; r: number; color: string; labels: readonly string[]; title: string; arc: number }
const ROTS: Rot[] = [
  { id: 'strat', x: 393, y: 424, r: 44, color: '#ffd400', labels: STRAT_LABELS, title: 'STRAT', arc: 250 },
  { id: 'multi', x: 500, y: 440, r: 50, color: '#8a2be2', labels: MULTI, title: 'MULTI', arc: 300 },
  { id: 'rech', x: 607, y: 424, r: 44, color: '#17d3b5', labels: RECH_LABELS, title: 'RECH', arc: 200 },
];
const SMALL = [
  { id: 'eb', x: 258, y: 270, label: 'EB' },
  { id: 'bmig', x: 742, y: 270, label: 'BMIG' },
] as const;
const THUMBS = [
  { id: 'entry', x: 226, y: 196, label: 'ENTRY', color: '#e0243a' },
  { id: 'hispd', x: 774, y: 196, label: 'HI SPD', color: '#1f7cff' },
] as const;

const LED_N = 15;
export const SCREEN = { x: 352, y: 112, w: 296, h: 190 };

function rotPos(r: Rot, idx: number) {
  const n = r.labels.length;
  const a0 = -r.arc / 2;
  return a0 + (n === 1 ? 0 : (idx / (n - 1)) * r.arc);
}

export interface WheelHandlers {
  action: (a: Action) => void;
  rotary: (id: 'strat' | 'multi' | 'rech' | 'eb' | 'bmig' | 'entry' | 'hispd', dir: number) => void;
  startHeld: (held: boolean) => void;
  clutch: (held: boolean) => void;
  steer: (v: number | null) => void; // null = released
}

export class Wheel {
  root: HTMLDivElement;
  svg!: SVGSVGElement;
  screen: HTMLCanvasElement;
  private leds: SVGCircleElement[] = [];
  private flagL: SVGCircleElement[] = [];
  private flagR: SVGCircleElement[] = [];
  private knobs: Record<string, SVGGElement> = {};
  private thumbs: Record<string, SVGGElement> = {};
  private paddles: Record<string, SVGGElement> = {};
  private btnEls: Record<string, SVGGElement> = {};
  private angle = 0;
  maxDeg = 110;
  private dragging: { id: number; a0: number; s0: number } | null = null;

  constructor(host: HTMLElement, private h: WheelHandlers) {
    this.root = document.createElement('div');
    this.root.className = 'wheel';
    host.appendChild(this.root);
    this.root.innerHTML = this.build();
    this.svg = this.root.querySelector('svg')!;
    this.screen = document.createElement('canvas');
    this.screen.width = SCREEN.w * 2.4; this.screen.height = SCREEN.h * 2.4;
    this.screen.className = 'wscreen';
    Object.assign(this.screen.style, {
      left: `${(SCREEN.x / W) * 100}%`, top: `${(SCREEN.y / H) * 100}%`, width: `${(SCREEN.w / W) * 100}%`, height: `${(SCREEN.h / H) * 100}%`,
    });
    this.root.appendChild(this.screen);
    this.svg.querySelectorAll<SVGCircleElement>('.led').forEach((e) => this.leds.push(e));
    this.svg.querySelectorAll<SVGCircleElement>('.fl').forEach((e) => this.flagL.push(e));
    this.svg.querySelectorAll<SVGCircleElement>('.fr').forEach((e) => this.flagR.push(e));
    this.svg.querySelectorAll<SVGGElement>('[data-knob]').forEach((e) => (this.knobs[e.dataset.knob!] = e));
    this.svg.querySelectorAll<SVGGElement>('[data-thumbroll]').forEach((e) => (this.thumbs[e.dataset.thumbroll!] = e));
    this.svg.querySelectorAll<SVGGElement>('[data-paddle]').forEach((e) => (this.paddles[e.dataset.paddle!] = e));
    this.svg.querySelectorAll<SVGGElement>('[data-btn]').forEach((e) => (this.btnEls[e.dataset.btn!] = e));
    this.bind();
  }

  // ------------------------------------------------------------------ SVG
  private build(): string {
    const P: string[] = [];
    P.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`);
    P.push(`<defs>
      <pattern id="cf" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="10" height="10" fill="#15171b"/>
        <rect width="5" height="5" fill="#22252b"/><rect x="5" y="5" width="5" height="5" fill="#1d2025"/>
        <rect x="0" y="0" width="5" height="1" fill="#2c3037" opacity=".7"/><rect x="5" y="5" width="1" height="5" fill="#2a2d33" opacity=".6"/>
      </pattern>
      <pattern id="cf2" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="7" height="7" fill="#101114"/><rect width="3.5" height="3.5" fill="#1b1d22"/><rect x="3.5" y="3.5" width="3.5" height="3.5" fill="#17191d"/>
      </pattern>
      <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".35" stop-color="#fff" stop-opacity=".03"/>
        <stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/>
      </linearGradient>
      <linearGradient id="rubber" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#0d0d0f"/><stop offset=".35" stop-color="#2a2b30"/><stop offset=".6" stop-color="#1b1c20"/><stop offset="1" stop-color="#08080a"/>
      </linearGradient>
      <linearGradient id="rubberR" x1="1" y1="0" x2="0" y2="0">
        <stop offset="0" stop-color="#0d0d0f"/><stop offset=".35" stop-color="#2a2b30"/><stop offset=".6" stop-color="#1b1c20"/><stop offset="1" stop-color="#08080a"/>
      </linearGradient>
      <radialGradient id="btnGloss" cx=".38" cy=".3" r=".75">
        <stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#000" stop-opacity=".45"/>
      </radialGradient>
      <radialGradient id="bezel" cx=".5" cy=".4" r=".6"><stop offset="0" stop-color="#3a3e46"/><stop offset="1" stop-color="#0b0c0e"/></radialGradient>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe7a1"/><stop offset=".45" stop-color="#c99a2e"/><stop offset="1" stop-color="#6b4c10"/></linearGradient>
      <linearGradient id="alu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d8dde3"/><stop offset=".5" stop-color="#7d838c"/><stop offset="1" stop-color="#3b3f45"/></linearGradient>
      <radialGradient id="knobTop" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#4a4f58"/><stop offset=".6" stop-color="#1a1c20"/><stop offset="1" stop-color="#050506"/></radialGradient>
      <filter id="glow" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      <filter id="shadow" x="-.2" y="-.2" width="1.4" height="1.5"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".7"/></filter>
      <filter id="inner" x="-.1" y="-.1" width="1.2" height="1.2"><feDropShadow dx="0" dy="2" stdDeviation="1.5" flood-color="#000" flood-opacity=".8"/></filter>
    </defs>`);
    P.push(`<g filter="url(#shadow)">`);
    // ---------- paddles (behind) ----------
    const paddle = (id: string, side: number, y: number, h: number, label: string, cls: string) => {
      const x0 = side < 0 ? 96 : 904;
      const xi = side < 0 ? 236 : 764;
      const path = `M ${xi} ${y} L ${x0} ${y + 10} Q ${x0 - side * 18} ${y + h / 2} ${x0} ${y + h - 6} L ${xi} ${y + h} Z`;
      return `<g data-paddle="${id}" class="paddle ${cls}" data-hit="${id}">
        <path d="${path}" fill="url(#cf2)" stroke="#000" stroke-width="2"/>
        <path d="${path}" fill="url(#sheen)" opacity=".7"/>
        <text x="${(x0 + xi) / 2 - side * 6}" y="${y + h / 2 + 6}" class="plab" text-anchor="middle">${label}</text></g>`;
    };
    P.push(paddle('down', -1, 205, 92, '−', 'shift'));
    P.push(paddle('up', 1, 205, 92, '+', 'shift'));
    P.push(paddle('clutchL', -1, 360, 70, 'C', 'clutch'));
    P.push(paddle('clutchR', 1, 360, 70, 'C', 'clutch'));
    // ---------- grips ----------
    const grip = (side: number) => {
      const s = side < 0 ? 1 : -1, cx = side < 0 ? 0 : W;
      const X = (v: number) => (side < 0 ? v : cx - v);
      const d = `M ${X(214)} 150 C ${X(150)} 132 ${X(88)} 150 ${X(72)} 232 L ${X(56)} 520 C ${X(50)} 596 ${X(86)} 626 ${X(124)} 624 C ${X(164)} 622 ${X(184)} 596 ${X(182)} 548 L ${X(186)} 520 L ${X(236)} 520 L ${X(236)} 470 L ${X(166)} 470 L ${X(158)} 250 C ${X(160)} 222 ${X(180)} 212 ${X(214)} 212 Z`;
      void s;
      let ridges = '';
      for (let i = 0; i < 9; i++) {
        const yy = 300 + i * 26;
        ridges += `<path d="M ${X(66)} ${yy} Q ${X(110)} ${yy - 8} ${X(160)} ${yy}" stroke="#000" stroke-opacity=".45" stroke-width="2.2" fill="none"/>`;
      }
      return `<g class="grip" data-grip="${side}"><path d="${d}" fill="url(#${side < 0 ? 'rubber' : 'rubberR'})" stroke="#000" stroke-width="2"/>${ridges}
        <path d="${d}" fill="url(#sheen)" opacity=".35"/></g>`;
    };
    P.push(grip(-1), grip(1));
    // ---------- faceplate ----------
    const face = `M 214 150 L 214 112 C 214 80 236 66 268 66 L 340 70 C 368 72 384 52 412 50 L 588 50 C 616 52 632 72 660 70 L 732 66 C 764 66 786 80 786 112 L 786 150 L 800 210 L 800 470 L 778 500 L 716 540 C 676 562 630 574 500 574 C 370 574 324 562 284 540 L 222 500 L 200 470 L 200 210 Z`;
    P.push(`<path class="face" d="${face}" fill="url(#cf)" stroke="#050506" stroke-width="3"/>`);
    P.push(`<path d="${face}" fill="url(#sheen)" pointer-events="none"/>`);
    P.push(`<path d="M 232 150 L 232 118 C 232 92 248 84 272 84 L 342 88 C 372 90 390 70 414 68 L 586 68 C 610 70 628 90 658 88 L 728 84 C 752 84 768 92 768 118 L 768 150" fill="none" stroke="#fff" stroke-opacity=".06" stroke-width="2" pointer-events="none"/>`);
    // bolts
    for (const [bx, by] of [[236, 92], [764, 92], [232, 488], [768, 488], [420, 556], [580, 556], [330, 74], [670, 74]]) {
      P.push(`<g pointer-events="none"><circle cx="${bx}" cy="${by}" r="6" fill="url(#alu)" stroke="#000"/><path d="M ${bx - 3} ${by} h6 M ${bx} ${by - 3} v6" stroke="#222" stroke-width="1.4"/></g>`);
    }
    // ---------- screen bezel ----------
    P.push(`<rect x="${SCREEN.x - 12}" y="${SCREEN.y - 30}" width="${SCREEN.w + 24}" height="${SCREEN.h + 44}" rx="14" fill="url(#bezel)" stroke="#000" stroke-width="2"/>`);
    P.push(`<rect x="${SCREEN.x - 2}" y="${SCREEN.y - 2}" width="${SCREEN.w + 4}" height="${SCREEN.h + 4}" rx="6" fill="#000" data-hit="screen" class="hit"/>`);
    // ---------- LEDs ----------
    for (let i = 0; i < LED_N; i++) {
      const x = SCREEN.x + 14 + (i * (SCREEN.w - 28)) / (LED_N - 1);
      P.push(`<circle cx="${x}" cy="${SCREEN.y - 16}" r="6.2" fill="#0b0c0e" stroke="#000" stroke-width="1.5"/>`);
      P.push(`<circle class="led" cx="${x}" cy="${SCREEN.y - 16}" r="5" fill="#1b1d21" filter="url(#glow)"/>`);
    }
    for (let i = 0; i < 3; i++) {
      for (const [cls, x] of [['fl', SCREEN.x - 22], ['fr', SCREEN.x + SCREEN.w + 22]] as const) {
        const y = SCREEN.y + 22 + i * 26;
        P.push(`<circle cx="${x}" cy="${y}" r="7" fill="#0b0c0e" stroke="#000"/><circle class="${cls}" cx="${x}" cy="${y}" r="5.6" fill="#1b1d21" filter="url(#glow)"/>`);
      }
    }
    // ---------- thumbwheels ----------
    for (const t of THUMBS) {
      let ridges = '';
      for (let i = 0; i < 9; i++) ridges += `<rect x="-13" y="${-34 + i * 8}" width="26" height="3.2" rx="1.2" fill="#000" opacity=".55"/>`;
      P.push(`<g transform="translate(${t.x} ${t.y})" class="ctl" data-hit="thumb:${t.id}">
        <rect x="-19" y="-44" width="38" height="88" rx="9" fill="#0b0c0e" stroke="#000" stroke-width="2"/>
        <rect x="-14" y="-38" width="28" height="76" rx="6" fill="${t.color}" opacity=".95"/>
        <g data-thumbroll="${t.id}">${ridges}</g>
        <rect x="-14" y="-38" width="28" height="76" rx="6" fill="url(#sheen)"/>
        <text y="58" class="lab" text-anchor="middle">${t.label}</text>
        <text y="-50" class="lab small" text-anchor="middle">▲</text></g>`);
    }
    // ---------- small rotaries (gold) ----------
    for (const s of SMALL) {
      let teeth = '';
      for (let i = 0; i < 18; i++) teeth += `<rect x="-2" y="-19" width="4" height="6" fill="#6b4c10" transform="rotate(${i * 20})"/>`;
      P.push(`<g transform="translate(${s.x} ${s.y})" class="ctl" data-hit="small:${s.id}">
        <circle r="24" fill="#0b0c0e" stroke="#000" stroke-width="2"/>
        <g data-knob="${s.id}">${teeth}<circle r="16" fill="url(#gold)" stroke="#3b2a08"/><rect x="-2" y="-16" width="4" height="10" rx="1" fill="#2a1d05"/></g>
        <text y="40" class="lab" text-anchor="middle">${s.label}</text></g>`);
    }
    // ---------- buttons ----------
    for (const b of BUTTONS) {
      P.push(`<g transform="translate(${b.x} ${b.y})" class="ctl btn" data-btn="${b.id}" data-hit="btn:${b.id}">
        <circle r="${b.r + 5}" fill="#060607" stroke="#2a2d33" stroke-width="1.2"/>
        <g class="cap"><circle r="${b.r}" fill="${b.color}"/><circle r="${b.r}" fill="url(#btnGloss)"/>
        <text y="${b.label.length > 2 ? 4.5 : 6}" class="blab ${b.dark ? 'dark' : ''} ${b.label.length > 2 ? 'sm' : ''}" text-anchor="middle">${b.label}</text></g>
        ${b.sub ? `<text y="${b.r + 17}" class="lab" text-anchor="middle">${b.sub}</text>` : ''}</g>`);
    }
    // ---------- centre rotaries ----------
    for (const r of ROTS) {
      const n = r.labels.length;
      let ring = `<circle r="${r.r + 26}" fill="#08090b" stroke="#000" stroke-width="2"/>`;
      ring += `<circle r="${r.r + 25}" fill="none" stroke="${r.color}" stroke-width="2" opacity=".55"/>`;
      for (let i = 0; i < n; i++) {
        const a = (rotPos(r, i) - 90) * Math.PI / 180;
        const rr = r.r + 14;
        const tx = Math.cos(a) * rr, ty = Math.sin(a) * rr;
        const lab = r.labels[i];
        ring += `<text x="${tx.toFixed(1)}" y="${(ty + 3).toFixed(1)}" class="rlab ${lab.length > 3 ? 'xs' : lab.length > 1 ? 'sm' : ''}" fill="${r.color}" text-anchor="middle">${lab}</text>`;
        ring += `<line x1="${Math.cos(a) * (r.r + 1)}" y1="${Math.sin(a) * (r.r + 1)}" x2="${Math.cos(a) * (r.r + 5)}" y2="${Math.sin(a) * (r.r + 5)}" stroke="${r.color}" stroke-width="2"/>`;
      }
      let grip = '';
      for (let i = 0; i < 24; i++) grip += `<rect x="-2.2" y="${-r.r + 1}" width="4.4" height="7" rx="1" fill="#000" opacity=".6" transform="rotate(${i * 15})"/>`;
      P.push(`<g transform="translate(${r.x} ${r.y})" class="ctl" data-hit="rot:${r.id}">${ring}
        <g data-knob="${r.id}"><circle r="${r.r}" fill="${r.color}"/><circle r="${r.r}" fill="url(#btnGloss)" opacity=".75"/>${grip}
          <circle r="${r.r * 0.62}" fill="url(#knobTop)" stroke="#000"/><path d="M -5 ${-r.r * 0.6} L 5 ${-r.r * 0.6} L 2.5 ${-r.r + 4} L -2.5 ${-r.r + 4} Z" fill="#fff"/></g>
        <text y="${r.r + 46}" class="lab big" text-anchor="middle" fill="${r.color}">${r.title}</text></g>`);
    }
    // ---------- START ----------
    P.push(`<g transform="translate(500 538)" class="ctl btn" data-btn="start" data-hit="start">
      <rect x="-50" y="-22" width="100" height="40" rx="20" fill="#0a0b0d" stroke="#f2c200" stroke-width="3"/>
      <g class="cap"><rect x="-40" y="-14" width="80" height="24" rx="12" fill="#d3122a"/><rect x="-40" y="-14" width="80" height="24" rx="12" fill="url(#btnGloss)"/>
      <text y="4" class="blab sm" text-anchor="middle">START</text></g></g>`);
    P.push(`<text id="w-team" x="500" y="${SCREEN.y + SCREEN.h + 24}" class="lab teamname" text-anchor="middle">TEAM</text>`);
    P.push(`</g></svg>`);
    return P.join('\n');
  }

  // ------------------------------------------------------------------ input
  private bind() {
    const svg = this.svg;
    const toSvg = (e: PointerEvent) => {
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 };
      const p = pt.matrixTransform(m.inverse()); return { x: p.x, y: p.y };
    };
    const center = () => {
      const r = this.root.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height * (300 / H) };
    };
    svg.addEventListener('pointerdown', (e) => {
      const t = (e.target as Element).closest('[data-hit]') as SVGElement | null;
      const hit = t?.dataset.hit;
      e.preventDefault();
      if (hit) {
        const p = toSvg(e);
        if (hit.startsWith('btn:')) { this.press(hit.slice(4)); this.h.action(hit.slice(4) as Action); return; }
        if (hit === 'start') { this.press('start'); this.h.action('start'); this.h.startHeld(true); this.capture(e, () => this.h.startHeld(false)); return; }
        if (hit === 'screen') { this.h.action('page'); return; }
        if (hit === 'up' || hit === 'down') { this.paddle(hit); this.h.action(hit === 'up' ? 'upshift' : 'downshift'); return; }
        if (hit === 'clutchL' || hit === 'clutchR') { this.paddle(hit, true); this.h.clutch(true); this.capture(e, () => { this.h.clutch(false); this.paddle(hit, false); }); return; }
        const [kind, id] = hit.split(':');
        const g = t!.getAttribute('transform')!.match(/translate\(([\d.]+) ([\d.]+)\)/)!;
        const cx = +g[1], cy = +g[2];
        // compensate for wheel rotation when deciding which half was tapped
        const a = -this.angle * Math.PI / 180;
        const lx = p.x - cx, ly = p.y - cy;
        const rx = lx * Math.cos(a) - ly * Math.sin(a), ry = lx * Math.sin(a) + ly * Math.cos(a);
        if (kind === 'thumb') this.h.rotary(id as 'entry', ry < 0 ? 1 : -1);
        else this.h.rotary(id as 'strat', rx < 0 ? -1 : 1);
        return;
      }
      // grab the wheel and turn it
      const c = center();
      this.dragging = { id: e.pointerId, a0: Math.atan2(e.clientY - c.y, e.clientX - c.x), s0: this.angle / this.maxDeg };
      try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.root.classList.add('grabbed');
    });
    svg.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerId !== this.dragging.id) return;
      const c = center();
      let d = Math.atan2(e.clientY - c.y, e.clientX - c.x) - this.dragging.a0;
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.h.steer(Math.max(-1, Math.min(1, this.dragging.s0 + (d * 180 / Math.PI) / this.maxDeg)));
    });
    const end = (e: PointerEvent) => {
      if (this.dragging && e.pointerId === this.dragging.id) { this.dragging = null; this.h.steer(null); this.root.classList.remove('grabbed'); }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  }

  private capture(e: PointerEvent, onUp: () => void) {
    const id = e.pointerId;
    const up = (ev: PointerEvent) => { if (ev.pointerId !== id) return; removeEventListener('pointerup', up); removeEventListener('pointercancel', up); onUp(); };
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  press(id: string) {
    const el = this.btnEls[id];
    if (!el) return;
    el.classList.add('down');
    setTimeout(() => el.classList.remove('down'), 140);
  }
  paddle(id: string, hold?: boolean) {
    const el = this.paddles[id];
    if (!el) return;
    if (hold === undefined) { el.classList.add('pulled'); setTimeout(() => el.classList.remove('pulled'), 130); }
    else el.classList.toggle('pulled', hold);
  }

  // ------------------------------------------------------------------ state
  setAngle(steer: number) {
    this.angle = steer * this.maxDeg;
    this.root.style.transform = `rotate(${this.angle.toFixed(2)}deg)`;
  }
  get isDragging() { return !!this.dragging; }

  setKnob(id: 'strat' | 'multi' | 'rech', idx: number) {
    const r = ROTS.find((x) => x.id === id)!;
    this.knobs[id].style.transform = `rotate(${rotPos(r, idx)}deg)`;
  }
  setSmall(id: 'eb' | 'bmig', v: number, max: number) { this.knobs[id].style.transform = `rotate(${-135 + (v / max) * 270}deg)`; }
  setThumb(id: 'entry' | 'hispd', v: number) { this.thumbs[id].style.transform = `translateY(${((v % 3) - 1) * 2.6}px)`; }

  private ledCache: string[] = [];
  setLeds(cols: string[]) {
    for (let i = 0; i < LED_N; i++) {
      const c = cols[i] || '#1b1d21';
      if (this.ledCache[i] !== c) { this.leds[i].setAttribute('fill', c); this.ledCache[i] = c; }
    }
  }
  private flagCache = ['', ''];
  setFlags(l: string, r: string) {
    if (this.flagCache[0] !== l) { this.flagL.forEach((e) => e.setAttribute('fill', l || '#1b1d21')); this.flagCache[0] = l; }
    if (this.flagCache[1] !== r) { this.flagR.forEach((e) => e.setAttribute('fill', r || '#1b1d21')); this.flagCache[1] = r; }
  }
  setTeam(name: string, color: string) {
    const t = this.svg.querySelector('#w-team')!;
    t.textContent = name.toUpperCase();
    t.setAttribute('fill', color);
  }
  setButtonLit(id: string, on: boolean) { this.btnEls[id]?.classList.toggle('lit', on); }
}
