// Car + race simulation. The car runs along the real circuit layout (track.ts) in a
// track-relative frame: s = distance along the lap, y = lateral offset (+ right),
// psi = heading relative to the track. Steering sets the car's path curvature; grip
// limits how much of it you get (understeer), so the line you drive, your braking and
// your gear choice decide your lap time. CPU cars run a speed profile scaled by skill,
// race wheel-to-wheel against you and each other using lateral positions.
import { TrackData, TrackDef, buildTrack, STEP, HALF_WIDTH, KERB_WIDTH } from './track';
import { TEAMS, Team } from './teams';

export const G = 9.81, RHO = 1.2, WHEEL_R = 0.36;
export const RATIOS = [17.1, 13.4, 10.9, 9.1, 7.75, 6.6, 5.6, 4.75];
export const IDLE = 4000, LIMIT = 12500, OPT_SHIFT = 11900;
export const PIT_SPEED = 80 / 3.6;
export const CLA_Z = 4.2, CDA_Z = 1.15, CLA_X = 3.0, CDA_X = 0.82;
export const MU_LAT = 1.6, MU_LONG = 1.65, MU_BRAKE = 1.85;
export const ICE_P = 400e3, MGUK_P = 350e3, SOC_MAX = 4e6;
const DRY_MASS = 768;

export type Compound = 'S' | 'M' | 'H';
export const COMPOUNDS: Record<Compound, { name: string; mu: number; opt: number; wear: number; color: string }> = {
  S: { name: 'SOFT', mu: 1.035, opt: 88, wear: 1.55, color: '#ff2d2d' },
  M: { name: 'MEDIUM', mu: 1.0, opt: 94, wear: 1.0, color: '#ffd12e' },
  H: { name: 'HARD', mu: 0.968, opt: 100, wear: 0.62, color: '#f2f2f2' },
};
export const STRAT = [
  { name: 'QUALI', p: 1.03, deploy: 1.0, fuel: 1.22 },
  { name: 'PUSH', p: 1.0, deploy: 0.9, fuel: 1.08 },
  { name: 'RACE', p: 0.985, deploy: 0.76, fuel: 1.0 },
  { name: 'MANAGE', p: 0.97, deploy: 0.62, fuel: 0.92 },
  { name: 'SAVE', p: 0.95, deploy: 0.46, fuel: 0.84 },
  { name: 'SC/VSC', p: 0.8, deploy: 0.2, fuel: 0.6 },
];
export const RECH = [
  { name: 'LOW', harvest: 0.55, clip: 0 },
  { name: 'MED', harvest: 0.8, clip: 0.3 },
  { name: 'HIGH', harvest: 1.0, clip: 0.6 },
  { name: 'MAX', harvest: 1.0, clip: 1.0 },
];
export const DIFFICULTY = [
  { name: 'ROOKIE', pace: 0.885, mistakes: 0.05 },
  { name: 'AMATEUR', pace: 0.92, mistakes: 0.03 },
  { name: 'PRO', pace: 0.95, mistakes: 0.015 },
  { name: 'EXPERT', pace: 0.972, mistakes: 0.008 },
  { name: 'LEGEND', pace: 0.99, mistakes: 0.003 },
];

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const sq = (x: number) => x * x;

// steering input (−1..1) ↔ path curvature (1/m). Full lock ≈ 22 m radius.
export const steerToK = (s: number) => Math.sign(s) * Math.pow(Math.abs(s), 1.35) / 22;
export const kToSteer = (k: number) => clamp(Math.sign(k) * Math.pow(Math.abs(k) * 22, 1 / 1.35), -1, 1);

// ---------------------------------------------------------------------------
// Circuit with racing line and ideal speed profile
// ---------------------------------------------------------------------------
export interface Circuit {
  t: TrackData;
  n: number; L: number;
  k: Float32Array; // track curvature
  yLine: Float32Array; // racing line lateral offset
  dyLine: Float32Array; // d(yLine)/ds
  kPath: Float32Array; // curvature of the racing line
  vPath: Float32Array; // ideal speed along the line (m/s)
  f: Float32Array; // path length per track length on the line
  xZone: Uint8Array; // active aero allowed
  corners: { i: number; end: number; name: string; dir: number; vmin: number }[];
  idealLap: number;
}

function smooth(a: Float32Array, w: number, passes = 2): Float32Array {
  const n = a.length;
  let src: Float32Array = a;
  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(n);
    let s = 0;
    for (let o = -w; o <= w; o++) s += src[(o + n) % n];
    for (let i = 0; i < n; i++) {
      out[i] = s / (2 * w + 1);
      s += src[(i + w + 1) % n] - src[(i - w + n) % n];
    }
    src = out;
  }
  return src;
}

export function aeroDF(v: number, x = false) { return 0.5 * RHO * (x ? CLA_X : CLA_Z) * v * v; }
export function aeroDrag(v: number, x = false) { return 0.5 * RHO * (x ? CDA_X : CDA_Z) * v * v; }

// best-case longitudinal acceleration at speed v (full deploy, optimum gear)
export function maxAccel(v: number, mass: number, x: boolean, pMul = 1) {
  const P = (ICE_P + MGUK_P * (v < 80.5 ? 1 : clamp((98.6 - v) / 18, 0, 1))) * pMul * 0.93;
  const Fdrive = Math.min(P / Math.max(v, 4), MU_LONG * 0.57 * (mass * G + aeroDF(v, x)));
  return (Fdrive - aeroDrag(v, x) - 0.012 * mass * G) / mass;
}
export function maxBrake(v: number, mass: number) {
  return (MU_BRAKE * (mass * G + aeroDF(v)) * 0.97 + aeroDrag(v)) / mass;
}

