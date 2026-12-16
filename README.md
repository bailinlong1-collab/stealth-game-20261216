# 🌙 Moonlit Courier

[![make.fun · best-stealth-game-20261216-1200](https://make.fun/badge/best-stealth-game-20261216-1200.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200?utm_source=github&utm_medium=readme&utm_campaign=best-stealth-game-20261216-1200)
[![rank](https://make.fun/badge/best-stealth-game-20261216-1200/bailinlong1-collab/stealth-game-20261216/rank.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-stealth-game-20261216-1200)
[![reward](https://make.fun/badge/best-stealth-game-20261216-1200/bailinlong1-collab/stealth-game-20261216/reward.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200?utm_source=github&utm_medium=readme&utm_campaign=best-stealth-game-20261216-1200)

[![make.fun](https://img.shields.io/badge/make.fun-stealth%20game-2fa8a0)](https://make.fun/c/best-stealth-game-20261216-1200)
[![license](https://img.shields.io/badge/license-MIT-ffc857)](LICENSE)
[![no build step](https://img.shields.io/badge/build-none%20(static%20files)-4cc9f0)](#play)

A complete, original **top-down stealth game** in plain static files — no build
step, no network requests, no dependencies. You are the Moonlit Courier: slip
past lantern guards and rotating watch-crystals through three night districts,
steal the parcel in each, and escape through the moon gate unseen.

![Spotted in the Moon Gate district — crimson chase and billowing smoke](screenshots/1-cover.jpg)

## Play

Serve the `game/` folder with any static server and open it in desktop Chrome:

```sh
cd game && python3 -m http.server 8080
# then open http://localhost:8080
```

Or from the repository root: `node serve.ts` (Node 22).

**Keyboard:** `WASD` / arrows move · `Shift` sneak (slow, quiet, harder to spot) ·
`F` smoke bomb · `E` unlock door · `R` restart · `Esc` title · `M` mute.
Hold **V** during play for the close tracking camera; release it for the full
map. The cover screenshot is staged through that camera.
**Mouse:** aim with the dotted line, **left-click** to throw a pebble and lure
guards away; **right-click** drops smoke without spending a pebble. Menus are
clickable; `1`–`3` jump to a district.

## The stealth

- **Vision cones clipped by cover** — walls, crates and closed doors genuinely
  block what a guard can see; the cone you see is the cone that detects you.
- **Suspicion, not instant failure** — a meter fills by distance, light and
  posture: lantern pools expose you, hedges and smoke hide you, sneaking
  halves your profile. A `?` guard investigates; a `!` guard hunts.
- **Guard AI** — waypoint patrols routed over the tile grid (they path around
  cover instead of wedging on corners), scanning pauses, noise investigation
  (running feet and pebble landings carry), last-seen pursuit, and giving up
  when you break line of sight long enough. In the Moon Gate district the
  east guard repositions to watch the escape lane once the parcel is taken.
- **Watch-crystals** — rotating camera cones that summon every guard when
  their meter fills.
- **Three districts** — the Lantern Yard, the Warehouse of Quiet Things
  (brass key + locked vault), and the Moon Gate under every lantern in town.
- **Ghost grading** — finish unseen for an **S**; detections, time and pebbles
  are tallied per district and across the night.
- **Procedural sound** — a breathing night pad, footsteps, pebble clinks,
  suspicion and alert stings, all synthesised with WebAudio. No audio files.

![Pebble distraction lures a curious guard away while the courier slips past](screenshots/2-lure.jpg)

![Parcel secured — brave the lamplit east lane or detour through the hedges to the moon gate](screenshots/3-escape.jpg)

## Layout

- `game/index.html` — page shell; `game/src/main.js` — engine, AI and rendering;
  `game/src/levels.js` — the three hand-built districts; `game/src/audio.js` —
  procedural WebAudio; `game/src/close-view.js` — the hold-V tracking camera.
- `main.ts` — delivery entrypoint: stages `game/` + `screenshots/` and writes
  `dossier.json` with the vendored make.fun library (`vendor/makefun-game.ts`,
  copied unchanged from the competition kit).
- `screenshots/` — real renders of the game (`?shot=cover|lure|escape|complete|title`
  stages each moment deterministically; see `shots.json`).

MIT licensed. Built for the make.fun stealth-game bounty.
