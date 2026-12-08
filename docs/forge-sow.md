# SOW: Lokarta Forge — AI-Assisted Bestiary & Level Design

**Status:** Approved for implementation (Iteration 1)
**Owner:** Project Manager
**Implementer:** Sub-agent
**Edition in scope:** `browser-edition/` (static, Graph Pages-deployed edition)
**Out of scope for this iteration:** full-stack parity, server-side LLM proxy, multiplayer, model training, photoreal image generation.

---

## 1. Objective

Add a player-facing **Forge** that lets a player:

1. Start from pre-generated **design packs** or generate new ones with a seed and/or a prompt.
2. Pick and mix **character/enemy sets** and **dungeon layouts**.
3. **Paint or upload custom enemy sprites** and assign stats/behaviour.
4. Launch a generated or edited level immediately in the game.

The feature must work fully offline with a deterministic local generator, and opportunistically use an available AI provider (browser Prompt API or an OpenAI-compatible endpoint) for prompt-to-pack generation.

This is the first step toward the broader vision: custom enemies, characters, layouts, and generative level design.

---

## 2. Deliverables

### 2.1 Design Pack schema (v1)

A versioned JSON structure describing a playable pack:

```json
{
  "schema": "lokarta.forge.pack/v1",
  "id": "pack-...",
  "name": "Crypt of Embers",
  "description": "...",
  "theme": { "name": "...", "palette": ["#..."], "biome": "crypt" },
  "enemies": [
    {
      "id": "enemy-...",
      "name": "Ember Wisp",
      "behavior": "melee|ranged|boss",
      "stats": { "hp": 40, "attack": 8, "defense": 2, "moveCadence": 0.8, "attackCadence": 1.5 },
      "sprite": { "kind": "painted|uploaded|procedural", "dataUrl": "data:image/png;base64,..." },
      "lootTier": "common|rare|epic|legendary"
    }
  ],
  "levels": [
    {
      "id": "level-...",
      "name": "...",
      "floorNumber": 1,
      "seed": 12345,
      "tiles": [[0, 1, "... 40x40"]],
      "spawn": { "x": 2, "y": 2 },
      "exit": { "x": 35, "y": 35 },
      "placements": [{ "enemyId": "enemy-...", "x": 10, "y": 10 }]
    }
  ]
}
```

Requirements:
- A validator that rejects malformed packs with actionable errors.
- A normalizer that fills defaults and clamps unsafe values (tile bounds, stats, placements, spawn/exit walkability).
- Packs survive JSON import/export round-trips.

### 2.2 Pre-generated packs

Ship at least **3** curated packs in `browser-edition/forge/packs/`:
- Distinct themes, enemy rosters, and layouts.
- Each pack must validate and launch in-game without AI or network access.
- Each pack should include at least 2 enemy archetypes and 1 level.

### 2.3 Local generative engine

Deterministic, seeded, offline:
- Generate enemy archetypes from theme/difficulty parameters.
- Generate a 40×40 level layout (reuse `browser-edition/floor-generator.js` where practical; add forge-specific customization on top).
- Deterministic: same inputs + seed => byte-equivalent pack (aside from generated IDs; IDs may be derived from seed).
- Include a mutation/selection loop that can improve a pack against simple quality heuristics (connectivity, spawn safety, enemy count/difficulty curve, theme consistency). This is the local "AI" fallback.
- No network, no external dependencies.

### 2.4 AI adapter

`browser-edition/forge/ai.js` (or equivalent) with a single interface:

```js
generatePackWithAI({ prompt, theme, difficulty, seed, mode, settings })
```

Modes:
- **`local`** — local generator only.
- **`auto`** — use the best available provider, else fall back to local with a clear status message.
- **`prompt`** — use the browser Prompt API if present.
- **`api`** — use an OpenAI-compatible chat-completions endpoint.

Provider support:
- Browser Prompt API: detect `window.LanguageModel` or `window.ai?.languageModel`; use a strict JSON instruction and validate output.
- OpenAI-compatible endpoint: configurable base URL, model, and API key stored only in local storage/settings. Never hard-code a key. Handle CORS/network errors gracefully and fall back to local.
- The prompt must request exactly the v1 pack schema. Extract the first valid JSON object from the response, validate it, and reject/fallback on failure.
- UI must display which provider produced the pack (or that local fallback was used) and why.

### 2.5 Forge UI