export function buildCircuit(def: TrackDef): Circuit {
  const t = buildTrack(def);
  const n = t.n, L = t.length, k = t.k;
  // racing line: outside on entry, inside at the apex, outside on exit
  const kS = smooth(k, 6, 1), kA = new Float32Array(n), kB = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0, b = 0;
    for (let o = 15; o <= 55; o++) { a += k[(i + o) % n]; b += k[(i - o + n) % n]; }
    kA[i] = a / 41; kB[i] = b / 41;
  }
  let yl: Float32Array = new Float32Array(n);
  for (let i = 0; i < n; i++) yl[i] = 6.2 * Math.tanh((kS[i] - 0.55 * (kA[i] + kB[i])) * 70);
  yl = smooth(yl, 10, 3);
  for (let i = 0; i < n; i++) yl[i] = clamp(yl[i], -6.3, 6.3);
  const dy = new Float32Array(n);
  for (let i = 0; i < n; i++) dy[i] = (yl[(i + 1) % n] - yl[(i - 1 + n) % n]) / (2 * STEP);
  // racing line geometry
  const qx = new Float32Array(n), qz = new Float32Array(n);
  for (let i = 0; i < n; i++) { qx[i] = t.px[i] - t.tz[i] * yl[i]; qz[i] = t.pz[i] + t.tx[i] * yl[i]; }
  let kp: Float32Array = new Float32Array(n);
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 3 + n) % n, b = (i + 3) % n, c = (i + 1) % n;
    const h1 = Math.atan2(qz[i] - qz[a], qx[i] - qx[a]), h2 = Math.atan2(qz[b] - qz[i], qx[b] - qx[i]);
    let d = h2 - h1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const ds = Math.hypot(qx[b] - qx[a], qz[b] - qz[a]) / 2;
    kp[i] = d / Math.max(0.5, ds);
    f[i] = Math.max(0.6, Math.hypot(qx[c] - qx[i], qz[c] - qz[i]) / STEP);
  }
  kp = smooth(kp, 4, 2);
  // ideal speed: grip-limited corner speed, then accel / brake passes
  const mass = DRY_MASS + 45;
  const c = (0.5 * RHO * CLA_Z) / mass;
  const vMax = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const kk = Math.abs(kp[i]), mu = MU_LAT * 0.95;
    vMax[i] = kk - mu * c <= 1e-6 ? 110 : Math.min(110, Math.sqrt((mu * G) / (kk - mu * c)));
  }
  const v = Float32Array.from(vMax);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < n * 2; j++) {
      const i = j % n, p = (i - 1 + n) % n;
      const latUse = Math.min(0.95, sq(v[p]) * Math.abs(kp[p]) / (MU_LAT * 0.95 * (G + aeroDF(v[p]) / mass)));
      const a = maxAccel(v[p], mass, false) * Math.sqrt(1 - latUse * latUse);
      v[i] = Math.min(v[i], Math.sqrt(sq(v[p]) + 2 * Math.max(0, a) * STEP * f[p]));
    }
    for (let j = n * 2; j > 0; j--) {
      const i = j % n, nx = (i + 1) % n;
      const latUse = Math.min(0.95, sq(v[nx]) * Math.abs(kp[nx]) / (MU_LAT * 0.95 * (G + aeroDF(v[nx]) / mass)));
      const b = maxBrake(v[nx], mass) * 0.92 * Math.sqrt(1 - latUse * latUse);
      v[i] = Math.min(v[i], Math.sqrt(sq(v[nx]) + 2 * b * STEP * f[i]));
    }
  }
  let lap = 0;
  for (let i = 0; i < n; i++) lap += (STEP * f[i]) / v[i];
  // active aero zones: long low-curvature stretches
  const xZone = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let ok = true;
    for (let o = 0; o < 70 && ok; o++) if (Math.abs(k[(i + o) % n]) > 1 / 650) ok = false;
    if (ok) for (let o = 0; o < 55; o++) xZone[(i + o) % n] = 1;
  }
  // corners: local speed minima
  const corners: Circuit['corners'] = [];
  let inC = false, cs = 0;
  for (let i = 0; i < n; i++) {
    const tight = Math.abs(k[i]) > 1 / 260;
    if (tight && !inC) { inC = true; cs = i; }
    if (!tight && inC) {
      inC = false;
      if (i - cs > 6) {
        let vm = 1e9, vi = cs;
        for (let j = cs; j < i; j++) if (v[j] < vm) { vm = v[j]; vi = j; }
        corners.push({ i: cs, end: i, name: `T${corners.length + 1}`, dir: Math.sign(k[vi]), vmin: vm });
      }
    }
  }
  return { t, n, L, k, yLine: yl, dyLine: dy, kPath: kp, vPath: v, f, xZone, corners, idealLap: lap };
}

// ---------------------------------------------------------------------------
// Player car
// ---------------------------------------------------------------------------
export interface Tyre { surf: number; core: number; wear: number; press: number; grip: number }
export type EngineState = 'off' | 'crank' | 'run' | 'stopping';
export interface DriveInput { throttle: number; brake: number; steer: number; clutch: boolean; speedSensitive: boolean }
export interface Assists { line: number; abs: boolean; tc: boolean; autoGear: boolean; autoAero: boolean }

export type CarEvent =
  | { type: 'shift'; up: boolean } | { type: 'refuse'; msg: string } | { type: 'impact'; s: number }
  | { type: 'antistall' } | { type: 'started' } | { type: 'stopped' } | { type: 'msg'; msg: string; sub?: string }
  | { type: 'trackLimit'; n: number } | { type: 'kerb' } | { type: 'xmode'; on: boolean } | { type: 'contact'; s: number };

export class Car {
  c: Circuit;
  s = 0; // distance into lap
  d = 0; // total race distance (can be negative on the grid)
  y = 0; psi = 0; v = 0;
  gear = 0; rpm = 0; engine: EngineState = 'off'; crankT = 0; flare = 0; stallT = 0;
  throttle = 0; brake = 0; steer = 0; clutch = false;
  kCar = 0; kNeed = 0; steerHint = 0;
  slide = 0; lockF = 0; lockR = 0; spin = 0; latG = 0; lonG = 0;
  soc = SOC_MAX * 0.95; ersP = 0; deployLap = 0; harvestLap = 0;
  fuel = 30; compound: Compound = 'M';
  tyres: Tyre[] = [0, 1, 2, 3].map(() => ({ surf: 70, core: 68, wear: 0, press: 19.5, grip: 1 }));
  brakeT = [300, 300]; // front / rear disc °C
  damage = 0; dirt = 0;
  bb = 57.5; bmig = 3; eb = 6; entry = 6; mid = 6; hispd = 6; strat = 2; rech = 1;
  xmode = false; otActive = false; otAvail = false; otEnergy = 0;
  pitLimiter = false; shiftCut = 0;
  surface: 'asphalt' | 'kerb' | 'grass' | 'gravel' = 'asphalt';
  offT = 0; limitStrikes = 0; wasOff = false;
  events: CarEvent[] = [];
  assists: Assists = { line: 0.5, abs: true, tc: true, autoGear: false, autoAero: false };
  frozen = false; // held on grid / in pit box
  speedCap = 999;

  constructor(c: Circuit) { this.c = c; }

  get idx() { return Math.floor(((this.s % this.c.L) + this.c.L) % this.c.L / STEP) % this.c.n; }
  get kmh() { return this.v * 3.6; }
  get mass() { return DRY_MASS + this.fuel; }
  get running() { return this.engine === 'run'; }

  emit(e: CarEvent) { this.events.push(e); }

  startEngine() {
    if (this.engine === 'run' || this.engine === 'crank') return;
    if (this.fuel <= 0) { this.emit({ type: 'refuse', msg: 'NO FUEL' }); return; }
    if (this.gear !== 0 && !this.clutch) { this.emit({ type: 'refuse', msg: 'SELECT NEUTRAL' }); return; }
    this.engine = 'crank'; this.crankT = 0;
  }
  stopEngine() { if (this.engine === 'run' || this.engine === 'crank') { this.engine = 'stopping'; this.emit({ type: 'stopped' }); } }

