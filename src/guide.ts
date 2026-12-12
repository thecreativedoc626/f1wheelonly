// "Line guide": a minimal vector road-ahead display (projected from the real circuit
// geometry) showing the track edges, kerbs, the racing line coloured by braking need,
// braking boards and nearby cars. Plus the circuit minimap.
import type { Circuit, Car, Entry } from './sim';
import { STEP, maxBrake } from './sim';
import { HALF_WIDTH, KERB_WIDTH } from './track';

export function drawGuide(cv: HTMLCanvasElement, c: Circuit, car: Car, entries: Entry[], me: Entry | null, accent: string, mode: 'full' | 'line') {
  const g = cv.getContext('2d')!;
  const W = cv.width, H = cv.height;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  if (mode === 'line') { strip(); return; }
  const hor = H * 0.2, camH = 1.15, f = W * 0.62, cx = W / 2, z0 = 2.2;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, 'rgba(10,12,16,0)'); sky.addColorStop(0.25, 'rgba(10,12,16,.55)'); sky.addColorStop(1, 'rgba(14,17,22,.85)');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // horizon line
  g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, hor); g.lineTo(W, hor); g.stroke();

  const N = 150;
  const pts: { x: number; z: number; nx: number; nz: number; i: number; dist: number }[] = [];
  let x = -car.y, z = 0, a = -car.psi;
  const i0 = car.idx, frac = (((car.s % STEP) + STEP) % STEP) / STEP;
  z -= frac * STEP;
  for (let n = 0; n < N; n++) {
    const i = (i0 + n) % c.n;
    pts.push({ x, z, nx: Math.cos(a), nz: -Math.sin(a), i, dist: n * STEP - frac * STEP });
    a += c.k[i] * STEP;
    x += Math.sin(a) * STEP; z += Math.cos(a) * STEP;
  }
  const P = (X: number, Z: number) => {
    const zz = Math.max(0.3, Z + z0);
    return [cx + (X * f) / zz, hor + (camH * f) / zz] as const;
  };
  const off = (p: typeof pts[0], o: number) => P(p.x + p.nx * o, p.z + p.nz * o);
  // draw far to near
  for (let n = N - 2; n >= 0; n--) {
    const p = pts[n], q = pts[n + 1];
    if (q.z + z0 < 0.5) continue;
    const fade = Math.max(0, 1 - n / N);
    const quad = (o1: number, o2: number, col: string) => {
      const [ax, ay] = off(p, o1), [bx, by] = off(p, o2), [cx2, cy2] = off(q, o2), [dx, dy] = off(q, o1);
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.lineTo(cx2, cy2); g.lineTo(dx, dy); g.closePath();
      g.fillStyle = col; g.fill();
    };
    const band = Math.floor((p.i * STEP) / 12) % 2 === 0;
    g.globalAlpha = 0.25 + fade * 0.75;
    quad(-HALF_WIDTH - 14, -HALF_WIDTH - KERB_WIDTH, band ? '#17251a' : '#142017');
    quad(HALF_WIDTH + KERB_WIDTH, HALF_WIDTH + 14, band ? '#17251a' : '#142017');
    quad(-HALF_WIDTH, HALF_WIDTH, band ? '#2b2e35' : '#26292f');
    if (c.t.kerbL[p.i]) quad(-HALF_WIDTH - KERB_WIDTH, -HALF_WIDTH, band ? '#d3122a' : '#f2f2f2');
    if (c.t.kerbR[p.i]) quad(HALF_WIDTH, HALF_WIDTH + KERB_WIDTH, band ? '#d3122a' : '#f2f2f2');
    // white lines
    quad(-HALF_WIDTH, -HALF_WIDTH + 0.25, '#cfd4db');
    quad(HALF_WIDTH - 0.25, HALF_WIDTH, '#cfd4db');
    // racing line coloured by braking need
    const vt = c.vPath[p.i] / c.f[p.i];
    const dist = Math.max(0, p.dist);
    const vAllowed = Math.sqrt(vt * vt + 2 * maxBrake(vt, 820) * 0.82 * dist);
    const col = car.v > vAllowed + 1 ? '#ff2a2a' : car.v > vt + 2 && dist < 220 ? '#ffb31a' : '#22d36b';
    const yl = c.yLine[p.i];
    if (n % 2 === 0) quad(yl - 0.35, yl + 0.35, col);
  }
  g.globalAlpha = 1;
  // braking boards
  for (const b of c.t.brakeBoards) {
    let dn = (b.i - i0 + c.n) % c.n;
    if (dn >= N - 1) continue;
    const p = pts[dn];
    if (p.z + z0 < 1) continue;
    const side = b.side * (HALF_WIDTH + 4);
    const [bx, by] = off(p, side);
    const sc = f / (p.z + z0);
    const w = 2.4 * sc, h = 1.6 * sc;
    g.fillStyle = '#f2f2f2'; g.fillRect(bx - w / 2, by - h * 2.2, w, h);
    g.fillStyle = '#000'; g.font = `${Math.max(6, h * 0.7)}px F1Bold, Arial`; g.textAlign = 'center';
    g.fillText(String(b.dist), bx, by - h * 1.45);
    dn++;
  }
  // cars: small 3D models (boxes projected with the road's camera), drawn far to near
  const tags: { x: number; y: number; fs: number; e: Entry; alpha: number }[] = [];
  if (me) {
    const MAXD = N * STEP - 8;
    const near = entries.filter((e) => !e.isPlayer && !e.dnf && e.pit === me.pit && e.d - me.d > -3.5 && e.d - me.d < MAXD)
      .sort((a, b) => b.d - a.d);
    for (const e of near) {
      const gap = e.d - me.d;
      const n = Math.max(0, Math.min(N - 2, Math.floor((gap + frac * STEP) / STEP)));
      const p = pts[n];
      const Z0 = p.z + (gap - p.dist), X0 = p.x + p.nx * e.y;
      const alpha = Math.min(1, (MAXD - gap) / 45);
      drawCar(X0, Z0, -p.nz, p.nx, p.nx, p.nz, e, alpha);
    }
    const placed: number[][] = [];
    for (let k = tags.length - 1; k >= 0; k--) {
      const { x, y, fs, e, alpha } = tags[k];
      g.font = `${fs}px F1Bold, Arial`; g.textAlign = 'center';
      const tw = g.measureText(e.tla).width + 8, r = [x - tw / 2, y - fs, x + tw / 2, y + fs * 0.25];
      if (placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
      placed.push(r);
      g.globalAlpha = alpha;
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(r[0], r[1], tw, fs * 1.25);
      g.fillStyle = e.team.ui; g.fillRect(r[0], r[1], 2.5, fs * 1.25);
      g.fillStyle = '#fff'; g.fillText(e.tla, x + 1, y - 1);
    }
    g.globalAlpha = 1;
  }
  // spotter: cars alongside
  if (me) for (const e of entries) {
    if (e.isPlayer || e.dnf || e.pit !== me.pit) continue;
    const gap = e.d - me.d;
    if (Math.abs(gap) > 6 || Math.abs(e.y - car.y) > 7) continue;
    const side = e.y > car.y ? 1 : -1;
    const ax = side > 0 ? W - 16 : 16, ay = H * 0.72;
    g.fillStyle = e.team.ui;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax - side * 22, ay - 16); g.lineTo(ax - side * 22, ay + 16); g.fill();
    g.font = `${Math.round(H * 0.07)}px F1Bold, Arial`; g.textAlign = side > 0 ? 'right' : 'left'; g.fillStyle = '#fff';
    g.fillText(e.tla, ax - side * 28, ay + 5);
  }
  // own car nose
  const nose = g.createLinearGradient(0, H * 0.82, 0, H);
  nose.addColorStop(0, accent); nose.addColorStop(1, '#000');
  g.fillStyle = nose;
  g.beginPath(); g.moveTo(cx - W * 0.012, H * 0.84); g.lineTo(cx + W * 0.012, H * 0.84); g.lineTo(cx + W * 0.03, H); g.lineTo(cx - W * 0.03, H); g.fill();
  g.fillStyle = '#111';
  g.fillRect(cx - W * 0.16, H * 0.92, W * 0.045, H * 0.08); g.fillRect(cx + W * 0.115, H * 0.92, W * 0.045, H * 0.08);
  g.fillStyle = accent; g.fillRect(cx - W * 0.11, H * 0.955, W * 0.22, H * 0.02);
  strip();

  function drawCar(X0: number, Z0: number, tx: number, tz: number, ux: number, uz: number, e: Entry, alpha: number) {
    const W3 = (u: number, v: number) => [X0 + ux * u + tx * v, Z0 + uz * u + tz * v] as const;
    const pr = (u: number, v: number, h: number) => {
      const [X, Z] = W3(u, v); const zz = Z + z0;
      return { x: cx + (X * f) / zz, y: hor + ((camH - h) * f) / zz, zz };
    };
    // camera in car-local coordinates
    const rx = 0 - X0, rz = -z0 - Z0;
    const cu = rx * ux + rz * uz, cv = rx * tx + rz * tz;
    const P1 = e.team.primary, P2 = e.team.secondary, DK = '#111317', TY = '#0c0c0d';
    type B = [number, number, number, number, number, number, string];
    const parts: B[] = [
      [-1.0, -0.62, -2.35, -1.62, 0, 0.68, TY], [0.62, 1.0, -2.35, -1.62, 0, 0.68, TY],
      [-0.98, -0.64, 1.5, 2.12, 0, 0.6, TY], [0.64, 0.98, 1.5, 2.12, 0, 0.6, TY],
      [-0.95, 0.95, -2.1, 2.4, 0.03, 0.11, DK],
      [-0.55, 0.55, -2.62, -2.1, 0.04, 0.3, '#181a1f'],
      [-0.98, 0.98, 2.42, 2.86, 0.06, 0.16, P2],
      [-0.98, -0.9, 2.3, 2.86, 0.04, 0.32, P2], [0.9, 0.98, 2.3, 2.86, 0.04, 0.32, P2],
      [-0.14, 0.14, 1.2, 2.62, 0.14, 0.4, P1],
      [-0.4, 0.4, -0.2, 1.3, 0.1, 0.6, P1],
      [-0.74, -0.4, -1.2, 0.45, 0.1, 0.52, P1], [0.4, 0.74, -1.2, 0.45, 0.1, 0.52, P1],
      [-0.32, 0.32, -2.1, -0.2, 0.1, 0.7, P1],
      [-0.03, 0.03, -2.05, -0.3, 0.7, 0.9, P2],
      [-0.13, 0.13, -0.38, -0.02, 0.6, 0.96, P1],
      [-0.11, 0.11, 0.32, 0.58, 0.58, 0.82, e.team.ui],
      [-0.34, 0.34, 0.08, 0.18, 0.66, 0.74, '#202227'], [-0.035, 0.035, 0.6, 0.7, 0.5, 0.74, '#202227'],
      [-0.46, 0.46, -2.74, -2.56, 0.36, 0.43, '#1c1e22'],
      [-0.56, -0.5, -2.9, -2.2, 0.3, 0.98, P2], [0.5, 0.56, -2.9, -2.2, 0.3, 0.98, P2],
      [-0.5, 0.5, -2.86, -2.46, 0.84, 0.94, P2],
      [-0.5, 0.5, -2.8, -2.58, 0.74, 0.79, P1],
      [-0.05, 0.05, -2.66, -2.62, 0.15, 0.25, '#ff2020'],
    ];
    const shade = (col: string, k: number) => {
      const m = /^#([0-9a-f]{6})$/i.exec(col); if (!m) return col;
      const n = parseInt(m[1], 16);
      const c3 = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.min(255, Math.round(x * k)));
      return `rgb(${c3[0]},${c3[1]},${c3[2]})`;
    };
    // sort parts far-to-near from camera
    const dist = (q: B) => { const mu = (q[0] + q[1]) / 2 - cu, mv = (q[2] + q[3]) / 2 - cv; return mu * mu + mv * mv; };
    parts.sort((A, Bq) => dist(Bq) - dist(A));
    g.save(); g.globalAlpha = alpha;
    // shadow
    const sh = [pr(-1.05, -2.9, 0), pr(1.05, -2.9, 0), pr(1.05, 2.9, 0), pr(-1.05, 2.9, 0)];
    if (sh.every((q) => q.zz > 0.35)) { g.fillStyle = 'rgba(0,0,0,.5)'; poly(sh); }
    for (const [u0, u1, v0, v1, h0, h1, col] of parts) {
      const faces: [number, number, number][][] = [];
      if (cv < v0) faces.push([[u0, v0, h0], [u1, v0, h0], [u1, v0, h1], [u0, v0, h1]]);
      if (cv > v1) faces.push([[u0, v1, h0], [u1, v1, h0], [u1, v1, h1], [u0, v1, h1]]);
      if (cu < u0) faces.push([[u0, v0, h0], [u0, v1, h0], [u0, v1, h1], [u0, v0, h1]]);
      if (cu > u1) faces.push([[u1, v0, h0], [u1, v1, h0], [u1, v1, h1], [u1, v0, h1]]);
      faces.push([[u0, v0, h1], [u1, v0, h1], [u1, v1, h1], [u0, v1, h1]]);
      faces.forEach((fc, k) => {
        const q = fc.map(([u, v, h]) => pr(u, v, h));
        if (q.some((r) => r.zz < 0.35)) return;
        const top = k === faces.length - 1;
        g.fillStyle = col === TY ? (top ? '#1d1e21' : TY) : shade(col, top ? 1.15 : fc[0][1] === fc[1][1] ? 0.78 : 0.6);
        if (col === TY && !top) {
          const xs = q.map((r) => r.x), ys = q.map((r) => r.y);
          const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
          g.beginPath(); g.roundRect(x0, y0, w, h, Math.min(w, h) * (fc[0][1] === fc[1][1] ? 0.3 : 0.45)); g.fill();
        } else poly(q);
      });
      // tyre compound band on the rear-facing tyre faces
      if (col === TY && cv < v0) {
        const q = [pr(u0, v0 - 0.001, h1 * 0.4), pr(u1, v0 - 0.001, h1 * 0.4), pr(u1, v0 - 0.001, h1 * 0.48), pr(u0, v0 - 0.001, h1 * 0.48)];
        if (q.every((r) => r.zz > 0.35)) { g.fillStyle = e.compound === 'S' ? '#e8212b' : e.compound === 'H' ? '#eeeeee' : '#ffd21a'; poly(q); }
      }
    }
    // name tag (drawn later, nearest first, skipping overlaps)
    const t = pr(0, -1, 1.35);
    const sc = f / t.zz;
    if (t.zz > 2.5 && sc > 5 && alpha > 0.3) tags.push({ x: t.x, y: t.y, fs: Math.min(15, Math.max(8, sc * 0.55)), e, alpha });
    g.restore();
  }
  function poly(q: { x: number; y: number }[]) {
    g.beginPath(); g.moveTo(q[0].x, q[0].y);
    for (let k = 1; k < q.length; k++) g.lineTo(q[k].x, q[k].y);
    g.closePath(); g.fill();
  }

  function strip() {
    // steering target strip: where the line wants the wheel vs where it is
    const y = mode === 'line' ? H * 0.5 : H - 6, w = W * 0.5;
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(cx - w / 2, y - 2, w, 4);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(cx - 1, y - 6, 2, 12);
    const hx = cx + car.steerHint * w / 2, sx = cx + car.steer * w / 2;
    g.fillStyle = '#22d36b'; g.beginPath(); g.moveTo(hx, y - 4); g.lineTo(hx - 7, y - 14); g.lineTo(hx + 7, y - 14); g.fill();
    g.fillStyle = accent; g.beginPath(); g.arc(sx, y, 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
  }
}

