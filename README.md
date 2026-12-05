# Reef Pass (v1)

A physics-first surfing game in the browser. A left-hand reef pass off a small island: pick a wave from the set, get planked into position, paddle in, and carve to the channel.

**Play:** open `index.html` (self-contained; loads three.js r128 from cdnjs). GitHub Pages serves it from the repo root.

## Controls
- Lineup: `↑`/`↓` pick a wave, `Space` go, `←`/`→` takeoff spot, hold `T` to fast-forward a lull
- Riding: `←`/`→` lean onto a rail, `↑` weight forward (trim), `↓` weight back (pivot/stall)
- `C` camera (follow / channel / drone / beach), `G` stance, `O` auto pop-up, `[` `]` pixel size, `H` physics notes, `P` pause

## How it works
- **Waves** (`src/physics.js`): linear dispersion, crest lines advanced with an eikonal (Huygens) solver so they refract around the reef, energy flux conserved along the crest (shoaling + focusing), depth-limited breaking with an Iribarren-number breaker type, bore decay, and sets of 4-7 waves with lulls.
- **Surfer** (`src/physics.js`): planing board on the moving surface with gravity, orbital water flow, planing drag, fin/rail grip, carve radius, and rider lean as a damped spring (the heavy feel), plus balance.
- **Rendering** (`src/render.js`): low-res pixel WebGL, throwing-lip curtain, particle whitewater, foam field.
- **Game** (`src/game.js`): avatar pose, cameras, wave choice, paddle-in, pop-up, wipeout rules, turn scoring, HUD.

## Build
Edit files in `src/`, then run `python3 build.py` to regenerate `index.html`. `python3 build.py dev` writes `dev.html`, which loads the sources separately.

`tests/` holds offline Node checks (`sweep4.js` break timing, `ride_test.js` autopilot ride) and a Playwright driver (`play.js`).