  wheelRpm(g = this.gear) { return g <= 0 ? 0 : (this.v / WHEEL_R) * RATIOS[g - 1] * 60 / (2 * Math.PI); }

  shiftUp() {
    if (this.gear >= 8) return;
    if (this.engine !== 'run' && this.gear > 0) { this.emit({ type: 'refuse', msg: 'ENGINE OFF' }); return; }
    this.gear++; this.shiftCut = 0.035; this.emit({ type: 'shift', up: true });
  }
  shiftDown() {
    if (this.gear <= 1) return;
    if (this.wheelRpm(this.gear - 1) > 12750) { this.emit({ type: 'refuse', msg: 'DOWNSHIFT PROTECTION' }); return; }
    this.gear--; this.shiftCut = 0.05; this.emit({ type: 'shift', up: false });
  }
  neutral() { this.gear = 0; this.emit({ type: 'msg', msg: 'NEUTRAL' }); }

  toggleX() {
    if (this.xmode) { this.xmode = false; this.emit({ type: 'xmode', on: false }); return; }
    if (!this.c.xZone[this.idx] || this.v < 120 / 3.6) { this.emit({ type: 'refuse', msg: 'X-MODE NOT AVAILABLE' }); return; }
    this.xmode = true; this.emit({ type: 'xmode', on: true });
  }
  activateOT() {
    if (this.otActive) { this.otActive = false; this.emit({ type: 'msg', msg: 'OVERTAKE OFF' }); return; }
    if (!this.otAvail) { this.emit({ type: 'refuse', msg: 'OVERTAKE NOT AVAILABLE' }); return; }
    this.otActive = true; this.otAvail = false; this.otEnergy = 0.5e6; this.emit({ type: 'msg', msg: 'OVERTAKE', sub: '+0.5 MJ' });
  }

  tyreGrip(i: number) {
    const ty = this.tyres[i], cp = COMPOUNDS[this.compound];
    const te = ty.surf * 0.6 + ty.core * 0.4;
    const tf = clamp(1 - sq((te - cp.opt) / 62), 0.8, 1);
    const wf = 1 - 0.1 * ty.wear - (ty.wear > 0.72 ? (ty.wear - 0.72) * 1.4 : 0);
    const pf = 1 - sq((ty.press - 22) / 16);
    return cp.mu * tf * Math.max(0.55, wf) * pf;
  }

