# F1 Wheel — steering, engine & racecraft simulator

A fan-made F1 steering-wheel simulator. It has a working wheel (buttons, rotaries, paddles, LEDs and dash pages), engine start and stop with sound, a 2026-style hybrid power unit, a tyre monitor, and an F1-TV-style timing tower. You race up to 21 CPU drivers at a difficulty you choose.
Runs as a single offline HTML file (PWA), so you can add it to an iPad home screen.

> Personal, non-commercial fan project. It is not affiliated with Formula 1, the FIA or any team. Keep the repo **private** because it includes the Formula1 fonts.

## Play on iPad (GitHub Pages)
1. Create a **private** GitHub repo and upload everything in this folder.
2. Settings → Pages → Source: **GitHub Actions**. The included workflow builds and deploys the site.
   (Or set Source to "Deploy from branch / root": the prebuilt `index.html` works as it is.)
3. Open the Pages URL in Safari → Share → **Add to Home Screen** → launch it in landscape.

Local dev: `npm install`, then `npm run dev`. To build: `npm run release` (writes `index.html`).

## How to drive
Ignition: **START** once. Fire the engine: **START** again (cranks). Shift into 1st with the **+ paddle**. Lights out → go.
To stop the engine, hold START for 1 s. To switch the ignition off, hold it again.

| Action | Keyboard | EvoFox One S / XInput | Touch |
|---|---|---|---|
| Steer | A/D or ←/→ | Left stick | Drag the wheel / tilt |
| Throttle / Brake | W / S | RT / LT (analog) | Right / left pedal (analog drag) |
| Upshift / Downshift | E / Q | RB / LB | + / − paddles |
| Start / Stop engine | I or Enter (hold to stop) | R3 (hold to stop) | START button |
| Overtake (OT) | Space | A | OT |
| X-Mode (active aero) | F | X | X |
| Pit limiter | L | B | PL |
| Neutral | N | L3 | N |
| Radio / Box | R / B | Y / Home | RADIO / BOX |
| MULTI rotary ◀▶ | [ ] | D-pad ◀▶ | tap rotary halves |
| Value −1 / +1 / +10 | − / = / Shift+= | D-pad ▼ / ▲ | −1 / +1 / +10 |
| Brake balance | 1 / 2 | Right stick ◀▶ | BB− / BB+ |
| STRAT / RECH | 3-4 / 5-6 | Right stick ▲▼ | rotaries |
| ENTRY / HI SPD / EB / BMIG | 7-8 / 9-0 / , . / ; ' | MULTI menu | thumbwheels / gold knobs |
| Dash page | Tab | View | — |
| Pause / Recover | Esc / Backspace | Menu | ❚❚ |

You can rebind the gamepad in **Controls**. Difficulty runs from Rookie to Legend. CPU pace, tyre wear, blocking and slipstream all react to how cleanly you drive.
Circuits: Circuit Veloce (original), Monza, Bahrain, Montréal, Red Bull Ring, Interlagos (simplified layouts).
