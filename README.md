# Reef Pass (v10)

A physics-first surfing game in the browser. A left-hand reef pass off a small island: pick a wave from the set, get planked into position, paddle in, and carve to the channel.

**Play:** open `index.html` (self-contained; loads three.js r128 from cdnjs). GitHub Pages serves it from the repo root.

## Controls
- Lineup: `↑`/`↓` pick a wave, `Space` go, `←`/`→` takeoff spot, hold `T` to fast-forward a lull
- Paddling: `←`/`→` angle the takeoff, hold `Space` to paddle hard (pops you up once the wave has you if auto pop-up is off)
- Riding: arrows = where you want to go on the screen. The camera rides with the wave, so `→` trims down the line, `↓` drops to the bottom, `↑` drives up the face. The rider rolls onto the rail that turns the board that way. Hold `Space` to drive (knees bent: more grip, tighter rail, speed out of loaded turns)
- `C` camera (wave face / chase / channel / drone / beach), `G` stance, `O` auto pop-up, `[` `]` pixel size, `H` physics notes, `P` pause

## How it works
- **Waves** (`src/physics.js`): linear dispersion, crest lines advanced with an eikonal (Huygens) solver so they refract around the reef, energy flux conserved along the crest (shoaling + focusing), depth-limited breaking with an Iribarren-number breaker type, bore decay, and sets of 4-7 waves with lulls.
- **Surfer** (`src/physics.js`): planing board on the moving surface with gravity, orbital water flow, planing drag, fin/rail grip, rider lean as a damped spring (the heavy feel), coordinated carving (turn radius = v² / g tan(lean), never tighter than the rail's own curve), skid when the fins let go, plus balance.
- **Rendering** (`src/render.js`): low-res pixel WebGL; wave faces shaded by height on the face (dark base, translucent lit band under the crest), a breaking-crest mesh (back, top, throwing lip, barrel ceiling and hollow face as one swept cross-section), a solid rolling whitewater wall mesh per breaking column with spray particles on top, foam field.
- **Game** (`src/game.js`): avatar pose, cameras, wave choice, paddle-in, pop-up, wipeout rules, turn scoring, HUD.

## Build
Edit files in `src/`, then run `python3 build.py` to regenerate `index.html`. `python3 build.py dev` writes `dev.html`, which loads the sources separately.

`tests/` holds offline Node checks (`sweep4.js` break timing, `ride_test.js` autopilot ride) and a Playwright driver (`play.js`).

## Versions
- **v10**: elbows bend the right way (back, out and down); the arms follow the turn (lead hand reaches into it, back arm swings the other way, both lift as the rail loads) without affecting balance; the barrel grows out of the open face as one wave: the lip throw is limited to grow over ~8 m along the crest from the unbroken shoulder (a tapered mouth instead of a cut), and the lit face glow carries on into the pitching section.
- **v9**: board-relative controls: Left/Right roll onto that rail and turn the board to its own left/right while held; Up paddles (prone) or puts weight forward to nose down (a little more speed); Down puts weight on the tail to stall for the barrel. The lip now starts thin, flies out nearly level and only then falls (ballistic), landing after ~1.7 lip-fall times instead of 1. New key tests use the board-relative keys (`keys=2|3`, `hold=up|down`).
- **v8**: Up/Down now carve: the rider rolls onto the rail that turns up (or down) the face and keeps turning while the key is held, through a top turn into a re-entry or cutback (no heading limit; the physics sets the radius and the speed cost); Left/Right still trim. The lip throws about 1.6 wave heights out; the barrel keeps rolling over its own whitewater the whole way down the broken section, narrowing slowly like a funnel, with the foam rolling inside it and spilling out of the mouth. The broken wave holds more height while the barrel rolls. Fixes a v7 bug that left the lip unshaded (dark slab); the barrel ceiling is lit through the lip.
- **v7**: the face carries on up into the lip as an oval (about 58° just under the lip, narrowing to ~1.6 wave heights wide as it goes hollow) instead of bending where it pitches; the lip fades in as the face steepens; the barrel stays open about twice as long (to 4.6x the lip-fall time) and the wave keeps its height while the tube is open, so the tube runs a long way down the line; as it collapses, a tall rolling whitewater wall of tumbling foam clumps swallows it and keeps rolling for several seconds; sets ~18% bigger and the rider ~7% smaller.
- **v6**: the wave face keeps a curved, concave profile through and after the break instead of standing up into a vertical wall: steep just under the lip, easing to a gentle slope at the bottom; the lip throws about 1.3 wave heights forward for an oval barrel that is wider than it is tall; tube interior shades gradually from the face into the dark ceiling; the face catches the sky where it flattens and darkens where it stands up, so the curve reads on screen; no step in the water where breaking meets unbroken sections. New closed-loop key playtest (`keys=2`).
- **v5**: water surface continuous across reef columns and through each column's break (fixes the rider popping up near the curl); only the face under the lip is rideable once a section breaks; rider 10% smaller and sets ~12% bigger; crouch into turns; board built from a real 6'0" x 19.25" x 2 7/16" thruster spec with three fins; rounder curling lip with an oval barrel mouth, low landing spray, foamball in the tube, whitewater builds later behind the barrel; fine rail spray.
- **v4**: breaking section rebuilt. The crest and lip are one cross-section swept along the crest: the lip throws forward and falls in an arc onto the flat in front of the wave, leaving an open, dark tube that peels down the reef; whitewater only builds once the lip lands (it used to explode at 1.6x wave height right at the curl); tube time counts while the barrel is still open after the lip lands.
- **v3**: the ocean fast-forwards after you pick a wave (no long wait); new domed board with no ridge; rider weight shift (body mass sprung over the feet, knees drive onto the rail); bigger sets (10-13 ft) on a deeper reef platform so they still peel; lip throws further for more open barrels; boards plane once the face lifts them, so big waves are catchable.
- **v2**: paddle stroke fixed (hand pulls nose-to-tail underwater, recovers through the air), new pop-up and crouched stance with the body upright over a laid-over rail; wave-relative steering and a low face-on camera; coordinated-turn carving; solid whitewater wall instead of particle clouds; steeper faces before breaking; bigger sets (8-10 ft).
- **v1**: first playable.