  // ------------------------------------------------------------ step
  step(dt: number, inp: DriveInput) {
    const c = this.c, i = this.idx, k = c.k[i];
    this.throttle = inp.throttle; this.brake = inp.brake; this.steer = inp.steer; this.clutch = inp.clutch;
    for (let t = 0; t < 4; t++) this.tyres[t].grip = this.tyreGrip(t);
    const gF = (this.tyres[0].grip + this.tyres[1].grip) / 2, gR = (this.tyres[2].grip + this.tyres[3].grip) / 2;
    const dmg = 1 - this.damage * 0.22, dirt = 1 - this.dirt * 0.08;
    const v = this.v, m = this.mass;
    const strat = STRAT[this.strat], rech = RECH[this.rech];

    // ---------- active aero ----------
    if (this.xmode && (this.brake > 0.05 || !c.xZone[i])) { this.xmode = false; this.emit({ type: 'xmode', on: false }); }
    if (this.assists.autoAero && !this.xmode && c.xZone[i] && this.throttle > 0.95 && v > 40 && this.brake < 0.02) { this.xmode = true; this.emit({ type: 'xmode', on: true }); }
    const X = this.xmode;
    const DF = aeroDF(v, X) * dmg;
    const N = m * G + DF;

    // ---------- surface ----------
    const ay = Math.abs(this.y), side = this.y > 0 ? 'R' : 'L';
    let surfMu = 1, surfDrag = 0;
    const prevSurf = this.surface;
    if (ay <= HALF_WIDTH) this.surface = 'asphalt';
    else if (ay <= HALF_WIDTH + KERB_WIDTH && (side === 'R' ? c.t.kerbR[i] : c.t.kerbL[i])) { this.surface = 'kerb'; surfMu = 0.93; }
    else if (c.t.runoff[i]) { this.surface = 'gravel'; surfMu = 0.45; surfDrag = v < 12 ? 1.2 : 4 + v * 0.08; }
    else { this.surface = 'grass'; surfMu = 0.5; surfDrag = v < 12 ? 0.6 : 1.5 + v * 0.03; }
    if (this.surface === 'kerb' && prevSurf !== 'kerb') this.emit({ type: 'kerb' });
    if (this.surface === 'gravel' || this.surface === 'grass') this.dirt = Math.min(1, this.dirt + dt * 0.8);
    else this.dirt = Math.max(0, this.dirt - dt * 0.25);

    // track limits: all four wheels beyond the white line + kerb
    const off = ay > HALF_WIDTH + KERB_WIDTH + 0.9;
    if (off && !this.wasOff && v > 15) { this.limitStrikes++; this.emit({ type: 'trackLimit', n: this.limitStrikes }); }
    this.wasOff = off;

    // ---------- engine ----------
    const wr = this.wheelRpm();
    const clutchOpen = this.clutch || this.gear === 0;
    if (this.engine === 'off') this.rpm = Math.max(0, this.rpm - this.rpm * 4 * dt - 50 * dt);
    else if (this.engine === 'stopping') {
      this.rpm -= (this.rpm * 2.6 + 300) * dt;
      if (this.rpm <= 120) { this.rpm = 0; this.engine = 'off'; }
    } else if (this.engine === 'crank') {
      this.crankT += dt;
      this.rpm = 260 + 120 * Math.sin(this.crankT * 38) + this.crankT * 120;
      if (this.crankT > 1.15) { this.engine = 'run'; this.rpm = 2500; this.flare = 0.45; this.emit({ type: 'started' }); }
    } else {
      const free = IDLE + this.throttle * (LIMIT + 200 - IDLE);
      if (this.flare > 0) { this.flare -= dt; }
      const freeT = this.flare > 0 ? Math.max(free, 7200 * Math.min(1, this.flare * 4)) : free;
      if (clutchOpen) this.rpm += (freeT - this.rpm) * Math.min(1, dt * (freeT > this.rpm ? 7 : 4.5));
      else {
        // auto clutch slips at launch, anti-stall below idle
        const launch = IDLE + this.throttle * 6200;
        const target = wr < 6500 && this.throttle > 0.05 ? Math.max(wr, launch) : Math.max(wr, IDLE);
        this.rpm += (target - this.rpm) * Math.min(1, dt * 18);
        if (wr < 2200 && this.throttle < 0.08 && this.gear > 1 && v > 0.5) {
          this.stallT += dt;
          if (this.stallT > 0.6) { this.gear = 0; this.stallT = 0; this.emit({ type: 'antistall' }); }
        } else this.stallT = 0;
      }
      if (this.fuel <= 0) { this.stopEngine(); this.emit({ type: 'msg', msg: 'OUT OF FUEL' }); }
    }
    // auto gearbox assist
    if (this.assists.autoGear && this.engine === 'run' && this.gear > 0) {
      if (this.rpm > 11950 && this.gear < 8 && this.throttle > 0.3) this.shiftUp();
      else if (this.gear > 1 && this.wheelRpm(this.gear - 1) < 10300 && this.rpm < 7600) this.shiftDown();
    }
    if (this.assists.autoGear && this.engine === 'run' && this.gear === 0 && this.throttle > 0.2 && !this.frozen) this.shiftUp();

    // ---------- power ----------
    if (this.shiftCut > 0) this.shiftCut -= dt;
    const ice = (r: number) => r < 1500 ? 0 : r <= 10800 ? Math.pow(r / 10800, 1.25) : Math.max(0, 1 - sq((r - 10800) / 2400) * 0.35);
    let thr = this.throttle;
    if (this.pitLimiter) thr = Math.min(thr, clamp((PIT_SPEED - v) * 0.8, 0, 1));
    if (v > this.speedCap) thr = 0;
    const cut = this.rpm >= LIMIT || this.shiftCut > 0;
    const engineOn = this.engine === 'run';
    let Pice = engineOn && !cut ? ICE_P * ice(this.rpm) * strat.p * thr : 0;
    // MGU-K deploy (2026 taper: fades from 290 to 355 km/h; Overtake keeps it to 337)
    const taperStart = this.otActive ? 93.6 : 80.5;
    const taper = v < taperStart ? 1 : clamp((98.6 - v) / (98.6 - taperStart), 0, 1);
    let Pk = 0;
    if (engineOn && !clutchOpen && this.soc > 0 && thr > 0.15 && !this.pitLimiter) {
      Pk = MGUK_P * (this.otActive ? 1 : strat.deploy) * thr * taper;
    }
    // super-clip: harvest at full throttle near top speed
    let Pclip = 0;
    if (engineOn && thr > 0.95 && v > 72 && rech.clip > 0 && !this.otActive) Pclip = 250e3 * rech.clip * clamp((v - 72) / 16, 0, 1);
    // harvest: braking + lift
    let Ph = 0;
    if (this.brake > 0.05) Ph = Math.min(MGUK_P, MGUK_P * rech.harvest * this.brake * 1.4) * clamp(v / 15, 0, 1);
    else if (thr < 0.05 && v > 10) Ph = 120e3 * rech.harvest;
    this.ersP = Pk - Ph - Pclip;
    // game balance: the deploy budget is stretched so the battery lasts a sensible part of a lap
    const dE = (Pk * 0.5 - (Ph + Pclip) * 0.9) * dt;
    this.soc = clamp(this.soc - dE, 0, SOC_MAX);
    if (Pk > 0) { this.deployLap += Pk * dt; if (this.otActive) { this.otEnergy -= Pk * dt * 0.4; if (this.otEnergy <= 0) this.otActive = false; } }
    this.harvestLap += (Ph + Pclip) * dt;
    if (this.soc <= 0) Pk = 0;
    Pice = Math.max(0, Pice - Pclip * 0.6);
    // fuel
    if (engineOn) this.fuel = Math.max(0, this.fuel - (0.003 + 0.025 * (Pice / ICE_P)) * strat.fuel * dt);

    let Fdrive = 0;
    if (!clutchOpen && this.gear > 0 && engineOn) {
      const we = Math.max(this.rpm, 1500) * 2 * Math.PI / 60;
      Fdrive = (Pice / we) * RATIOS[this.gear - 1] / WHEEL_R * 0.93 + (Pk * 0.95) / Math.max(v, 6);
      // engine braking off throttle
      if (thr < 0.05 && v > 2) Fdrive -= (this.eb / 11) * (this.rpm / 12000) * 2600 + Ph / Math.max(v, 8) * 0.55;
    }
    // traction
    const latUseP = Math.min(0.98, Math.abs(this.latG * G) / Math.max(1, MU_LAT * gR * N / m));
    const Ftrac = MU_LONG * 0.57 * N * gR * surfMu * dirt * Math.sqrt(1 - latUseP * latUseP * 0.8);
    this.spin = 0;
    if (Fdrive > Ftrac) {
      this.spin = Math.min(1.5, Fdrive / Ftrac - 1);
      Fdrive = this.assists.tc ? Ftrac * 0.97 : Ftrac * (1 - 0.22 * Math.min(1, this.spin));
      if (this.assists.tc) this.spin *= 0.25;
    }

    // ---------- brakes ----------
    const bOpt = 53.5 + 5.5 * Math.min(1, v / 85) - (this.bmig - 3) * 0.3;
    const dev = this.bb - bOpt;
    const biasEff = clamp(1 - 0.011 * dev * dev, 0.6, 1);
    const latUseB = Math.min(0.98, Math.abs(this.latG * G) / Math.max(1, MU_LAT * gF * N / m));
    let Fb = this.brake * MU_BRAKE * N * (0.5 * (gF + gR)) * surfMu * biasEff * Math.sqrt(1 - latUseB * latUseB * 0.75);
    this.lockF = 0; this.lockR = 0;
    if (v > 3 && this.brake > 0.55) {
      const over = this.brake - 0.55 - Math.max(0, (v - 35) / 120); // high downforce resists locking
      if (over > 0 || surfMu < 1) {
        const lf = clamp((dev - 1.0) / 4 + over * 1.6 + (1 - surfMu) * this.brake, 0, 1);
        const lr = clamp((-dev - 1.0) / 4 + over * 0.8 + (this.bmig - 3) * 0.04 * this.brake, 0, 1);
        if (this.assists.abs) { Fb *= 1 - 0.06 * Math.max(lf, lr); }
        else { this.lockF = lf; this.lockR = lr; Fb *= 1 - 0.22 * Math.max(lf, lr); }
      }
    }
    if (v < 0.3) Fb = Math.min(Fb, 0);

    // ---------- lateral ----------
    // driver steering → requested curvature, with speed-sensitive limiting for digital inputs
    let st = this.steer;
    if (inp.speedSensitive) st *= 1 / (1 + sq(v / 36) * 0.85);
    const kP = steerToK(st);
    // line assist: a PD controller towards the racing line, blended with the driver
    const iA = (i + Math.round(clamp(v * 0.25, 2, 18) / STEP)) % c.n;
    const eY = c.yLine[iA] - this.y, ePsi = c.dyLine[i] - this.psi;
    const kNeed = c.kPath[iA] * 0.6 + k * 0.4 + 0.0016 * eY + 0.075 * ePsi;
    this.kNeed = kNeed; this.steerHint = kToSteer(kNeed);
    const kCmd = kP + this.assists.line * (kNeed - kP);
    const aLatMax = MU_LAT * (0.45 * gF + 0.55 * gR) * surfMu * dirt * dmg * (N / m) * Math.sqrt(1 - Math.min(0.85, sq((Fb + Math.max(0, Fdrive)) / Math.max(1, MU_BRAKE * N)))) * this.diffFactor(v);
    let kMax = aLatMax / Math.max(1, v * v);
    kMax *= 1 - 0.5 * this.lockF;
    this.slide = 0;
    let kCar = kCmd;
    if (Math.abs(kCmd) > kMax) { this.slide = Math.min(2, Math.abs(kCmd) / kMax - 1); kCar = Math.sign(kCmd) * kMax; }
    this.kCar = kCar;
    // rear instability: rear lock / wheelspin / low diff
    const kick = this.lockR * 0.9 + this.spin * 0.6;
    const yawExtra = kick > 0 ? kick * 0.006 * Math.sign(kCmd || k || 1) + (Math.random() - 0.5) * kick * 0.004 : 0;
    const kNow = k / Math.max(0.4, 1 - k * this.y);
    this.psi += v * (kCar + yawExtra - kNow) * dt;
    this.psi = clamp(this.psi, -0.7, 0.7);
    const Fscrub = this.slide > 0 ? m * aLatMax * Math.min(1, this.slide) * 0.28 : 0;

    // ---------- longitudinal ----------
    const Fdrag = aeroDrag(v, X) * (1 + this.damage * 0.1) * this.draftMul;
    const Froll = 0.012 * m * G + surfDrag * m;
    let a = (Fdrive - Fdrag - Froll - Fb - Fscrub) / m;
    if (this.frozen) a = Math.min(a, 0);
    this.v = Math.max(0, v + a * dt);
    if (this.frozen) this.v = 0;
    if (this.v > this.speedCap) this.v += (this.speedCap - this.v) * Math.min(1, dt * 3);
    this.lonG = a / G;
    this.latG = (this.v * this.v * kCar) / G;
    const ds = (this.v * Math.cos(this.psi)) / Math.max(0.4, 1 - k * this.y);
    this.s += ds * dt; this.d += ds * dt;
    this.y += this.v * Math.sin(this.psi) * dt;
    if (this.s >= c.L) { this.s -= c.L; }
    if (this.s < 0) this.s += c.L;

    // ---------- barriers ----------
    const W = c.t.wall - 1.3;
    if (Math.abs(this.y) > W) {
      const hit = this.v * Math.abs(Math.sin(this.psi)) + this.v * 0.15;
      this.y = Math.sign(this.y) * W;
      this.psi = -Math.sign(this.y) * 0.08;
      this.damage = Math.min(1, this.damage + Math.min(0.45, hit / 70));
      this.v *= 0.35;
      this.emit({ type: 'impact', s: Math.min(1, hit / 30) });
    }

    // ---------- tyres & brakes thermal ----------
    this.thermal(dt, Fb, Fdrive, kCar);
  }

