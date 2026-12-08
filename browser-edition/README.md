# Lokarta: Browser Edition

**Lokarta: Browser Edition** is a zero-backend, static, offline-capable distribution of *Lokarta: Come Into The Light*. It runs entirely inside standard modern web browsers using native Web standards: **Web Workers**, **IndexedDB**, **vanilla ES Modules**, HTML5 Canvas rendering, and **procedural Web Audio API**.

---

## 🌟 Key Highlights

- **Zero-Backend & Fully Static:** No Python, FastAPI, SQLite, or server runtime required to play. Can be hosted on GitHub Pages, Cloudflare Pages, S3, or any local static HTTP file server.
- **Dedicated Web Worker:** Runs procedural floor generation and state synchronization in a background worker thread (`game-worker.js`) communicating over a typed RPC protocol (`game-client.js`).
- **IndexedDB Persistence:** Complete character progression, equipped gear, 6-slot backpack state, settings, and dungeon floors 1–20 persist locally across browser reloads.
- **Procedural 20-Floor Dungeon:** Deterministic Mulberry32 PRNG generator (`floor-generator.js`) across 4 biomes (Subterranean Crypt, Catacombs of Whispers, Shadow Vaults, Abyssal Sanctum) culminating in the Floor 20 Abyssal Overlord boss fight.
- **Procedural Web Audio:** Real-time synthesis of sound effects (footsteps, wand sparks, energy beams, bow shots, power shots, monster hits, level-up fanfares, potions) using the Web Audio API.

---

## 🚀 Quick Start & Launching

Because the Browser Edition uses native ES Modules and Web Workers (`type: "module"`), files must be served over HTTP/HTTPS rather than opened directly as `file://` URLs.

### Option 1: Root Launcher Script (Recommended)
From the project root:
```bash
./run-browser.sh
```
This automatically detects available tools (`python3`, `npx serve`, `live-server`, or `http-server`) and launches the game on **`http://localhost:3000`**.