Add an accessible **Forge** entry point from the title screen (and optionally the in-game guide).

Tabs/sections:
1. **Generate** — theme, difficulty, seed, optional prompt, mode selector, provider settings, generate button, preview.
2. **Bestiary** — list enemy archetypes; create/edit/delete; stats and behaviour controls; sprite painter/upload.
3. **Levels** — pick/generate a layout, preview the 40×40 grid, adjust seed/regenerate, place enemies, choose spawn/exit, launch.
4. **Packs** — list packs, load, duplicate, rename, import JSON, export JSON, delete.

Usability:
- No dead ends: if a provider is unavailable, local generation still works and explains why.
- The Forge should not interfere with normal gameplay or existing save data.
- Use the existing CSS language and canvas style; responsive enough for desktop.

### 2.6 Enemy painter / sprite ingestion

In the Bestiary tab:
- A painting canvas (recommend 64×64 logical pixels, displayed larger with pixel snapping).
- Tools: brush, eraser, fill, color picker, brush size, undo, clear.
- Upload a PNG: center/fit on a transparent canvas; preserve transparency.
- Produce a data URL saved on the enemy archetype.
- Downscale/nearest-neighbour rendering so sprites remain crisp at tile size.

### 2.7 Runtime integration

- Custom floors must launch from the Forge via the existing game client/worker flow. The simplest safe approach is acceptable, provided it persists and plays.
- `browser-edition/app.js` `SpriteRenderer.drawMonster` must render `monster.spriteDataUrl` when present, with a procedural fallback.
- Custom enemies must map onto existing combat behaviour so combat, AI, loot, and XP keep working:
  - `melee` → existing melee path
  - `ranged` → existing ranged path
  - `boss` → existing boss path
- Keep a custom display name and sprite while preserving the existing `type` mapping used by the engine.
- Validate spawn/exit/monster placements so a level cannot start inside a wall or out of bounds.

### 2.8 Tests

Add `browser-edition/tests/forge.test.mjs` (Node's test runner) covering:
- Schema validation success/failure.
- Normalization/clamping.
- Deterministic generation from the same seed.
- Pack import/export round-trip.
- AI prompt JSON extraction and invalid-output fallback (mock provider).
- Custom floor builder produces a playable floor with valid spawn/exit and monsters.
- Painter core export (mock canvas or pure pixel helper) produces a data URL.
- Sprite selection logic prefers custom sprite and falls back safely.

Existing suites must remain green:
- `node --test browser-edition/tests/engine.test.mjs`
- `npm --prefix frontend test`
- `.venv/bin/pytest`
- `npm --prefix frontend run build`

### 2.9 Documentation

- `docs/forge.md`: overview, pack schema, AI provider setup (Prompt API and OpenAI-compatible settings), painter usage, import/export, limitations.
- Update `browser-edition/README.md` with a Forge section and controls.
- Add the SOW reference if useful.

---

## 3. Acceptance Criteria

1. From a clean checkout, `./run-browser.sh` serves the Forge and all three pre-generated packs load and launch.
2. Local generation is deterministic and works with no network or API key.
3. A player can paint a sprite or upload a PNG, assign it to an enemy, and see it in-game.
4. A generated/edited level can be launched and is playable (spawn, enemies, exit, combat).
5. Pack import/export round-trips.
6. AI mode uses the browser Prompt API when available; otherwise the OpenAI-compatible path when configured; otherwise local fallback with a clear status message.
7. All existing tests pass, new Forge tests pass, frontend build passes.
8. No API keys or provider secrets are committed to the repository.
9. Existing saves/gameplay are not broken; Forge data is namespaced separately.

---

## 4. Explicit Non-Goals (Iteration 1)

- Full-stack/FastAPI parity for Forge.
- Server-side LLM proxy or hosted inference.
- Multiplayer or server-authoritative play.
- Real image-generation models (painted/uploaded sprites only).
- Training a custom ML model.
- A full freeform tile-by-tile map editor beyond the agreed level controls (seed/regenerate, spawn/exit, enemy placement, and a simple wall/floor toggle if feasible).

---

## 5. Verification & Delivery

- Implement in logical local commits; **do not push.**
- Run the full verification matrix and report actual counts.
- Report anything not verifiable locally (e.g. browser Prompt API availability, CORS).
- The PM will review, run the suites, and then push/deploy for user testing.
