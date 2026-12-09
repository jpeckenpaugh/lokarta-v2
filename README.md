<p align="center">
  <a href="https://www.livive.net/">
    <img src="docs/assets/livive-banner.png" alt="Livive — interactive portfolio of games, AI/ML, vision, language, and dev tools" width="100%">
  </a>
</p>

# lokarta-v2

A browser-native, grid-based dungeon crawler RPG — descend 20 deterministic
floors, draft Fate Grant cards, and fight through pitch-black crypts with
dynamic line-of-sight lighting.

[![CI](https://github.com/jpeckenpaugh/lokarta-v2/actions/workflows/ci.yml/badge.svg)](https://github.com/jpeckenpaugh/lokarta-v2/actions/workflows/ci.yml)
[![Deploy](https://github.com/jpeckenpaugh/lokarta-v2/actions/workflows/deploy.yml/badge.svg)](https://lok-v2.livive.net/)

**▶ [Play in the browser](https://lok-v2.livive.net/)** — no install and no
backend required; the static edition runs on Web Workers, IndexedDB, and the
Canvas API.

<p align="center">
  <a href="https://lok-v2.livive.net/">
    <img src="docs/assets/lokarta-title.png" alt="Lokarta: Come Into The Light — Browser Edition title screen with new expedition, how to play, and Lokarta Forge options" width="100%">
  </a>
</p>
<p align="center"><sub>Browser Edition title screen · <a href="https://lok-v2.livive.net/">Play live</a></sub></p>

## What it is

- **Two first-class editions.** The Browser Edition is a zero-backend static app
  (ES modules + Web Worker + IndexedDB + procedural Web Audio). The Full Stack
  edition pairs a Vite/TypeScript SPA with a FastAPI + SQLite backend.
- **A 20-floor descent.** Deterministic 40×40 floor generation across four
  biomes, seeded loot and monster spawns, and an Abyssal Overlord finale.
- **Darkness as a mechanic.** Bresenham raycast line-of-sight, torch, sconce,
  and spell light radii, fog-of-war, and light-triggered monster aggro.
- **Build by drafting.** Four vocations, a 10-slot action hotbar, tap/hold/
  double-tap gestures, walkover auto-loot, and Common→Legendary Fate Grant
  drafts at level 1 and every level-up.
- **Verified and playable offline.** 81 automated tests (pytest, vitest, and
  `node:test`), a clean production build, and a static edition that runs without
  a server process.

### Two editions

| Edition | Path | Runtime | Persistence | Deployment |
| :--- | :--- | :--- | :--- | :--- |
| **Browser Edition** | `browser-edition/` | Static ES modules + Web Worker | IndexedDB | Any static host (GitHub Pages, nginx, S3) |
| **Full Stack** | `frontend/` + `backend/` | Vite/TypeScript SPA + FastAPI | SQLite via `aiosqlite` | Uvicorn + static frontend |

Both editions generate floors 1–20. The Full Stack backend uses a handcrafted
override for Floor 1 (`backend/seed_data/crypt_floor_1.py`); floors 2–20 come
from `backend/services/floor_generator.py`. The Browser Edition uses its own
deterministic generator (`browser-edition/floor-generator.js`).

Version lineage: [v1](https://lok.livive.net/) · [v2](https://lok.livive.net/lokarta-v2/) ·
[v3](https://lk.livive.net/). This repository builds v2.

## Quick start

Requires Python 3.12 and Node.js 20+ (see `.python-version` and `.nvmrc`).

```sh
# Full Stack: backend on :8000, Vite client on :5173
./install.sh
./run.sh

# Browser Edition: static server on :3000
./run-browser.sh

# Everything: pytest + vitest + node:test + production build
make test
```

Docker is optional:

```sh
# Backend + Vite dev frontend
docker compose up --build

# Add the static Browser Edition on port 3000
docker compose --profile static up --build
```

## Documentation

| Doc | Contents |
| --- | --- |
| [Architecture](docs/architecture.md) | system split, engine loop, lighting, combat, persistence, and API contracts |
| [Browser Edition guide](browser-edition/README.md) | static runtime, Web Worker protocol, IndexedDB schema, Forge, and controls |
| [Lokarta Forge](docs/forge.md) | pack schema, AI provider setup, sprite painter, and custom-floor launch |
| [Forge SOW](docs/forge-sow.md) | scope and design decisions for the Forge iteration |
| [Verification report](docs/verification-report.md) | capability-by-capability test evidence and traceability |

## Project layout

```
backend/           FastAPI API, floor generation, SQLite models, seed data
browser-edition/   static edition: engine, worker, IndexedDB, Forge, node:test
frontend/          Vite + TypeScript SPA: Canvas renderer, engine, HUD
docs/              architecture, Forge, verification, and image assets
features/          feature briefs for lighting, combat, inventory, and UI
tests/             backend pytest suite
install.sh         Python 3.12 venv + pinned deps + npm ci
run.sh             backend + frontend dev servers
run-browser.sh     static Browser Edition server
docker-compose.yml full-stack and static Browser Edition profiles
```

## Gameplay systems

| Vocation | HP | Mana | Core kit |
| :--- | ---: | ---: | :--- |
| **Magician** | 60 | 150 | Wand Spark, Light Aura, piercing Energy Beam |
| **Archer** | 90 | 80 | Bow Shot, Power Shot, Eagle Eye |
| **Fighter** | 140 | 30 | Slash, Cleave, Fortify |
| **Paladin** | 120 | 90 | Holy Strike, Healing Prayer, Holy Radiance |

- **Action Slots:** 10 slots bound to keys `1`–`9` and `0`. Tap for a normal
  action, hold ≥250 ms for an overcharged hit, or double-tap within 300 ms for a
  combo.
- **Inventory:** 4-slot paperdoll (main hand, off hand, armor, relic) and a
  6-slot backpack. Walking over an item auto-loots it into the first free slot.
- **Lokarta Forge:** a full-screen bestiary and level designer built into the
  static edition. Generate packs locally or with an OpenAI-compatible provider,
  paint custom 64×64 sprites, preview 40×40 layouts, and launch custom runs
  without touching campaign saves.

## Verification

Local verification on 2026-12-09 ran `make test` successfully:

- **8** backend pytest tests
- **22** frontend vitest tests
- **51** Browser Edition / Forge `node:test` tests (27 engine + 24 Forge)
- **81** tests total, plus a clean `tsc && vite build`

The same suites run in CI via `.github/workflows/ci.yml`, which uploads JUnit
reports for each job. See [`docs/verification-report.md`](docs/verification-report.md)
for payloads and traceability.

## Known limitations

- **Dual client implementations.** `browser-edition/` and `frontend/` implement
  the game separately; logic changes must currently be applied twice.
- **Client-authoritative.** Combat, gesture timing, and local AI run in the
  browser. Server-authoritative multiplayer is not implemented.
- **Unit-level test coverage.** Canvas and DOM flows are covered by engine tests
  and the production build, not a headless browser suite.
- **Heuristic game AI.** Enemy behavior uses state machines and A* pursuit in
  `frontend/src/engine/EntityAI.ts` and `browser-edition/engine.js`; it is not a
  trained model. The optional Forge generator is the only AI-assisted component.

## License

No `LICENSE` file is currently included in this repository. The source is public
for inspection and play; add an explicit license before redistributing or
reusing the code.

-----

[![Mapped by AI-Atlas](https://getaiatlas.com/api/badge/jpeckenpaugh/lokarta-v2)](https://getaiatlas.com/projects/jpeckenpaugh/lokarta-v2)