### Option 2: Python 3 Built-in HTTP Server
```bash
python3 -m http.server -d browser-edition 3000
```
Open [http://localhost:3000](http://localhost:3000) in any modern browser.

### Option 3: Node.js `serve` / `npx`
```bash
npx serve browser-edition -l 3000
```

### Option 4: Docker
```bash
# From the project root
docker build -t lokarta-browser browser-edition
docker run --rm -p 3000:80 lokarta-browser
```

Or run `docker compose --profile static up --build` from the project root to serve this edition alongside the full stack.

---

## ⚒️ Lokarta Forge (Custom Bestiary & Levels)

The static edition includes **Lokarta Forge**, a full-screen bestiary and level designer available from the title screen (**⚒️ LOKARTA FORGE**). It works fully offline and never touches campaign saves.

- **Generate** — pick a theme/difficulty/seed and optionally a prompt. Modes: `local` (deterministic, offline), `auto`, browser `prompt` API, or `api` via **OpenCode.ai** (default, with free models like `deepseek-v4.1-flash-free`) or another OpenAI-compatible endpoint. Local and AI fallbacks always produce a validated pack.
- **Bestiary** — create/edit/delete enemies, set melee/ranged/boss behaviour, stats, and loot tier. Paint a 64×64 sprite with brush/eraser/fill/color/size/undo/clear, or upload a PNG (transparent, center/fit).
- **Levels** — preview a 40×40 layout, regenerate from a seed, click-place enemies, set spawn/exit, and **Launch in Game**. Custom sprites and display names render in-game; behaviour maps to the existing melee/ranged/boss engine paths so combat, loot, and XP work.
- **Packs** — load, duplicate, rename, import JSON, export JSON, delete. Three curated packs ship in `browser-edition/forge/packs/`.

Forge data is namespaced under `lokarta.forge.*` in `localStorage`. API keys stay in this browser only and are never committed. See [`docs/forge.md`](../docs/forge.md) for the pack schema, provider setup, painter details, and limitations.

### Forge tests

```bash
node --test browser-edition/tests/forge.test.mjs
```

---

## 🧪 Running Automated Tests

Lokarta Browser Edition features a test suite using Node.js's native test runner (`node:test` and `node:assert/strict`).

Run the test suite with:
```bash
node --test browser-edition/tests/engine.test.mjs
```

### Verified Test Suites (27/27 Tests Passing):
1. **Floor Generator (1-20):** Deterministic Mulberry32 seed generation, 40×40 boundary constraints, spawn at `(2,2)`, exit stairs at `(35,35)`, full BFS room/corridor connectivity, depth-based monster scaling, and Floor 20 Abyssal Overlord boss stats (600 HP, 20 ATK, 6 DEF).
2. **GridMap & Tile Bounds:** Walkability, walls, stairs, doors, coordinate boundaries, and ground item stack management.
3. **LightingSystem & LOS:** Dynamic light radii, Bresenham raycasting, wall occlusion, and light-triggered monster aggro.
4. **ProgressionSystem & Leveling:** XP formulas, monster kill XP, vocation stat growth, skill boosts, and level cap.
5. **CombatSystem & Abilities:** Wand Spark, Light Spell, piercing Energy Beam, Bow Shot (with arrow depletion), Power Shot, and monster loot tables.
6. **InventorySystem & Stacking:** 6-slot backpack limit, stack limits, and 4-slot Paperdoll equipment mechanics.
7. **FateGrantSystem:** Auto-granted primary + random secondary weapon at Level 1, level-up 5-card drafts, vocation alignment, and slot placement.
8. **GestureEngine:** Number-key mapping and Tap/Hold/Double-Tap classification.
9. **GameClient & Worker Protocol:** Asynchronous command serialization, request/response lifecycle, timeout protection, and error propagation.

---

## 🏛️ Architectural Mapping (Browser Edition vs Fullstack)

| Browser Edition Component | Fullstack (Vite + FastAPI) Equivalent | Architectural Purpose |
| :--- | :--- | :--- |
| `browser-edition/floor-generator.js` | `backend/services/dungeon_service.py` & `seed_data/` | Procedural 40×40 dungeon floor generation, room carving, corridors, door placement, monster & loot spawning. |
| `browser-edition/storage.js` | `backend/database.py` & SQLite (`aiosqlite`) | Local persistence layer. Replaces server SQLite tables with IndexedDB Object Stores (`characters`, `dungeon_floors`, `profile`, `game_settings`). |
| `browser-edition/game-worker.js` | `backend/main.py` & `backend/routers/*` | Dedicated background thread handling authoritative state persistence, floor caching, and data operations without blocking the main UI loop. |
| `browser-edition/game-client.js` | `frontend/src/engine/SyncManager.ts` | Typed asynchronous RPC client. Replaces `fetch()` HTTP requests with Promise-wrapped Web Worker `postMessage()` dispatches. |
| `browser-edition/engine.js` | `frontend/src/engine/*` (`GameEngine`, `GridMap`, `LightingSystem`, `CombatSystem`, `EntityAI`, `InventorySystem`, `ProgressionSystem`) | Standalone core game simulation modules, discrete grid movement, Bresenham raycasting, A* monster pathfinding, and combat calculations. |
| `browser-edition/audio.js` | `frontend/src/audio/AudioSystem.ts` | Procedural Web Audio synthesizer generating dynamic retro sound effects on the fly with zero external WAV/MP3 asset files. |
| `browser-edition/app.js` | `frontend/src/main.ts` & `frontend/src/render/*` | Canvas tile/sprite rendering pipeline, 10 Hz fixed tick simulation loop, 60 FPS interpolated animation, HUD panel controller, and keyboard input binding. |
| `browser-edition/index.html` & `styles.css` | `frontend/index.html` & CSS modules | Desktop RPG layout container, paperdoll UI, 6-slot backpack, ability hotbars, vitals meters, and scrolling combat log. |

---

## 🎮 Controls & Gameplay

- **First run:** the title screen opens a **How to Play** walkthrough once; open it again any time with **📖 HOW TO PLAY**.
- **Goal:** descend 20 floors, grow through combat and Fate Grants, and defeat the Abyssal Overlord on Floor 20.
- **Movement:** `W` / `A` / `S` / `D` or `Arrow Keys` (or on-screen D-Pad)
- **Select Vocation:** Magician, Archer, Fighter, or Paladin
- **Starting arsenal:** each new Level 1 run auto-grants your primary weapon plus one random extra weapon (no draft choice).
- **Action Slots (10):**
  - **Keys `1`–`9`, `0`:** Execute the item, spell, or weapon in the matching slot
  - **Tap (<250 ms):** Standard action
  - **Hold (≥250 ms):** Charged action with a live charge meter
  - **Double-tap (<300 ms between presses):** Combo action
- **Items & Interaction:**
  - **Walkover:** Automatically loots ground items into the action bar, then the backpack
  - **Canvas Clicks:** Target enemies or loot adjacent ground items
  - **Backpack Clicks:** Use consumables or equip gear
  - **Paperdoll Clicks:** Unequip an item back into the backpack
  - **Stairs:** Step onto the stairs portal at `(35,35)` to advance to the next floor
