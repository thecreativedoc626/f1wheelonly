import './style.css';
import wideUrl from './F1-Wide.ttf?url';
import boldUrl from './F1-Bold.ttf?url';
import regUrl from './F1-Regular.ttf?url';
import { Input, Action, DriveState } from './input';
import { UI, $ } from './ui';
import { AudioEngine } from './audio';
import { Wheel, MULTI } from './wheel';
import { drawDash, DashState, fmt } from './dash';
import { drawGuide, MiniMap } from './guide';
import { TRACKS } from './track';
import { buildCircuit, Car, Circuit, Race, STRAT, RECH, LIMIT, Compound, COMPOUNDS, CarEvent, RaceEvent } from './sim';
import { teamById, Team } from './teams';

async function loadFonts() {
  const list: [string, string][] = [['F1Wide', wideUrl], ['F1Bold', boldUrl], ['F1Regular', regUrl]];
  await Promise.all(list.map(async ([n, u]) => {
    try { const f = new FontFace(n, `url(${u})`); await f.load(); document.fonts.add(f); } catch { /* fall back to system font */ }
  }));
}

const STEP_DT = 1 / 120;

(async function boot() {
  await loadFonts();
  const input = new Input();
  const ui = new UI(input);
  const audio = new AudioEngine();
  let S = ui.s;

  // ------------------------------------------------------------ state
  let team: Team = teamById(S.team);
  const circuits = new Map<string, Circuit>();
  const getCircuit = (id: string) => {
    if (!circuits.has(id)) circuits.set(id, buildCircuit(TRACKS.find((t) => t.id === id) ?? TRACKS[0]));
    return circuits.get(id)!;
  };
  let circuit = getCircuit(S.track);
  let car = new Car(circuit);
  let race: Race | null = null;
  let phase: 'menu' | 'drive' | 'paused' | 'results' = 'menu';
  let ignition = false, bootT = 0, holdT = 0, holdArmed = false, ignHold = 0;
  let page = 0, multiIdx = 0, bright = 1, pitCmp: Compound = 'H';
  let popup: DashState['popup'] = null, warn: DashState['warn'] = null;
  let lightsN = 0, greenT = 0, yellowT = 0, purpleT = 0, finishT = -1, lastTowerT = 0, lastTyreT = 0, lastPassT = 0, limiterT = 0;
  let wheelSteer: number | null = null, touchSteer = 0;
  let drive: DriveState = { throttle: 0, brake: 0, steer: 0, clutch: false, speedSensitive: true };
  let clutchTouch = false;
  let prevEngine = car.engine;
  let lastRadio = 0;

  // ------------------------------------------------------------ wheel
  const wheel = new Wheel($('wheelhost'), {
    action: (a) => input.fire(a),
    rotary: (id, dir) => rotary(id, dir),
    startHeld: (h) => { input.touch.startHeld = h; },
    clutch: (h) => { clutchTouch = h; input.touch.clutch = h; },
    steer: (v) => { wheelSteer = v; if (v !== null) { input.touch.active = true; input.lastSource = 'touch'; } },
  });
  wheel.setTeam(team.name, team.ui);
  const guide = $<HTMLCanvasElement>('guide');
  const minimap = new MiniMap($<HTMLCanvasElement>('map'));
  minimap.build(circuit);

  function resize() {
    const c = $('center').getBoundingClientRect();
    const showGuide = S.guide !== 'off';
    const gh = showGuide ? Math.round(Math.min(c.height * (S.guide === 'line' ? 0.08 : 0.3), c.width * 0.36)) : 0;
    $('guidewrap').style.height = `${gh}px`;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    guide.width = Math.max(10, Math.round(c.width * dpr)); guide.height = Math.max(10, Math.round(gh * dpr));
    const mh = $('msgbar').getBoundingClientRect().height;
    const avail = c.height - gh - mh - 4;
    const w = Math.min(c.width, (avail * 1000) / 640);
    wheel.root.style.width = `${Math.max(200, w)}px`;
  }
  addEventListener('resize', resize);
  new ResizeObserver(resize).observe($('center'));
  resize();

  // ------------------------------------------------------------ helpers
  const pop = (title: string, value: string, color?: string) => { popup = { title, value, color, t: 1.3 }; };
  const warnMsg = (text: string, color = '#ffb31a', t = 2.2) => { warn = { text, color, t }; };
  const say = (text: string) => {
    ui.radio(text);
    audio.radio();
    if (S.voice && 'speechSynthesis' in window) {
      try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.08; u.pitch = 0.92; u.volume = Math.min(1, S.volume + 0.1); setTimeout(() => speechSynthesis.speak(u), 250); } catch { /* ignore */ }
    }
  };
  const clampI = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

  function multiValue(key: string): string {
    switch (key) {
      case 'BBAL': return car.bb.toFixed(1); case 'BMIG': return String(car.bmig); case 'EB': return String(car.eb);
      case 'ENTRY': return String(car.entry); case 'MID': return String(car.mid); case 'HISPD': return String(car.hispd);
      case 'TYRE': return COMPOUNDS[pitCmp].name; case 'DASH': return ['RACE', 'LAP', 'TYRES', 'ENERGY', 'SETUP'][page];
      case 'BRT': return String(Math.round(bright * 10)); case 'VOL': return String(Math.round(S.volume * 10));
    }
    return '';
  }
  function adjust(key: string, d: number) {
    const wrap = (v: number, a: number, b: number) => (v > b ? a + ((v - a) % (b - a + 1)) : v < a ? b : v);
    switch (key) {
      case 'BBAL': car.bb = clampI(Math.round((car.bb + d * 0.5) * 2) / 2, 50, 65); break;
      case 'BMIG': car.bmig = wrap(car.bmig + d, 0, 6); wheel.setSmall('bmig', car.bmig, 6); break;
      case 'EB': car.eb = wrap(car.eb + d, 1, 11); wheel.setSmall('eb', car.eb, 11); break;
      case 'ENTRY': car.entry = wrap(car.entry + d, 1, 11); wheel.setThumb('entry', car.entry); break;
      case 'MID': car.mid = wrap(car.mid + d, 1, 11); break;
      case 'HISPD': car.hispd = wrap(car.hispd + d, 1, 11); wheel.setThumb('hispd', car.hispd); break;
      case 'TYRE': { const l: Compound[] = ['S', 'M', 'H']; pitCmp = l[(l.indexOf(pitCmp) + (d > 0 ? 1 : 2)) % 3]; if (race) race.setup.pitCompound = pitCmp; break; }
      case 'DASH': page = (page + (d > 0 ? 1 : 4)) % 5; break;
      case 'BRT': bright = clampI(bright + d * 0.1, 0.2, 1); break;
      case 'VOL': S.volume = clampI(Math.round((S.volume + d * 0.1) * 10) / 10, 0, 1); audio.setVolume(S.volume); ui.save(); break;
    }
    pop(key, multiValue(key), '#a24bff');
    audio.detent();
  }
  function rotary(id: string, dir: number) {
    audio.detent();
    switch (id) {
      case 'strat': car.strat = clampI(car.strat + dir, 0, STRAT.length - 1); wheel.setKnob('strat', car.strat); pop('STRAT', `${car.strat + 1} ${STRAT[car.strat].name}`, '#ffd400'); break;
      case 'rech': car.rech = clampI(car.rech + dir, 0, RECH.length - 1); wheel.setKnob('rech', car.rech); pop('RECHARGE', RECH[car.rech].name, '#17d3b5'); break;
      case 'multi': multiIdx = (multiIdx + dir + MULTI.length) % MULTI.length; wheel.setKnob('multi', multiIdx); pop('MULTI', `${MULTI[multiIdx]} ${multiValue(MULTI[multiIdx])}`, '#a24bff'); break;
      case 'eb': adjust('EB', dir); break;
      case 'bmig': adjust('BMIG', dir); break;
      case 'entry': adjust('ENTRY', dir); break;
      case 'hispd': adjust('HISPD', dir); break;
    }
  }
  function syncControls() {
    wheel.setKnob('strat', car.strat); wheel.setKnob('rech', car.rech); wheel.setKnob('multi', multiIdx);
    wheel.setSmall('eb', car.eb, 11); wheel.setSmall('bmig', car.bmig, 6); wheel.setThumb('entry', car.entry); wheel.setThumb('hispd', car.hispd);
  }

  // ------------------------------------------------------------ session
  function startSession() {
    S = ui.s;
    team = teamById(S.team);
    circuit = getCircuit(S.track);
    car = new Car(circuit);
    car.assists = { line: S.line, abs: S.abs, tc: S.tc, autoGear: S.autoGear, autoAero: S.autoAero };
    pitCmp = S.compound === 'H' ? 'M' : 'H';
    race = new Race(circuit, car, { laps: S.laps, difficulty: S.difficulty, gridPos: S.gridPos, mode: S.mode, startCompound: S.compound, pitCompound: pitCmp, tla: S.tla }, team);
    minimap.build(circuit);
    wheel.setTeam(team.name, team.ui);
    wheel.maxDeg = S.rot;
    document.documentElement.style.setProperty('--accent', team.ui);
    ignition = false; bootT = 0; page = 0; multiIdx = 0; popup = null; warn = null; lightsN = 0; finishT = -1; holdT = 0; ignHold = 0;
    prevEngine = car.engine;
    ui.lapLog = [];
    syncControls();
    ['menu', 'pause', 'results', 'controls', 'settings'].forEach((id) => ui.hide(id));
    phase = 'drive';
    audio.init(team.engine).then(() => { audio.setVolume(S.volume); audio.resume(); audio.unlock(); });
    audio.unlock();
    if (S.touchSteer === 'tilt') ui.requestTilt();
    const src = input.lastSource;
    ui.hint(src === 'gamepad' ? '<kbd>R3</kbd> ignition · <kbd>R3</kbd> again: fire engine · <kbd>RB</kbd> 1st gear'
      : src === 'touch' || S.touch ? '<b>START</b> ignition · <b>START</b> again: fire engine · <b>+</b> paddle: 1st gear'
        : '<kbd>Enter</kbd> ignition · <kbd>Enter</kbd> again: fire engine · <kbd>E</kbd> 1st gear', 10);
    ui.renderTower(race);
    resize();
  }
  function quit() {
    phase = 'menu'; race = null; ignition = false; car.engine = 'off'; car.rpm = 0;
    ['pause', 'results', 'controls', 'settings'].forEach((id) => ui.hide(id));
    ui.show('menu'); ui.refreshMenu();
  }
  function pause() { if (phase !== 'drive') return; phase = 'paused'; ui.show('pause'); }
  function resume() { if (phase !== 'paused') return; phase = 'drive'; ui.hide('pause'); ui.hide('controls'); ui.hide('settings'); audio.resume(); }
  function recover() {
    car.y = circuit.yLine[car.idx]; car.psi = 0; car.v = Math.min(car.v, 15); car.dirt = 0;
    if (race && race.player) race.player.penalty += race.setup.mode === 'race' ? 0 : 0;
    warnMsg('CAR RECOVERED', '#ffd400'); resume();
  }
  ui.onStart = startSession; ui.onRestart = startSession; ui.onQuit = quit; ui.onResume = resume; ui.onRecover = recover;
  ui.onSettings = (s) => { S = s; audio.setVolume(s.volume); input.rumbleOn = s.rumble; input.deadzone = s.deadzone; input.steerSens = s.sens; wheel.maxDeg = s.rot; resize(); };
  ui.onSettings(S);

  // ------------------------------------------------------------ actions
  function handle(a: Action) {
    if (a === 'pause') { if (phase === 'drive') pause(); else if (phase === 'paused') resume(); return; }
    if (a === 'mute') { audio.setVolume(audio.volume > 0 ? 0 : S.volume); return; }
    if (phase !== 'drive' || !race) return;
    const P = race.player;
    wheel.press(a);
    switch (a) {
      case 'upshift': wheel.paddle('up'); car.shiftUp(); break;
      case 'downshift': wheel.paddle('down'); car.shiftDown(); break;
      case 'neutral': car.neutral(); audio.click(); break;
      case 'start':
        audio.click();
        if (!ignition) { ignition = true; bootT = 0; audio.ignition(true); holdArmed = false; ignHold = -0.6; }
        else if (bootT < 1.6) { /* still booting */ }
        else if (car.engine === 'off') car.startEngine();
        else if (car.engine === 'run') { holdArmed = true; holdT = 0; warnMsg('HOLD START TO STOP ENGINE', '#ff7a1a', 1.2); }
        break;
      case 'ot': car.activateOT(); audio.click(); break;
      case 'xmode': car.toggleX(); audio.click(); break;
      case 'pl': car.pitLimiter = !car.pitLimiter; pop('PIT LIMITER', car.pitLimiter ? 'ON' : 'OFF', '#f2d21b'); audio.beep(car.pitLimiter ? 2 : 1); break;
      case 'radio': engineerReport(); break;
      case 'box':
        if (race.setup.mode !== 'race') { warnMsg('NO PIT STOPS IN TIME TRIAL'); break; }
        P.boxReq = !P.boxReq; pop(P.boxReq ? 'BOX CONFIRMED' : 'BOX CANCELLED', P.boxReq ? COMPOUNDS[pitCmp].name : '—', '#fff');
        if (P.boxReq) say(`Copy. Box this lap, box this lap. ${COMPOUNDS[pitCmp].name.toLowerCase()} tyres ready. Pit limiter at the line.`);
        break;
      case 'drink': audio.drink(); pop('DRINK', '💧', '#3aa0ff'); break;
      case 'mark': pop('MARKER', fmt(race.t - P.lapStart), '#fff'); audio.beep(1, 1600); break;
      case 'ack': popup = null; warn = null; audio.click(); break;
      case 'plus1': adjust(MULTI[multiIdx], 1); break;
      case 'plus10': adjust(MULTI[multiIdx], MULTI[multiIdx] === 'BBAL' ? 10 : 3); break;
      case 'minus1': adjust(MULTI[multiIdx], -1); break;
      case 'multiPrev': rotary('multi', -1); break;
      case 'multiNext': rotary('multi', 1); break;
      case 'bbUp': adjust('BBAL', 1); break;
      case 'bbDown': adjust('BBAL', -1); break;
      case 'stratUp': rotary('strat', 1); break;
      case 'stratDown': rotary('strat', -1); break;
      case 'rechUp': rotary('rech', 1); break;
      case 'rechDown': rotary('rech', -1); break;
      case 'entryUp': adjust('ENTRY', 1); break;
      case 'entryDown': adjust('ENTRY', -1); break;
      case 'hispdUp': adjust('HISPD', 1); break;
      case 'hispdDown': adjust('HISPD', -1); break;
      case 'ebUp': adjust('EB', 1); break;
      case 'ebDown': adjust('EB', -1); break;
      case 'bmigUp': adjust('BMIG', 1); break;
      case 'bmigDown': adjust('BMIG', -1); break;
      case 'page': page = (page + 1) % 5; audio.click(); break;
      case 'recover': if (Math.abs(car.y) > 7.5 || car.v < 5) recover(); break;
    }
  }

  function engineerReport() {
    if (!race) return;
    const P = race.player;
    const order = [...race.entries].sort((a, b) => a.pos - b.pos);
    const ahead = order[P.pos - 2], behind = order[P.pos];
    const t = car.tyres;
    const fr = (t[0].surf + t[1].surf) / 2, rr = (t[2].surf + t[3].surf) / 2, wear = Math.max(...t.map((x) => x.wear));
    const opt = COMPOUNDS[car.compound].opt;
    const parts: string[] = [];
    if (race.setup.mode === 'race') {
      parts.push(`P${P.pos}.`);
      if (ahead) parts.push(`${ahead.tla} ahead, ${race.timeGap(ahead, P).toFixed(1)}.`);
      if (behind) parts.push(`${behind.tla} behind, ${race.timeGap(P, behind).toFixed(1)}.`);
    } else parts.push(P.bestLap ? `Best is ${fmt(P.bestLap)}.` : 'Push when ready.');
    if (fr > opt + 14) parts.push('Fronts are hot, manage the entries.');
    else if (rr > opt + 14) parts.push('Rears overheating, careful on traction.');
    else if (fr < opt - 20) parts.push('Tyres are cold, push to get temperature in.');
    else parts.push('Tyres in the window.');
    if (wear > 0.6) parts.push(`Wear is ${Math.round(wear * 100)} percent.`);
    if (car.soc < 0.15 * 4e6) parts.push('Battery low, recharge high.');
    if (car.damage > 0.2) parts.push('We see front wing damage.');
    say(parts.join(' '));
  }

  // ------------------------------------------------------------ events
  function carEvent(e: CarEvent) {
    switch (e.type) {
      case 'shift': audio.shift(e.up); input.rumble(0.25, 0.4, 50); break;
      case 'refuse': warnMsg(e.msg); audio.warn(); break;
      case 'impact': audio.impact(e.s); input.rumble(1, 1, 380); yellowT = 3; if (car.damage > 0.25) ui.banner('DAMAGE', `FRONT WING ${Math.round(car.damage * 100)}%`, 2.5, '#ff7a1a'); break;
      case 'antistall': warnMsg('ANTI-STALL · NEUTRAL', '#ff3b3b', 2.5); audio.warn(); break;
      case 'started': audio.starterOff(); audio.fire(); input.rumble(0.8, 0.5, 300); pop('ENGINE', 'RUNNING', '#22d36b'); break;
      case 'stopped': audio.shutdown(); pop('ENGINE', 'OFF', '#ff3b3b'); break;
      case 'msg': pop(e.msg, e.sub ?? '', '#1f7cff'); break;
      case 'trackLimit':
        if (!race) break;
        if (e.n <= 3) warnMsg(e.n === 3 ? 'TRACK LIMITS 3/3 · BLACK & WHITE FLAG' : `TRACK LIMITS ${e.n}/3`, '#fff');
        else if (race.setup.mode === 'race') { race.player.penalty += 5; ui.banner('5 SECOND PENALTY', 'TRACK LIMITS', 3, '#ff3b3b'); }
        break;
      case 'kerb': input.rumble(0.35, 0.2, 90); break;
      case 'xmode': pop('ACTIVE AERO', e.on ? 'X-MODE' : 'Z-MODE', '#19c95a'); audio.burst(0.15, 0.06, 1800, 2); break;
      case 'contact': break;
    }
  }
  function raceEvent(e: RaceEvent) {
    if (!race) return;
    switch (e.type) {
      case 'lights': lightsN = e.n; audio.startLight(); break;
      case 'go': lightsN = 0; greenT = 3; ui.hint('', 0.01); break;
      case 'jump': ui.banner('JUMP START', '5 SECOND TIME PENALTY', 3, '#ff3b3b'); break;
      case 'lap': {
        audio.lapChime(e.best);
        ui.lapLog.push(e.time);
        if (e.overallBest) purpleT = 3;
        ui.banner(`LAP ${e.lap}  ${fmt(e.time)}`, e.overallBest ? 'FASTEST LAP' : e.best ? 'PERSONAL BEST' : '', 2.6, e.overallBest ? '#b26bff' : e.best ? '#22d36b' : undefined);
        const key = `f1w.best.${circuit.t.def.id}`, prev = +(localStorage.getItem(key) || 0);
        if (!prev || e.time < prev) localStorage.setItem(key, String(e.time));
        if (race.setup.mode === 'race') {
          const left = race.setup.laps - e.lap;
          const wear = Math.max(...car.tyres.map((x) => x.wear));
          if (left === 1) say('Final lap. Final lap. Bring it home.');
          else if (wear > 0.62 && left > 2 && !race.player.boxReq && race.player.stops === 0) say(`Tyres are going off, ${Math.round(wear * 100)} percent. Box when ready, press BOX to confirm.`);
          else if (Math.random() < 0.35 && race.now() - lastRadio > 20) { lastRadio = race.now(); engineerReport(); }
        }
        break;
      }
      case 'pos':
        if (e.to < e.from) ui.banner(`P${e.to}`, `GAINED ${e.from - e.to} PLACE${e.from - e.to > 1 ? 'S' : ''}`, 1.6, '#22d36b');
        else ui.banner(`P${e.to}`, `LOST ${e.to - e.from} PLACE${e.to - e.from > 1 ? 'S' : ''}`, 1.6, '#ff3b3b');
        break;
      case 'finish': finishT = 5; break;
      case 'chequered': audio.chequered(); ui.banner('CHEQUERED FLAG', `P${race.player.pos}`, 4); say(race.player.pos === 1 ? 'Yes! Yes! You won the race! Unbelievable!' : race.player.pos <= 3 ? `That's P${race.player.pos}, podium! Great job.` : `P${race.player.pos}. Good effort, let's go again.`); break;
      case 'pitIn': if (!car.pitLimiter) { warnMsg('PIT LIMITER!', '#f2d21b', 2.5); audio.warn(); } ui.banner('PIT LANE', '80 KM/H', 1.8, '#f2d21b'); break;
      case 'pitStop': audio.wheelGuns(); ui.banner('PIT STOP', `${COMPOUNDS[e.compound].name} TYRES`, 2.4); say('Go go go! Release the limiter at the line.'); break;
      case 'pitOut': if (car.pitLimiter) warnMsg('PIT LIMITER ON', '#f2d21b'); break;
      case 'penalty': ui.banner(`${e.s} SECOND PENALTY`, e.why, 3, '#ff3b3b'); audio.warn(); break;
      case 'fastest': if (Math.random() < 0.5) ui.banner('FASTEST LAP', `${e.tla}  ${fmt(e.time)}`, 2.2, '#b26bff'); break;
      case 'passBy': if (race.now() - lastPassT > 0.9) { lastPassT = race.now(); audio.passBy(e.side, e.closing); } break;
      case 'contact': audio.impact(e.s * 0.7); input.rumble(0.9, 0.9, 260); ui.banner('CONTACT', '', 1.4, '#ff7a1a'); yellowT = 2; break;
      case 'radio': say(e.text); break;
      default: break;
    }
  }

  // ------------------------------------------------------------ LEDs
  function leds(now: number): string[] {
    const off: string[] = new Array(15).fill('');
    if (!ignition) return off;
    if (bootT < 1.3) { const k = Math.floor(bootT * 22) % 16; return off.map((_, i) => (i <= k ? (i < 5 ? '#22d36b' : i < 10 ? '#ff2020' : '#2f6bff') : '')); }
    if (race && race.phase === 'lights' && lightsN > 0) return off.map((_, i) => (Math.floor(i / 3) < lightsN ? '#ff1a1a' : ''));
    if (car.engine === 'crank') { const k = Math.floor(now / 60) % 15; return off.map((_, i) => (i === k || i === 14 - k ? '#ffb31a' : '')); }
    if (car.engine !== 'run') return off;
    if (car.pitLimiter) { const ph = Math.floor(now / 250) % 2; return off.map((_, i) => ((i % 2) === ph ? '#ff8a00' : '#2f6bff')); }
    const lo = 10300 - (8 - Math.max(1, car.gear)) * 40, hi = 12000;
    const n = Math.max(0, Math.min(15, Math.round(((car.rpm - lo) / (hi - lo)) * 15)));
    if (car.rpm >= 12050 && car.gear > 0) { const on = Math.floor(now / 70) % 2 === 0; return off.map(() => (on ? '#7a3cff' : '')); }
    return off.map((_, i) => (i < n ? (i < 5 ? '#22d36b' : i < 10 ? '#ff2020' : '#2f6bff') : ''));
  }

  // ------------------------------------------------------------ audio unlock
  const unlock = () => { audio.unlock(); };
  addEventListener('pointerup', unlock, { passive: true });
  addEventListener('touchend', unlock, { passive: true });
  addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) audio.resume(); else if (phase === 'drive') pause(); });

  // ------------------------------------------------------------ loop
  let last = performance.now(), acc = 0, frame = 0;
  $('loading').classList.add('hidden');
  function loop(now: number) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; frame++;
    S = ui.s;
    // steering sources for touch
    if (S.touchSteer === 'tilt' && S.touch) { touchSteer = ui.tilt; input.touch.active = true; }
    else if (wheelSteer !== null) touchSteer = wheelSteer;
    else touchSteer *= Math.exp(-dt * 7);
    input.touch.steer = touchSteer;
    input.touch.throttle = ui.touchState.thr; input.touch.brake = ui.touchState.brk; input.touch.clutch = clutchTouch;
    input.enabled = phase === 'drive' || phase === 'paused';
    drive = input.update(dt);
    for (const a of input.consume()) handle(a);
    ui.livePad();
    ui.tick(dt);

    if (phase === 'drive' && race) {
      if (ignition) bootT += dt;
      // START hold: stop the engine / switch ignition off
      if (input.startHeld) {
        if (holdArmed && car.engine === 'run') { holdT += dt; if (holdT > 1.0) { car.stopEngine(); holdArmed = false; } }
        else if (car.engine === 'off' && ignition && bootT > 1.6) { ignHold += dt; if (ignHold > 1.6) { ignition = false; audio.ignition(false); ignHold = -99; } }
      } else { holdT = 0; holdArmed = false; ignHold = 0; }
      // lights start once the engine is running
      if (race.phase === 'grid' && race.setup.mode === 'race' && car.engine === 'run' && !race.lightsArmed) { race.lightsArmed = true; race.lightsDelay = 3; ui.hint('Engine running · select 1st gear · lights sequence starting', 4); }
      if (race.lightsArmed && race.phase === 'grid') { race.lightsDelay -= dt; if (race.lightsDelay <= 0) race.startLights(); }

      acc += dt;
      while (acc >= STEP_DT) {
        const inp = { ...drive, clutch: drive.clutch };
        if (!ignition || car.engine !== 'run') inp.throttle = drive.throttle; // free rev not possible when off (handled in car)
        car.step(STEP_DT, inp);
        race.step(STEP_DT);
        // delta trace
        const P = race.player;
        if (P.lap > 0 && race.phase !== 'grid') {
          const lt = race.t - P.lapStart, i = Math.floor(car.s / 10);
          if (race.lapTrace[i] === undefined) race.lapTrace[i] = lt;
          race.delta = race.bestTrace && race.bestTrace[i] !== undefined ? lt - race.bestTrace[i] : NaN;
        }
        acc -= STEP_DT;
      }
      if (car.engine === 'crank' && prevEngine !== 'crank') audio.starterOn();
      if (car.engine !== 'crank' && prevEngine === 'crank' && car.engine !== 'run') audio.starterOff();
      prevEngine = car.engine;
      for (const e of car.events) carEvent(e);
      car.events.length = 0;
      for (const e of race.events) raceEvent(e);
      race.events.length = 0;
      if (car.pitLimiter && car.engine === 'run') { limiterT -= dt; if (limiterT <= 0) { limiterT = 1.2; audio.limiterTick(); } }
      if (finishT > 0) { finishT -= dt; if (finishT <= 0) { phase = 'results'; ui.showResults(race); } }
      // HUD lights
      $('lights').classList.toggle('hidden', !(race.phase === 'lights' && lightsN > 0));
      $('lights').querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < lightsN));
    }

    if (race) {
      // ---------- wheel ----------
      wheel.setAngle(phase === 'menu' ? 0 : drive.steer);
      wheel.setLeds(leds(now));
      greenT -= dt; yellowT -= dt; purpleT -= dt;
      const blink = Math.floor(now / 300) % 2 === 0;
      wheel.setFlags(
        greenT > 0 ? '#22d36b' : yellowT > 0 ? (blink ? '#ffd400' : '') : purpleT > 0 ? '#b26bff' : car.xmode ? '#19c95a' : circuit.xZone[car.idx] && !car.xmode && car.v > 33 && blink ? '#19c95a55' : '',
        greenT > 0 ? '#22d36b' : yellowT > 0 ? (blink ? '#ffd400' : '') : car.otActive ? '#1f7cff' : car.otAvail && blink ? '#1f7cff' : race.player.boxReq ? '#ffffff' : '',
      );
      wheel.setButtonLit('xmode', car.xmode); wheel.setButtonLit('ot', car.otActive); wheel.setButtonLit('pl', car.pitLimiter); wheel.setButtonLit('box', race.player.boxReq);
      if (popup) { popup.t -= dt; if (popup.t <= 0) popup = null; }
      if (warn) { warn.t -= dt; if (warn.t <= 0) warn = null; }
      if (frame % 2 === 0) {
        const P = race.player;
        const order = [...race.entries].sort((a, b) => a.pos - b.pos);
        const ahead = order[P.pos - 2], behind = order[P.pos];
        const remainingLaps = race.setup.laps - Math.max(0, P.lap - 1) - (P.lap > 0 ? (car.s / circuit.L) : 0);
        const perLap = 1.9 * (circuit.L / 5300) * STRAT[car.strat].fuel;
        drawDash(wheel.screen, {
          page, accent: team.screenAccent, t: now / 1000, bright, ignition, engine: car.engine, bootT,
          gear: car.gear, kmh: car.kmh, rpm: car.rpm, throttle: drive.throttle, brake: drive.brake,
          pos: P.pos, cars: race.entries.length, lap: P.lap, laps: race.setup.laps, mode: race.setup.mode,
          lapTime: P.lap > 0 && race.phase === 'race' ? race.t - P.lapStart : 0, last: P.lastLap, best: P.bestLap,
          delta: isFinite(race.delta) ? race.delta : null, sectors: race.sectorTimes, sectorColors: race.sectorColors,
          gapAhead: ahead ? race.timeGap(ahead, P) : null, gapBehind: behind ? race.timeGap(P, behind) : null,
          aheadTla: ahead?.tla ?? '', behindTla: behind?.tla ?? '',
          soc: car.soc / 4e6, ersP: car.ersP, deployLap: car.deployLap, harvestLap: car.harvestLap, fuel: car.fuel,
          fuelTarget: car.fuel / perLap - (race.setup.mode === 'race' ? remainingLaps : 0),
          strat: `${car.strat + 1} ${STRAT[car.strat].name}`, rech: RECH[car.rech].name, bb: car.bb, bmig: car.bmig, eb: car.eb, entry: car.entry, mid: car.mid, hispd: car.hispd,
          multiKey: MULTI[multiIdx], multiVal: multiValue(MULTI[multiIdx]), pitCmp,
          tyres: car.tyres, compound: car.compound, brakeT: car.brakeT,
          xmode: car.xmode, xAvail: !!circuit.xZone[car.idx], ot: car.otActive, otAvail: car.otAvail, pl: car.pitLimiter, box: P.boxReq, inPit: P.pit !== 'none',
          popup, warn, lights: race.phase === 'lights' ? lightsN : 0, damage: car.damage, limits: car.limitStrikes, penalty: P.penalty,
        });
      }
      // ---------- panels ----------
      if (S.guide !== 'off' && guide.height > 10) drawGuide(guide, circuit, car, race.entries, race.player, team.ui, S.guide === 'line' ? 'line' : 'full');
      if (S.side && frame % 2 === 0) minimap.draw(circuit, race.entries, car);
      if (now - lastTowerT > 300 && S.tower) { lastTowerT = now; ui.renderTower(race); }
      if (now - lastTyreT > 200 && S.side) {
        lastTyreT = now;
        ui.renderTyres(car.tyres, car.compound, car.brakeT);
        const P = race.player;
        $('tm-cur').textContent = P.lap > 0 && race.phase === 'race' ? fmt(race.t - P.lapStart, 1) : '0:00.0';
        $('tm-last').textContent = fmt(P.lastLap); $('tm-best').textContent = fmt(P.bestLap);
        const d = race.delta; const de = $('tm-delta');
        de.textContent = isFinite(d) ? `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}` : '—'; de.style.color = !isFinite(d) ? '' : d <= 0 ? '#22d36b' : '#ff3b3b';
      }
      ($('pi-t') as HTMLElement).style.height = `${drive.throttle * 100}%`;
      ($('pi-b') as HTMLElement).style.height = `${drive.brake * 100}%`;
      // ---------- audio ----------
      audio.update({
        rpm: car.rpm, throttle: car.engine === 'run' ? drive.throttle : 0, cut: car.rpm >= LIMIT || car.engine === 'stopping' || car.shiftCut > 0, speed: car.v, ers: car.ersP,
        slide: car.slide, lock: Math.max(car.lockF, car.lockR), wheelspin: car.spin, surface: car.surface, kerb: car.surface === 'kerb' ? 1 : 0,
        paused: phase !== 'drive',
      });
    } else {
      wheel.setAngle(Math.sin(now / 1600) * 0.06);
      wheel.setLeds(new Array(15).fill(''));
      drawDash(wheel.screen, idleDash(now));
    }
  }
  function idleDash(now: number): DashState {
    return {
      page: 0, accent: teamById(ui.s.team).screenAccent, t: now / 1000, bright: 1, ignition: false, engine: 'off', bootT: 0, gear: 0, kmh: 0, rpm: 0, throttle: 0, brake: 0,
      pos: 1, cars: 22, lap: 0, laps: 5, mode: 'race', lapTime: 0, last: null, best: null, delta: null, sectors: [null, null, null], sectorColors: ['', '', ''],
      gapAhead: null, gapBehind: null, aheadTla: '', behindTla: '', soc: 1, ersP: 0, deployLap: 0, harvestLap: 0, fuel: 0, fuelTarget: 0, strat: '', rech: '',
      bb: 57.5, bmig: 3, eb: 6, entry: 6, mid: 6, hispd: 6, multiKey: 'BBAL', multiVal: '', pitCmp: 'H', tyres: car.tyres, compound: 'M', brakeT: [0, 0],
      xmode: false, xAvail: false, ot: false, otAvail: false, pl: false, box: false, inPit: false, popup: null, warn: null, lights: 0, damage: 0, limits: 0, penalty: 0,
    };
  }
  requestAnimationFrame(loop);
  (window as unknown as Record<string, unknown>).__f1 = { get car() { return car; }, get race() { return race; }, input, audio, ui };
})();
