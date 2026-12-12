// Unified input: keyboard, gamepad (EvoFox One S / any XInput "standard" pad, remappable)
// and touch (fed in by the UI). Produces analog driving inputs, held states and actions.

export type Action =
  | 'upshift' | 'downshift' | 'neutral' | 'start' | 'ot' | 'xmode' | 'pl' | 'radio' | 'box' | 'drink' | 'mark'
  | 'plus1' | 'plus10' | 'minus1' | 'multiPrev' | 'multiNext' | 'bbUp' | 'bbDown' | 'stratUp' | 'stratDown'
  | 'rechUp' | 'rechDown' | 'entryUp' | 'entryDown' | 'hispdUp' | 'hispdDown' | 'ebUp' | 'ebDown' | 'bmigUp' | 'bmigDown'
  | 'page' | 'pause' | 'recover' | 'mute' | 'ack';

export const ACTION_LABELS: Record<string, string> = {
  steer: 'Steering', throttle: 'Throttle', brake: 'Brake',
  upshift: 'Upshift (+ paddle)', downshift: 'Downshift (− paddle)', neutral: 'Neutral (N)', start: 'Engine START / hold STOP',
  ot: 'Overtake (OT)', xmode: 'Active Aero (X-MODE)', pl: 'Pit Limiter (PL)', radio: 'Team Radio', box: 'Box request',
  drink: 'Drink (DR)', mark: 'Lap Marker', plus1: '+1 (multi-function)', plus10: '+10 (multi-function)', minus1: '−1 (multi-function)',
  multiPrev: 'MULTI rotary ◀', multiNext: 'MULTI rotary ▶', bbUp: 'Brake Bias +', bbDown: 'Brake Bias −',
  stratUp: 'STRAT +', stratDown: 'STRAT −', rechUp: 'RECHARGE +', rechDown: 'RECHARGE −',
  entryUp: 'ENTRY diff +', entryDown: 'ENTRY diff −', hispdUp: 'HI-SPD diff +', hispdDown: 'HI-SPD diff −',
  ebUp: 'Engine Brake +', ebDown: 'Engine Brake −', bmigUp: 'Brake Migration +', bmigDown: 'Brake Migration −',
  page: 'Dash Page', pause: 'Pause / Menu', recover: 'Recover car', mute: 'Mute', ack: 'Acknowledge (✕)',
};

export type PadBind =
  | { kind: 'button'; index: number }
  | { kind: 'axis'; index: number; dir: 1 | -1; full: boolean };

export interface PadMap {
  steer: { index: number; invert: boolean };
  throttle: PadBind;
  brake: PadBind;
  buttons: Partial<Record<Action, number>>;
  rstick: boolean; // right stick flicks: ◀▶ brake bias, ▲▼ STRAT
}

// Standard mapping (EvoFox One S in XInput/PC mode reports as a standard pad):
// 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Menu, 10 L3, 11 R3, 12-15 D-pad ▲▼◀▶, 16 Home
export const DEFAULT_PAD: PadMap = {
  steer: { index: 0, invert: false },
  throttle: { kind: 'button', index: 7 },
  brake: { kind: 'button', index: 6 },
  buttons: {
    upshift: 5, downshift: 4, ot: 0, pl: 1, xmode: 2, radio: 3,
    page: 8, pause: 9, neutral: 10, start: 11,
    plus1: 12, minus1: 13, multiPrev: 14, multiNext: 15, box: 16,
  },
  rstick: true,
};

export const KEYMAP: Record<string, Action> = {
  KeyE: 'upshift', ShiftRight: 'upshift', KeyQ: 'downshift', ControlRight: 'downshift', KeyN: 'neutral',
  KeyI: 'start', Enter: 'start', Space: 'ot', KeyF: 'xmode', KeyL: 'pl', KeyR: 'radio', KeyB: 'box', KeyH: 'drink', KeyK: 'mark',
  Equal: 'plus1', NumpadAdd: 'plus1', Minus: 'minus1', NumpadSubtract: 'minus1', Backslash: 'plus10',
  BracketLeft: 'multiPrev', BracketRight: 'multiNext',
  Digit1: 'bbDown', Digit2: 'bbUp', Digit3: 'stratDown', Digit4: 'stratUp', Digit5: 'rechDown', Digit6: 'rechUp',
  Digit7: 'entryDown', Digit8: 'entryUp', Digit9: 'hispdDown', Digit0: 'hispdUp', Comma: 'ebDown', Period: 'ebUp',
  Semicolon: 'bmigDown', Quote: 'bmigUp',
  Tab: 'page', Escape: 'pause', KeyP: 'pause', Backspace: 'recover', KeyM: 'mute', KeyX: 'ack',
};
const DRIVE_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyC']);