  // diff settings: low entry diff = more rotation on entry, high = stable; same for high-speed diff
  draftMul = 1;
  private diffFactor(v: number) {
    const braking = this.brake > 0.1, hs = v > 55;
    let f = 1;
    if (braking) f *= 1 + (6 - this.entry) * 0.006;
    else if (hs) f *= 1 + (6 - this.hispd) * 0.005;
    else f *= 1 + (6 - this.mid) * 0.005;
    return f;
  }

  private thermal(dt: number, Fb: number, Fdrive: number, kCar: number) {
    const v = this.v, cp = COMPOUNDS[this.compound];
    const latA = v * v * kCar; // + right turn → loads left tyres
    const air = 28, track = 38;
    for (let t = 0; t < 4; t++) {
      const ty = this.tyres[t];
      const left = t % 2 === 0, front = t < 2;
      const latLoad = Math.abs(latA) * (0.5 + (latA > 0 === left ? 0.32 : -0.32));
      const lon = front ? (Fb / this.mass) * 0.6 : Math.max(0, Fdrive / this.mass) * 1.1 + (Fb / this.mass) * 0.4;
      const abuse = Math.min(1.5, this.slide) * (front ? 12 : 5) + (front ? this.lockF * 30 : this.lockR * 30 + Math.min(1, this.spin) * 20) * Math.min(1, v / 8 + 0.2) + (this.surface === 'kerb' ? 2 : 0);
      const heat = (latLoad * 0.34 + lon * 0.25) * (0.4 + v / 70) * (front ? 1.3 : 1) + abuse;
      const cool = (ty.surf - air) * (0.012 + v * 0.0009) + (ty.surf - track) * 0.004;
      ty.surf = clamp(ty.surf + (heat - cool - (ty.surf - ty.core) * 0.35) * dt, 15, 170);
      ty.core = clamp(ty.core + ((ty.surf - ty.core) * 0.06 - (ty.core - 60) * 0.0025) * dt, 15, 150);
      ty.press = 17.5 + (ty.core - 20) * 0.075;
      const work = (latLoad + lon) * v * 0.00000065 + abuse * v * 0.000002;
      ty.wear = Math.min(1, ty.wear + work * cp.wear * dt * (1 + Math.max(0, ty.surf - cp.opt - 12) * 0.03));
    }
    // carbon brakes
    const pb = Fb * v;
    this.brakeT[0] += (pb * 0.58 * 0.0016 - (this.brakeT[0] - 150) * (0.05 + v * 0.004)) * dt;
    this.brakeT[1] += (pb * 0.42 * 0.0018 - (this.brakeT[1] - 150) * (0.05 + v * 0.004)) * dt;
  }

  newLap() { this.deployLap = 0; this.harvestLap = 0; if (this.otActive) this.otActive = false; }

  resetTyres(cmp: Compound, warm = true) {
    this.compound = cmp;
    this.tyres = [0, 1, 2, 3].map((t) => ({ surf: warm ? (t < 2 ? 80 : 75) : 40, core: warm ? 72 : 38, wear: 0, press: 20, grip: 1 }));
  }
}

// ---------------------------------------------------------------------------
// Race: CPU opponents, timing, positions, pit stops
// ---------------------------------------------------------------------------
export interface Entry {
  id: number; tla: string; name: string; team: Team; isPlayer: boolean;
  pace: number; mistakes: number;
  d: number; v: number; y: number; yT: number;
  lap: number; lapStart: number; lastLap: number | null; bestLap: number | null; sector: number; secStart: number;
  compound: Compound; wear: number; stops: number; pitLap: number; pit: 'none' | 'in' | 'stop' | 'out'; pitT: number; boxReq: boolean;
  finished: boolean; finishT: number; dnf: boolean; penalty: number;
  marks: Float64Array; // time passing every 25 m of race distance
  pos: number; gap: number; int: number; blockedT: number; defended: boolean; lapNoise: number; react: number; stuckBehind: number;
  lastPit: number; contactT: number;
}

