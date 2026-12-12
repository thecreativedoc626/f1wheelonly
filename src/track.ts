// Track geometry: a fictional ~5 km circuit, built from a closed centripetal
// Catmull-Rom spline, resampled at a fixed arc-length step. Pure math, no three.js,
// so the physics can be tested headlessly.

export const HALF_WIDTH = 7.5; // m (15 m wide track)
export const KERB_WIDTH = 1.4;
export const WALL_DIST = 26; // default m from centreline (per-track value in TrackData.wall)
export const STEP = 2; // m between samples

// Turtle segments: ['S', length] straight, ['T', degrees (+ right / - left), radius]
type Seg = ['S', number] | ['T', number, number];
export interface TrackDef { id: string; name: string; country: string; length: number; cp?: [number, number][]; turtle?: Seg[] }

export const TRACKS: TrackDef[] = [
  {
    id: 'veloce', name: 'Circuit Veloce', country: 'Original', length: 5340,
    cp: [
      [-240, 0], [150, 0], [560, 0], [880, 0], [990, 40], [1010, 160], [930, 240], [760, 262],
      [640, 330], [640, 470], [760, 560], [990, 600], [1150, 690], [1140, 850], [960, 890],
      [560, 870], [120, 850], [-160, 820], [-270, 710], [-230, 570], [-90, 500], [-90, 360],
      [-260, 290], [-420, 190], [-440, 60], [-360, 4],
    ],
  },
  {
    id: 'monza', name: 'Monza', country: 'Italy', length: 5793,
    turtle: [['S', 380], ['T', 75, 16], ['T', -75, 16], ['S', 160], ['T', 60, 300], ['S', 420], ['T', -55, 22], ['T', 55, 22],
      ['S', 260], ['T', 80, 55], ['S', 110], ['T', 50, 50], ['S', 620], ['T', -40, 60], ['T', 60, 50], ['T', -30, 80],
      ['S', 820], ['T', 180, 105], ['S', 700]],
  },
  {
    id: 'bahrain', name: 'Bahrain', country: 'Sakhir', length: 5412,
    cp: [[0, 0], [300, 0], [600, 0], [860, 0], [940, 30], [940, 100], [870, 130], [800, 170], [790, 260], [830, 400],
      [880, 560], [900, 690], [870, 770], [800, 785], [700, 770], [640, 720], [580, 680], [520, 700], [460, 670],
      [400, 690], [340, 730], [330, 790], [390, 810], [450, 830], [430, 900], [350, 960], [200, 980], [100, 960],
      [60, 880], [40, 760], [-40, 640], [-120, 560], [-140, 440], [-180, 350], [-260, 320], [-280, 240], [-240, 120],
      [-150, 30], [-80, 2]],
  },
  {
    id: 'montreal', name: 'Montréal', country: 'Canada', length: 4361,
    cp: [[0, 0], [250, 0], [480, 0], [560, -30], [620, -90], [600, -160], [530, -200], [440, -230], [370, -210],
      [320, -260], [240, -270], [80, -280], [-100, -270], [-200, -250], [-250, -290], [-330, -300], [-600, -300],
      [-900, -290], [-1000, -270], [-1050, -310], [-1150, -320], [-1260, -300], [-1300, -230], [-1260, -150],
      [-1160, -120], [-900, -110], [-600, -100], [-350, -95], [-260, -70], [-220, -20], [-150, 0], [-70, 0]],
  },
  {
    id: 'redbullring', name: 'Red Bull Ring', country: 'Austria', length: 4318,
    turtle: [['S', 300], ['T', 90, 40], ['S', 650], ['T', 130, 35], ['S', 550], ['T', 60, 60], ['S', 150], ['T', -60, 80],
      ['S', 120], ['T', -80, 70], ['S', 150], ['T', 90, 60], ['S', 120], ['T', 60, 70], ['S', 300], ['T', 50, 90],
      ['S', 100], ['T', 50, 60], ['S', 300]],
  },
  {
    id: 'interlagos', name: 'Interlagos', country: 'Brazil', length: 4309,
    turtle: [['S', 300], ['T', -70, 40], ['T', 50, 50], ['T', -100, 120], ['S', 700], ['T', -90, 70], ['S', 200],
      ['T', 60, 80], ['T', 60, 70], ['S', 150], ['T', -100, 40], ['S', 100], ['T', 120, 25], ['S', 150], ['T', -120, 70],
      ['S', 150], ['T', -110, 50], ['S', 300], ['T', -60, 200], ['S', 400]],
  },
];

// Turtle → closed polyline (closing error spread along the lap) → control points every ~25 m
function turtleEnd(segs: Seg[]) {
  let x = 0, z = 0, h = 0;
  const dirs: number[] = [];
  for (const sg of segs) {
    if (sg[0] === 'S') { dirs.push(h); x += Math.cos(h) * sg[1]; z += Math.sin(h) * sg[1]; }
    else {
      const ang = (sg[1] * Math.PI) / 180, r = sg[2];
      const sgn = Math.sign(ang);
      // exact arc end
      const cxr = x - Math.sin(h) * r * sgn, czr = z + Math.cos(h) * r * sgn;
      h += ang;
      x = cxr + Math.sin(h) * r * sgn; z = czr - Math.cos(h) * r * sgn;
      dirs.push(NaN);
    }
  }
  return { x, z, dirs };
}