export interface DriveState { throttle: number; brake: number; steer: number; clutch: boolean; speedSensitive: boolean }

export class Input {
  keys = new Set<string>();
  actions: Action[] = [];
  pad: PadMap;
  padIndex = -1;
  padName = '';
  lastSource: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  deadzone = 0.06;
  steerGamma = 1.5;
  steerSens = 1;
  touch = { steer: 0, throttle: 0, brake: 0, active: false, clutch: false, startHeld: false };
  startHeld = false;
  enabled = true;
  rumbleOn = true;
  onPadChange?: (name: string) => void;
  private prevButtons: boolean[] = [];
  private kSteer = 0; private kThr = 0; private kBrk = 0; private padSteer = 0;
  private capturing: ((b: PadBind) => void) | null = null;
  private captureRest: number[] = [];
  private captureBtnRest: number[] = [];
  private rsLatch = [false, false, false, false];

  constructor() {
    const saved = localStorage.getItem('f1w.padmap');
    this.pad = saved ? { ...structuredClone(DEFAULT_PAD), ...JSON.parse(saved) } : structuredClone(DEFAULT_PAD);
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (['Tab', 'Space', 'Backspace', 'Enter', 'Quote', 'Slash'].includes(e.code) || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.lastSource = 'keyboard';
      let a = KEYMAP[e.code];
      if (e.code === 'Equal' && e.shiftKey) a = 'plus10';
      if (a && this.enabled) this.actions.push(a);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => { this.padIndex = e.gamepad.index; this.padName = e.gamepad.id; this.onPadChange?.(this.padName); });
    addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this.padIndex) { this.padIndex = -1; this.padName = ''; this.onPadChange?.(''); }
    });
  }

  savePad() { localStorage.setItem('f1w.padmap', JSON.stringify(this.pad)); }
  resetPad() { this.pad = structuredClone(DEFAULT_PAD); this.savePad(); }
  fire(a: Action) { this.actions.push(a); }

  getPad(): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.padIndex >= 0 && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads) if (p && p.connected) { this.padIndex = p.index; this.padName = p.id; this.onPadChange?.(p.id); return p; }
    return null;
  }

  captureNext(cb: (b: PadBind) => void) {
    const p = this.getPad();
    this.captureRest = p ? [...p.axes] : [];
    this.captureBtnRest = p ? p.buttons.map((b) => b.value) : [];
    this.capturing = cb;
  }
  cancelCapture() { this.capturing = null; }

  readBind(p: Gamepad, b: PadBind): number {
    if (b.kind === 'button') return p.buttons[b.index]?.value ?? 0;
    const v = p.axes[b.index] ?? 0;
    if (b.full) return Math.max(0, Math.min(1, (v * b.dir + 1) / 2));
    return Math.max(0, v * b.dir);
  }

  rumble(strong: number, weak: number, ms: number) {
    if (!this.rumbleOn) return;
    const p = this.getPad();
    const act = (p as unknown as { vibrationActuator?: { playEffect: (t: string, o: object) => Promise<unknown> } })?.vibrationActuator;
    if (act && this.lastSource === 'gamepad') act.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }).catch(() => {});
    if (this.lastSource === 'touch' && navigator.vibrate && ms >= 20) navigator.vibrate(Math.min(ms, 60));
  }

  update(dt: number): DriveState {
    const out: DriveState = { throttle: 0, brake: 0, steer: 0, clutch: false, speedSensitive: true };
    const k = this.keys;
    const left = k.has('ArrowLeft') || k.has('KeyA');
    const right = k.has('ArrowRight') || k.has('KeyD');
    const sTarget = (right ? 1 : 0) - (left ? 1 : 0);
    const sRate = sTarget === 0 || Math.sign(sTarget) !== Math.sign(this.kSteer) ? 5 : 2.4;
    this.kSteer += Math.max(-sRate * dt, Math.min(sRate * dt, sTarget - this.kSteer));
    this.kThr += Math.max(-6 * dt, Math.min(3.2 * dt, (k.has('ArrowUp') || k.has('KeyW') ? 1 : 0) - this.kThr));
    this.kBrk += Math.max(-8 * dt, Math.min(6 * dt, (k.has('ArrowDown') || k.has('KeyS') ? 1 : 0) - this.kBrk));
    out.steer = this.kSteer; out.throttle = this.kThr; out.brake = this.kBrk;
    out.clutch = k.has('KeyC');
    let held = k.has('KeyI') || k.has('Enter');

    const p = this.getPad();
    if (p) {
      if (this.capturing) {
        for (let i = 0; i < p.buttons.length; i++) {
          if (p.buttons[i].value > 0.6 && (this.captureBtnRest[i] ?? 0) < 0.3) {
            const cb = this.capturing; this.capturing = null; cb({ kind: 'button', index: i });
            this.prevButtons = p.buttons.map((b) => b.pressed);
            return out;
          }
        }
        for (let i = 0; i < p.axes.length; i++) {
          const rest = this.captureRest[i] ?? 0, dv = p.axes[i] - rest;
          if (Math.abs(dv) > 0.6) {
            const cb = this.capturing; this.capturing = null;
            cb({ kind: 'axis', index: i, dir: dv > 0 ? 1 : -1, full: rest < -0.8 || rest > 0.8 });
            return out;
          }
        }
        return out;
      }
      const m = this.pad;
      let sx = p.axes[m.steer.index] ?? 0;
      if (m.steer.invert) sx = -sx;
      const dz = this.deadzone;
      sx = Math.abs(sx) < dz ? 0 : Math.sign(sx) * ((Math.abs(sx) - dz) / (1 - dz));
      sx = Math.sign(sx) * Math.min(1, Math.pow(Math.abs(sx), this.steerGamma) * this.steerSens);
      this.padSteer += (sx - this.padSteer) * Math.min(1, dt * 26);
      const thr = this.readBind(p, m.throttle), brk = this.readBind(p, m.brake);
      const active = Math.abs(sx) > 0.03 || thr > 0.03 || brk > 0.03 || p.buttons.some((b) => b.pressed);
      if (active) this.lastSource = 'gamepad';
      if (this.lastSource === 'gamepad') {
        out.steer = this.padSteer; out.throttle = thr; out.brake = brk; out.speedSensitive = false;
      }
      for (const [act, idx] of Object.entries(m.buttons) as [Action, number][]) {
        const now = p.buttons[idx]?.pressed ?? false;
        if (now && !this.prevButtons[idx] && this.enabled) this.actions.push(act);
      }
      const si = m.buttons.start;
      if (si !== undefined && p.buttons[si]?.pressed) held = true;
      // right stick flicks
      if (m.rstick) {
        const rx = p.axes[2] ?? 0, ry = p.axes[3] ?? 0;
        const dirs: [boolean, Action][] = [[rx < -0.7, 'bbDown'], [rx > 0.7, 'bbUp'], [ry < -0.7, 'stratUp'], [ry > 0.7, 'stratDown']];
        dirs.forEach(([on, a], n) => { if (on && !this.rsLatch[n] && this.enabled) this.actions.push(a); this.rsLatch[n] = on; });
      }
      this.prevButtons = p.buttons.map((b) => b.pressed);
    }

    if (this.touch.active) {
      this.lastSource = 'touch';
      out.steer = this.touch.steer * this.steerSens; out.throttle = this.touch.throttle; out.brake = this.touch.brake;
      out.speedSensitive = false; out.clutch = this.touch.clutch;
    }
    if (this.touch.startHeld) held = true;
    this.startHeld = held;
    out.steer = Math.max(-1, Math.min(1, out.steer));
    return out;
  }

  consume(): Action[] { const a = this.actions; this.actions = []; return a; }
  isDriveKey(code: string) { return DRIVE_KEYS.has(code); }
}