export type RaceEvent =
  | { type: 'lights'; n: number } | { type: 'go' } | { type: 'jump' } | { type: 'lap'; lap: number; time: number; best: boolean; overallBest: boolean }
  | { type: 'pos'; from: number; to: number } | { type: 'finish'; pos: number } | { type: 'pitIn' } | { type: 'pitStop'; compound: Compound } | { type: 'pitOut' }
  | { type: 'penalty'; s: number; why: string } | { type: 'fastest'; tla: string; time: number } | { type: 'sector'; idx: number; time: number; color: string }
  | { type: 'passBy'; side: number; closing: number } | { type: 'contact'; s: number } | { type: 'radio'; text: string } | { type: 'chequered' };

export interface RaceSetup { laps: number; difficulty: number; gridPos: number; mode: 'race' | 'trial'; startCompound: Compound; pitCompound: Compound; tla: string }

const MARK = 25;
const PIT_IN = 260, PIT_OUT = 380, PIT_BOX = 110; // m before / after the line

export class Race {
  c: Circuit; car: Car; setup: RaceSetup;
  entries: Entry[] = [];
  player!: Entry;
  t = 0; // race clock (s), 0 at lights out
  phase: 'grid' | 'lights' | 'race' | 'done' = 'grid';
  lightsT = 0; lightsN = 0; outAt = 0;
  events: RaceEvent[] = [];
  fastest: { tla: string; time: number } | null = null;
  bestSectors: (number | null)[] = [null, null, null];
  pbSectors: (number | null)[] = [null, null, null];
  sectorTimes: (number | null)[] = [null, null, null];
  sectorColors = ['', '', ''];
  startPos = 0;
  lapTrace: number[] = []; bestTrace: number[] | null = null;
  delta = NaN;
  lightsArmed = false; lightsDelay = 0;
  now() { return this.t; }

  constructor(c: Circuit, car: Car, setup: RaceSetup, playerTeam: Team) {
    this.c = c; this.car = car; this.setup = setup;
    const diff = DIFFICULTY[setup.difficulty];
    const rnd = mulberry(Math.floor(Math.random() * 1e9));
    const order = TEAMS.flatMap((t, ti) => t.drivers.map((tla, di) => ({ t, tla, perf: ti * 0.0011 + di * 0.0006 })));
    // the player replaces the second driver of their team
    let pid = order.findIndex((o) => o.t.id === playerTeam.id && o.tla === playerTeam.drivers[1]);
    if (pid < 0) pid = 0;
    const size = setup.mode === 'trial' ? 1 : order.length;
    const maxMarks = Math.ceil(((setup.laps + 2) * c.L) / MARK) + 400;
    const all = setup.mode === 'trial' ? [order[pid]] : order;
    for (let n = 0; n < all.length; n++) {
      const o = all[n];
      const isP = setup.mode === 'trial' ? true : n === pid;
      const pace = isP ? 1 : diff.pace * (1 + 0.012 - o.perf * 1.1 + (rnd() - 0.5) * 0.006);
      this.entries.push({
        id: n, tla: isP ? (setup.tla || 'YOU').slice(0, 3).toUpperCase() : o.tla, name: isP ? 'You' : o.tla, team: o.t, isPlayer: isP,
        pace, mistakes: diff.mistakes,
        d: 0, v: 0, y: 0, yT: 0, lap: 0, lapStart: 0, lastLap: null, bestLap: null, sector: 0, secStart: 0,
        compound: isP ? setup.startCompound : rnd() < 0.55 ? 'M' : 'S', wear: 0, stops: 0,
        pitLap: setup.laps >= 6 ? Math.round(setup.laps * (0.4 + rnd() * 0.22)) : 999, pit: 'none', pitT: 0, boxReq: false,
        finished: false, finishT: 0, dnf: false, penalty: 0, marks: new Float64Array(maxMarks).fill(-1),
        pos: 0, gap: 0, int: 0, blockedT: 0, defended: false, lapNoise: 1, react: 0.17 + rnd() * 0.2, stuckBehind: 0, lastPit: -1, contactT: 0,
      });
      if (isP) this.player = this.entries[this.entries.length - 1];
    }
    void size;
    // grid: shuffle AI by pace (fastest first) and insert player at chosen slot
    const ai = this.entries.filter((e) => !e.isPlayer).sort((a, b) => b.pace - a.pace + (rnd() - 0.5) * 0.004);
    const slot = setup.mode === 'trial' ? 0 : clamp(setup.gridPos - 1, 0, ai.length);
    ai.splice(slot, 0, this.player);
    ai.forEach((e, gi) => {
      e.d = -12 - gi * 8; e.y = gi % 2 === 0 ? -2.8 : 2.8; e.yT = e.y; e.pos = gi + 1;
    });
    this.startPos = slot + 1;
    car.d = this.player.d; car.s = ((car.d % c.L) + c.L) % c.L; car.y = this.player.y; car.psi = 0; car.v = 0;
    car.resetTyres(setup.startCompound);
    car.fuel = Math.min(105, setup.laps * 1.9 * (c.L / 5300) + 2.5);
    if (setup.mode === 'trial') car.fuel = 12;
  }

  get L() { return this.c.L; }

  startLights() { if (this.phase === 'grid') { this.phase = 'lights'; this.lightsT = 0; this.lightsN = 0; this.outAt = 5 + 0.4 + Math.random() * 2.4; } }

