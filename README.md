# Ink Duel

Badminton in the browser, drawn like a sumi-e painting. Two duelists on a temple rooftop, built with three.js and WebGPU (WebGL2 fallback).

![Ink Duel gameplay](docs/screenshot.jpg)

You play against a bot. Online 2-player is not built yet; see the [multiplayer plan](docs/multiplayer-plan.md).

## Run it

Needs Node 22 or newer.

```sh
npm install
npm run dev
```

Open the printed URL. The character studio is at `/studio.html`.

## Controls

| Action | Keyboard | Mouse / touch |
|---|---|---|
| Move | WASD or arrows | left-side stick (touch) |
| Dash | Shift | Dash button |
| Clear | J or Space | left click / Clear |
| Smash | K | right click / Smash |
| Drop | L | middle click / Drop |

Hold a direction as you hit to aim. Press when the closing circle turns red for a perfect hit. First to 7.

## Features

- Shuttle flight with air drag, smashes, drops, dives and timing grades
- Racket swings solved with inverse kinematics so the strings meet the shuttle
- Ink shading, brush outlines and a painted landscape, all generated in code
- Characters built by a Blender script from a CC0 rig
- Synthesised sound, no audio files

## Test

```sh
npm test                        # game rules and shot physics
npm run build && npm run e2e    # browser checks, needs Google Chrome
```

URL flags: `?auto=1` bot vs bot, `?seed=7` repeatable match, `?webgl=1` force WebGL2.

## Layout

| Path | What is in it |
|---|---|
| `src/core` | rules, shuttle physics, bot (no DOM or three.js) |
| `src/anim` | character loading, blending, swing IK |
| `src/render` | ink shader, outlines, scenery, effects |
| `src/game` | loop, input, sound |
| `src/studio` | character studio |
| `tools/blender` | character builder (`npm run assets`, needs Blender in /Applications) |
| `docs/design.md` | design decisions and next steps |

## Credits

The character rig and motion clips come from the [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) by Quaternius, [CC0](assets-src/UAL1-LICENSE.txt).