// Close the loop exactly: adjust the lengths of the two longest, most perpendicular straights.
function closeTurtle(segs: Seg[]): Seg[] {
  const out = segs.map((s) => [...s] as Seg);
  const { x, z, dirs } = turtleEnd(out);
  const straights = out.map((s, i) => ({ i, len: s[0] === 'S' ? s[1] : 0, h: dirs[i] })).filter((s) => s.len > 0);
  let best: [number, number] | null = null, bestScore = -1;
  for (const a of straights) for (const b of straights) {
    if (a.i >= b.i) continue;
    const cross = Math.abs(Math.sin(b.h - a.h));
    const score = cross * Math.min(a.len, b.len);
    if (score > bestScore) { bestScore = score; best = [a.i, b.i]; }
  }
  if (!best) return out;
  const [i1, i2] = best;
  const d1 = [Math.cos(dirs[i1]), Math.sin(dirs[i1])], d2 = [Math.cos(dirs[i2]), Math.sin(dirs[i2])];
  const det = d1[0] * d2[1] - d1[1] * d2[0];
  const a = (-x * d2[1] + z * d2[0]) / det;
  const b = (-z * d1[0] + x * d1[1]) / det;
  (out[i1] as ['S', number])[1] = Math.max(40, (out[i1][1] as number) + a);
  (out[i2] as ['S', number])[1] = Math.max(40, (out[i2][1] as number) + b);
  return out;
}

function turtleToCP(segs0: Seg[]): [number, number][] {
  const segs = closeTurtle(segs0);
  const pts: [number, number][] = [[0, 0]];
  let x = 0, z = 0, h = 0;
  const ds = 2;
  for (const sg of segs) {
    if (sg[0] === 'S') {
      for (let d = ds; d <= sg[1]; d += ds) { x += Math.cos(h) * ds; z += Math.sin(h) * ds; pts.push([x, z]); }
    } else {
      const ang = (sg[1] * Math.PI) / 180, r = sg[2];
      const len = Math.abs(ang) * r;
      const n = Math.max(1, Math.round(len / ds));
      for (let k = 0; k < n; k++) { h += ang / n; x += Math.cos(h) * (len / n); z += Math.sin(h) * (len / n); pts.push([x, z]); }
    }
  }
  const ex = x, ez = z, N = pts.length - 1;
  const closed = pts.slice(0, N).map(([px, pz], i) => [px - (ex * i) / N, pz - (ez * i) / N] as [number, number]);
  const cp: [number, number][] = [];
  let acc = 0;
  for (let i = 0; i < closed.length; i++) {
    if (i > 0) acc += Math.hypot(closed[i][0] - closed[i - 1][0], closed[i][1] - closed[i - 1][1]);
    if (i === 0 || acc >= 24) { cp.push(closed[i]); acc = 0; }
  }
  return cp;
}

export interface TrackData {
  def: TrackDef;
  wall: number;
  n: number;
  length: number;
  px: Float32Array; pz: Float32Array; // centre
  tx: Float32Array; tz: Float32Array; // unit tangent
  k: Float32Array; // signed curvature (+ = right turn)
  kerbL: Uint8Array; kerbR: Uint8Array; // kerb present on left / right edge
  runoff: Uint8Array; // 1 = gravel trap region (corner), 0 = grass
  brakeBoards: { i: number; dist: number; side: number }[];
  startIndex: number;
  sectors: number[]; // sample indices of sector lines (S1 end, S2 end)
}