  // fixed-step update
  step(dt: number) {
    const car = this.car, P = this.player;
    // ---------- start procedure ----------
    if (this.phase === 'grid' || this.phase === 'lights') {
      car.frozen = false;
      if (this.phase === 'lights') {
        this.lightsT += dt;
        const n = Math.min(5, Math.floor(this.lightsT));
        if (n !== this.lightsN && this.lightsT < this.outAt) { this.lightsN = n; this.events.push({ type: 'lights', n }); }
        if (this.lightsT >= this.outAt) {
          this.phase = 'race'; this.t = 0; this.lightsN = 0;
          this.events.push({ type: 'go' });
          for (const e of this.entries) { e.lapStart = 0; e.secStart = 0; }
        }
      }
      // jump start detection
      if (car.d - P.d > 0.8 && this.setup.mode === 'race') {
        if (!P.penalty || P.penalty < 5) { P.penalty += 5; this.events.push({ type: 'jump' }); this.events.push({ type: 'penalty', s: 5, why: 'JUMP START' }); }
        P.d = car.d;
      }
      if (this.setup.mode === 'trial') { P.d = car.d; if (this.phase === 'grid') { this.phase = 'race'; this.t = 0; } }
      return;
    }
    if (this.phase === 'done' && this.t > this.doneAt + 40) return;
    this.t += dt;

    // ---------- player entry follows the car ----------
    P.v = car.v; P.y = car.y;
    const prevD = P.d;
    P.d = car.d;
    this.markPass(P, prevD);
    this.updatePit(P, dt);

    // ---------- AI ----------
    const sorted = [...this.entries].sort((a, b) => b.d - a.d);
    for (let r = 0; r < sorted.length; r++) {
      const e = sorted[r];
      if (e.isPlayer || e.dnf) continue;
      if (e.finished && this.t - e.finishT > 25) { e.v = Math.max(0, e.v - 8 * dt); }
      if (this.t < e.react) continue;
      const s = ((e.d % this.L) + this.L) % this.L;
      const i = Math.floor(s / STEP) % this.c.n;
      // target speed from the profile (scaled by skill, tyre wear and fuel)
      const tyreF = 1 - e.wear * 0.045 - (e.wear > 0.75 ? (e.wear - 0.75) * 0.25 : 0);
      const cmpF = e.compound === 'S' ? 1.004 : e.compound === 'H' ? 0.996 : 1;
      let vt = this.c.vPath[i] / this.c.f[i] * 0.925 * e.pace * tyreF * cmpF * e.lapNoise;
      if (e.finished) vt *= 0.6;
      // launch: traction-limited
      const aMax = e.v < 25 ? 13 * e.pace : maxAccel(e.v, 820, this.c.xZone[i] === 1) * e.pace;
      if (vt > e.v) e.v = Math.min(vt, e.v + aMax * dt); else e.v = Math.max(vt, e.v - 52 * dt);
      // mistakes
      if (Math.random() < e.mistakes * dt * 0.25 && Math.abs(this.c.k[i]) > 1 / 120) e.v *= 0.86;
      // pit lane speed
      if (e.pit !== 'none') e.v = Math.min(e.v, PIT_SPEED);
      // traffic
      const ahead = r > 0 ? sorted[r - 1] : null;
      if (ahead && !ahead.dnf && e.pit === ahead.pit) {
        const gap = ahead.d - e.d;
        const sep = Math.abs(ahead.y - e.y);
        const straight = Math.abs(this.c.k[i]) < 1 / 500;
        if (gap < 18 && e.v > ahead.v - 0.5) {
          e.blockedT += dt;
          // pick a side to attack (once blocked for a moment)
          if (e.blockedT > 0.6 && straight && sep < 2.6) e.yT = clamp(ahead.y + (ahead.y > 0 ? -3.6 : 3.6), -6.4, 6.4);
          if (sep < 2.4) {
            if (gap < 9) { e.v = Math.min(e.v, ahead.v * 0.995); if (gap < 6) e.d = Math.min(e.d, ahead.d - 6); }
          } else if (straight && gap < 18) e.v += 0.6 * dt * 4; // slipstream
        } else { e.blockedT = Math.max(0, e.blockedT - dt); }
        // overtaken cars have nothing to block: return to the line
        if (gap > 25) e.yT = this.c.yLine[i] * 0.9;
      } else e.yT = this.c.yLine[i] * 0.9;
      // defend against the car behind (once per straight)
      const behind = r < sorted.length - 1 ? sorted[r + 1] : null;
      if (behind && e.d - behind.d < 14 && !e.defended && Math.abs(this.c.k[i]) < 1 / 500 && behind.v > e.v) {
        e.yT = clamp(behind.y + (behind.y > e.y ? 1.5 : -1.5), -5.5, 5.5); e.defended = true;
      }
      if (Math.abs(this.c.k[i]) > 1 / 200) e.defended = false;
      e.y += clamp(e.yT - e.y, -3 * dt, 3 * dt);
      const prev = e.d;
      e.d += e.v * dt;
      this.markPass(e, prev);
      this.updatePit(e, dt);
      e.wear = Math.min(1, e.wear + dt * 0.00018 * COMPOUNDS[e.compound].wear * (e.v / 60));
    }

    // ---------- player vs CPU: blocking, contact, slipstream, pass-by ----------
    let draft = 1;
    car.otAvail = car.otAvail;
    for (const e of this.entries) {
      if (e.isPlayer || e.dnf || e.pit !== P.pit) continue;
      const gap = e.d - P.d; // + = AI ahead
      const sep = Math.abs(e.y - car.y);
      if (gap > 0 && gap < 45 && sep < 3) draft = Math.min(draft, 0.78 + gap / 45 * 0.22);
      if (Math.abs(gap) < 5.2 && sep < 2.0 && this.t - e.contactT > 0.8) {
        // contact
        const closing = Math.abs(car.v - e.v);
        e.contactT = this.t;
        if (closing > 2 || sep < 1.4) {
          const sgn = gap > 0 ? 1 : -1;
          if (sgn > 0) { car.v = Math.min(car.v, e.v - 1.5); e.v += 0.5; } else { e.v = Math.min(e.v, car.v - 1.5); car.v += 0.5; }
          car.damage = Math.min(1, car.damage + Math.min(0.25, closing * 0.012 + 0.02));
          car.psi += (car.y > e.y ? 1 : -1) * 0.05;
          this.events.push({ type: 'contact', s: Math.min(1, closing / 15 + 0.2) });
        }
      }
      // AI behind the player can't drive through you
      if (gap < 0 && gap > -9 && sep < 2.4 && e.v > car.v) { e.v = car.v; e.d = Math.min(e.d, P.d - 6); }
      // passing noise
      if (Math.abs(gap) < 3 && sep < 6) this.events.push({ type: 'passBy', side: Math.sign(e.y - car.y), closing: car.v - e.v });
    }
    car.draftMul = draft;
    // overtake mode: within 1 s of the car ahead at the line
    const ahead = this.entries.filter((e) => e.pos === P.pos - 1)[0];
    if (ahead && Math.abs(car.s) < 1) { /* evaluated in lap logic */ }

    // ---------- positions & gaps ----------
    const order = [...this.entries].sort((a, b) => {
      if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
      if (a.finished && b.finished) return a.finishT - b.finishT;
      if (a.finished !== b.finished) return a.finished && a.lap >= b.lap ? -1 : b.finished && b.lap >= a.lap ? 1 : b.d - a.d;
      return b.d - a.d;
    });
    const prevPos = P.pos;
    order.forEach((e, n) => {
      e.pos = n + 1;
      const leader = order[0];
      e.gap = n === 0 ? 0 : this.timeGap(leader, e);
      e.int = n === 0 ? 0 : this.timeGap(order[n - 1], e);
    });
    if (P.pos !== prevPos && this.phase === 'race') this.events.push({ type: 'pos', from: prevPos, to: P.pos });
    if (this.phase === 'race' && order[0].finished && P.finished) { this.phase = 'done'; this.doneAt = this.t; }
  }
  doneAt = 0;

