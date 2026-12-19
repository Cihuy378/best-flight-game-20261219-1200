# Amber Courier — a golden-hour flight game

[![make.fun](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/Cihuy378/best-flight-game-20261219-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/Cihuy378/best-flight-game-20261219-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

You are the evening courier for a harbour town in a small archipelago.
Thread eight glowing rings around the home island while the sun goes
down — over pine ridges, past the lighthouse, above boats coming home —
then turn final, drop the gear, and bring the little cream-and-amber
jet in to runway 36 before dark.

The whole world is drawn in code on a canvas: a projected heightfield
archipelago with a harbour town and lit windows, sun glitter on the
sea, drifting clouds, birds, a rotating lighthouse beam, and a full
cockpit instrument layer — speed and altitude tapes, heading compass,
pitch ladder with bank arc, throttle and fuel, gear/flap lamps,
warnings, and a moving map. Sound is synthesised live with WebAudio:
twin-jet hum, wind rush, ring chimes and a soft touchdown thump.

Scoring rewards centred rings, a gentle touchdown on the centreline,
and time to spare, finishing with a courier grade from S to E.

## How to play

| Keys | Action |
| --- | --- |
| `W` / `↑` · `S` / `↓` | climb and descend |
| `A` `D` · `←` `→` | bank left and right (or hold and drag the mouse) |
| `SHIFT` / `CTRL` | throttle up and down |
| `SPACE` | airbrake |
| `G` · `F` | landing gear · flaps |
| `P` · `R` · `M` | pause · restart · mute |

Fly through the amber ring — the next one is always lit, with a beacon
column and a steering arrow on the mission card. After ring 8, line up
south of the field, gear down and flaps out, slow to about 90 knots,
and flare over the threshold. Watch the stall warning, the sink-rate
callout, and your fuel.

## Run it

Open `game/index.html` in a desktop browser — no build step, no
network, no assets to load. Or serve it:

```sh
node serve.ts
# then open http://127.0.0.1:8419/
```

Deterministic screenshot poses are available at
`game/index.html?shot=flight`, `?shot=title`, `?shot=rings` and
`?shot=landing`.

Entered on [make.fun](https://make.fun/)