function catmull(p0: number[], p1: number[], p2: number[], p3: number[], t: number): [number, number] {
  // centripetal Catmull-Rom (alpha 0.5)
  const d = (a: number[], b: number[]) => Math.max(1e-4, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const out: [number, number] = [0, 0];
  for (let c = 0; c < 2; c++) {
    const A1 = ((t1 - tt) / (t1 - t0)) * p0[c] + ((tt - t0) / (t1 - t0)) * p1[c];
    const A2 = ((t2 - tt) / (t2 - t1)) * p1[c] + ((tt - t1) / (t2 - t1)) * p2[c];
    const A3 = ((t3 - tt) / (t3 - t2)) * p2[c] + ((tt - t2) / (t3 - t2)) * p3[c];
    const B1 = ((t2 - tt) / (t2 - t0)) * A1 + ((tt - t0) / (t2 - t0)) * A2;
    const B2 = ((t3 - tt) / (t3 - t1)) * A2 + ((tt - t1) / (t3 - t1)) * A3;
    out[c] = ((t2 - tt) / (t2 - t1)) * B1 + ((tt - t1) / (t2 - t1)) * B2;
  }
  return out;
}

export function buildTrack(def: TrackDef = TRACKS[0]): TrackData {
  let CP = def.cp ?? turtleToCP(def.turtle!);
  // scale to the real lap length
  {
    let L = 0;
    for (let i = 0; i < CP.length; i++) { const a = CP[i], b = CP[(i + 1) % CP.length]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    const k = def.length / L;
    CP = CP.map(([x, z]) => [x * k, z * k]);
  }
  // dense sampling
  const dense: [number, number][] = [];
  const N = CP.length;
  const SUB = 400;
  for (let i = 0; i < N; i++) {
    const p0 = CP[(i - 1 + N) % N], p1 = CP[i], p2 = CP[(i + 1) % N], p3 = CP[(i + 2) % N];
    for (let s = 0; s < SUB; s++) dense.push(catmull(p0, p1, p2, p3, s / SUB));
  }
  // cumulative length
  const cum = new Float64Array(dense.length + 1);
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cum[dense.length];
  const n = Math.floor(total / STEP);
  const length = n * STEP;
  const px = new Float32Array(n), pz = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * total;
    while (cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
    const a = dense[j], b = dense[(j + 1) % dense.length];
    px[i] = a[0] + (b[0] - a[0]) * f;
    pz[i] = a[1] + (b[1] - a[1]) * f;
  }
  const tx = new Float32Array(n), tz = new Float32Array(n), k = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const dx = px[b] - px[a], dz = pz[b] - pz[a];
    const l = Math.hypot(dx, dz);
    tx[i] = dx / l; tz[i] = dz / l;
  }
  for (let i = 0; i < n; i++) {
    // curvature over a ±3 sample window, smoothed
    const a = (i - 3 + n) % n, b = (i + 3) % n;
    const ang1 = Math.atan2(tz[a], tx[a]), ang2 = Math.atan2(tz[b], tx[b]);
    let d = ang2 - ang1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    k[i] = d / (6 * STEP);
  }
  const ks = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let o = -4; o <= 4; o++) s += k[(i + o + n) % n];
    ks[i] = s / 9;
  }
  // kerbs: inside of corners, plus outside on exits, where curvature is meaningful
  const kerbL = new Uint8Array(n), kerbR = new Uint8Array(n), runoff = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = ks[i];
    if (Math.abs(c) > 1 / 320) {
      // right turn (c>0): inside is right edge
      if (c > 0) kerbR[i] = 1; else kerbL[i] = 1;
      for (let o = 0; o < 18; o++) {
        const ii = (i + o) % n;
        if (c > 0) kerbL[ii] = 1; else kerbR[ii] = 1;
      }
      for (let o = -40; o < 40; o++) runoff[(i + o + n) % n] = 1;
    }
  }
  // braking boards: before corners following long low-curvature stretches
  const brakeBoards: { i: number; dist: number; side: number }[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ks[(i - 1 + n) % n];
    if (Math.abs(ks[i]) > 1 / 150 && Math.abs(prev) <= 1 / 150) {
      let mx = 0;
      for (let o = 25; o < 150; o++) mx = Math.max(mx, Math.abs(ks[(i - o + n) % n]));
      if (mx < 1 / 300) {
        const side = ks[i] > 0 ? -1 : 1; // boards on the outside of the corner
        for (const dist of [100, 200, 300]) brakeBoards.push({ i: (i - Math.round(dist / STEP) + n) % n, dist, side });
      }
    }
  }
  // wall distance: keep barriers from crossing neighbouring parts of the track
  let minSep = 1e9;
  for (let i = 0; i < n; i += 3) for (let j = i + 40; j < n; j += 3) {
    if (n - (j - i) < 40) continue;
    const d = Math.hypot(px[i] - px[j], pz[i] - pz[j]);
    if (d < minSep) minSep = d;
  }
  const wall = Math.max(13, Math.min(WALL_DIST, minSep / 2 - 3));
  return {
    def, wall,
    n, length, px, pz, tx, tz, k: ks, kerbL, kerbR, runoff, brakeBoards,
    startIndex: 0,
    sectors: [Math.floor(n * 0.33), Math.floor(n * 0.68)],
  };
}

export interface TrackQuery { i: number; d: number; s: number }

// Nearest centreline sample to (x,z). `hint` = previous index for local search.
export function queryTrack(t: TrackData, x: number, z: number, hint: number): TrackQuery {
  let best = hint, bd = Infinity;
  const search = (from: number, count: number) => {
    for (let o = 0; o < count; o++) {
      const i = (from + o + t.n) % t.n;
      const dx = x - t.px[i], dz = z - t.pz[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = i; }
    }
  };
  search(hint - 40, 81);
  if (bd > 60 * 60) search(0, t.n);
  const i = best;
  const dx = x - t.px[i], dz = z - t.pz[i];
  // right normal = (-tz, tx)
  const d = dx * -t.tz[i] + dz * t.tx[i];
  const along = dx * t.tx[i] + dz * t.tz[i];
  return { i, d, s: i * STEP + along };
}