  timeGap(a: Entry, b: Entry) {
    const m = Math.floor(b.d / MARK);
    if (m < 0) return 0;
    const ta = a.marks[m], tb = b.marks[m];
    if (ta < 0 || tb < 0) return (a.d - b.d) / Math.max(20, b.v);
    return Math.max(0, tb - ta);
  }

  private markPass(e: Entry, prevD: number) {
    if (e.d < 0) return;
    const m0 = Math.max(0, Math.floor(prevD / MARK) + 1), m1 = Math.floor(e.d / MARK);
    for (let m = m0; m <= m1 && m < e.marks.length; m++) if (e.marks[m] < 0) e.marks[m] = this.t;
    // lap / sector crossing
    const L = this.L;
    const lapNow = Math.floor(e.d / L);
    if (prevD >= 0 || e.d >= 0) {
      const sNow = e.d - lapNow * L, sPrev = prevD - Math.floor(prevD / L) * L;
      const secs = [0.33 * L, 0.68 * L];
      for (let q = 0; q < 2; q++) if (sPrev < secs[q] && sNow >= secs[q] && lapNow === Math.floor(prevD / L)) this.sectorCross(e, q);
    }
    if (lapNow > Math.floor(prevD / L) && e.d >= 0 && prevD < lapNow * L && lapNow + 1 > e.lap) this.lapCross(e, lapNow);
  }

  private sectorCross(e: Entry, q: number) {
    const time = this.t - e.secStart;
    e.secStart = this.t;
    if (!e.isPlayer) return;
    this.sectorTimes[q] = time;
    this.colorSector(q, time);
  }

  private colorSector(q: number, time: number) {
    const ob = this.bestSectors[q], pb = this.pbSectors[q];
    let color = 'yellow';
    if (ob === null || time < ob) { this.bestSectors[q] = time; color = 'purple'; }
    else if (pb === null || time < pb) color = 'green';
    if (pb === null || time < pb) this.pbSectors[q] = time;
    this.sectorColors[q] = color;
    this.events.push({ type: 'sector', idx: q, time, color });
  }

  private lapCross(e: Entry, lapNow: number) {
    const L = this.L;
    if (e.lap === 0) { e.lap = 1; e.lapStart = this.t; e.secStart = this.t; if (e.isPlayer) this.resetLapUI(); return; }
    const time = this.t - e.lapStart;
    const valid = lapNow >= 1;
    e.lap = lapNow + 1;
    e.lapStart = this.t;
    if (e.isPlayer) {
      const s3 = this.t - e.secStart;
      this.sectorTimes[2] = s3; this.colorSector(2, s3);
    }
    e.secStart = this.t;
    e.lapNoise = 1 + (Math.random() - 0.5) * 0.005;
    if (valid) {
      e.lastLap = time;
      const best = e.bestLap === null || time < e.bestLap;
      if (best) e.bestLap = time;
      const overall = !this.fastest || time < this.fastest.time;
      if (overall) { this.fastest = { tla: e.tla, time }; if (!e.isPlayer && this.t > 1) this.events.push({ type: 'fastest', tla: e.tla, time }); }
      if (e.isPlayer) {
        this.events.push({ type: 'lap', lap: lapNow, time, best, overallBest: overall });
        if (best) this.bestTrace = this.lapTrace.slice();
        this.resetLapUI();
        // overtake available if within 1 s of the car ahead at the line
        const ahead = this.entries.find((x) => x.pos === e.pos - 1);
        this.car.otAvail = !!ahead && this.timeGap(ahead, e) < 1.0 && this.setup.mode === 'race';
        if (this.car.otAvail) this.events.push({ type: 'radio', text: 'Within one second. Overtake is available.' });
        this.car.newLap();
      }
    }
    // finish
    const leaderDone = this.entries.some((x) => x.finished);
    if (this.setup.mode === 'race' && (lapNow >= this.setup.laps || leaderDone) && !e.finished && valid) {
      e.finished = true; e.finishT = this.t + e.penalty;
      if (e.isPlayer) { this.events.push({ type: 'chequered' }); this.events.push({ type: 'finish', pos: e.pos }); }
    }
    void L;
  }

  private resetLapUI() { this.sectorTimes = [null, null, null]; this.sectorColors = ['', '', '']; this.lapTrace = []; }

  private updatePit(e: Entry, dt: number) {
    const L = this.L;
    const s = ((e.d % L) + L) % L;
    const lap = Math.floor(e.d / L);
    const wantPit = e.isPlayer ? e.boxReq : (lap + 1 === e.pitLap || e.wear > 0.82) && e.stops === 0 && lap + 1 < this.setup.laps;
    if (e.pit === 'none' && wantPit && s > L - PIT_IN && s < L - PIT_IN + 30 && e.lastPit !== lap) {
      e.pit = 'in'; e.lastPit = lap;
      if (e.isPlayer) this.events.push({ type: 'pitIn' });
    }
    if (e.pit === 'in' && s > PIT_BOX && s < PIT_BOX + 40) {
      e.pit = 'stop'; e.pitT = 2.2 + Math.random() * 0.9 + (e.isPlayer ? 0 : 0);
      if (e.isPlayer) this.car.frozen = true;
    }
    if (e.pit === 'stop') {
      e.v = 0; e.pitT -= dt;
      if (e.pitT <= 0) {
        e.pit = 'out'; e.stops++; e.wear = 0;
        e.compound = e.isPlayer ? this.setup.pitCompound : e.compound === 'H' ? 'M' : 'H';
        if (e.isPlayer) { this.car.frozen = false; this.car.resetTyres(e.compound); e.boxReq = false; this.events.push({ type: 'pitStop', compound: e.compound }); }
      }
    }
    if (e.pit === 'out' && s > PIT_OUT && s < PIT_OUT + 60) { e.pit = 'none'; if (e.isPlayer) this.events.push({ type: 'pitOut' }); }
    // player: pit lane speed limit / lane position
    if (e.isPlayer) {
      const car = this.car;
      if (e.pit !== 'none') {
        car.y += clamp((e.pit === 'in' ? -6.5 : -6.5) - car.y, -4 * dt, 4 * dt); car.psi *= 0.9;
        car.speedCap = PIT_SPEED + 1.5;
        if (car.v > PIT_SPEED + 1.2 && !this.pitSpeeding) { this.pitSpeeding = true; e.penalty += 5; this.events.push({ type: 'penalty', s: 5, why: 'PIT LANE SPEEDING' }); }
      } else { car.speedCap = 999; this.pitSpeeding = false; }
    }
  }
  pitSpeeding = false;
}

export function mulberry(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export { STEP };