export class MiniMap {
  private base = document.createElement('canvas');
  private sc = 1; private ox = 0; private oz = 0;
  constructor(private cv: HTMLCanvasElement) {}
  build(c: Circuit) {
    const S = this.cv.width;
    this.base.width = this.base.height = S;
    const t = c.t;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.px[i]); x1 = Math.max(x1, t.px[i]); z0 = Math.min(z0, t.pz[i]); z1 = Math.max(z1, t.pz[i]); }
    this.sc = (S * 0.86) / Math.max(x1 - x0, z1 - z0);
    this.ox = S / 2 - ((x0 + x1) / 2) * this.sc; this.oz = S / 2 - ((z0 + z1) / 2) * this.sc;
    const g = this.base.getContext('2d')!;
    g.clearRect(0, 0, S, S);
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= t.n; i++) { const k = i % t.n; const [x, y] = this.p(t.px[k], t.pz[k]); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = S * 0.045; g.stroke();
    g.strokeStyle = '#d5d9df'; g.lineWidth = S * 0.018; g.stroke();
    // sectors
    const cols = ['#e10600', '#1f7cff', '#ffd400'];
    [0, ...t.sectors].forEach((si, n) => {
      const [x, y] = this.p(t.px[si], t.pz[si]);
      g.fillStyle = cols[n]; g.beginPath(); g.arc(x, y, S * 0.018, 0, Math.PI * 2); g.fill();
    });
  }
  private p(x: number, z: number): [number, number] { return [this.ox + x * this.sc, this.oz + z * this.sc]; }
  draw(c: Circuit, entries: Entry[], car: Car) {
    const g = this.cv.getContext('2d')!, S = this.cv.width, t = c.t;
    g.clearRect(0, 0, S, S);
    g.drawImage(this.base, 0, 0);
    const pos = (d: number, y: number) => {
      const s = ((d % c.L) + c.L) % c.L, i = Math.floor(s / STEP) % t.n;
      return this.p(t.px[i] - t.tz[i] * y, t.pz[i] + t.tx[i] * y);
    };
    for (const e of entries) {
      if (e.isPlayer || e.dnf) continue;
      const [x, y] = pos(e.d, e.y);
      g.fillStyle = e.team.primary; g.strokeStyle = '#000'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(x, y, S * 0.022, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    const [x, y] = pos(car.d, car.y);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, S * 0.036, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e10600'; g.beginPath(); g.arc(x, y, S * 0.022, 0, Math.PI * 2); g.fill();
  }
}
