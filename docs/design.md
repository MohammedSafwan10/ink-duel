# Ink Duel: design and research notes

## Look (from the approved reference image)
- Black, white and grey washes on paper. Red is kept for timing cues (the closing circle and PERFECT).
- Brush outlines that vary in width, haze that fades distance into paper.
- Temple roof on the left, pagoda behind, pine on the right, plank deck, post-and-rail fence.

## Camera
Third person, behind and to the right of your duelist, looking across the net. It keeps your
racket side visible, leaves the shuttle's arc against the pale sky, and widens on tall screens.

## Feel
- A shot is pressed slightly early. The sim picks the contact point, the player lunges to it and
  the arm is solved so the strings meet the shuttle there.
- Smash: 75 ms hit stop, small shake and zoom.

## Tech
| Area | Choice | Why |
|---|---|---|
| Renderer | three.js `WebGPURenderer` + TSL | WebGPU, with automatic WebGL2 fallback from the same code |
| Character | Quaternius Universal Animation Library rig (CC0), dressed by a Blender script | proven weights and finger bones, reproducible with `npm run assets` |
| Locomotion | the library's clips, blended by velocity | |
| Racket swings | procedural two-bone IK | the library has no badminton clips, and IK can hit any contact point |
| Simulation | own fixed-step TypeScript in `src/core`, no DOM or three.js | testable, and can run on a server unchanged |

Sources: three.js TSL and WebGPU docs, https://quaternius.com/packs/universalanimationlibrary.html,
https://docs.colyseus.io/netcode

## Next: online 2 player
`src/core/match.ts` already takes two inputs per step and emits events. Put it in a Colyseus room
(server authoritative), send inputs up, send snapshots down, and share a room link.
