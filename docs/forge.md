# Lokarta Forge

**Status:** Iteration 1 (approved SOW: [`docs/forge-sow.md`](./forge-sow.md))
**Edition:** static `browser-edition/` only. The full-stack `frontend/` and `backend/` are unchanged.

Lokarta Forge is a player-facing bestiary and level designer for the static browser edition. It can generate deterministic packs offline, accept packs from an available AI provider, paint or upload enemy sprites, preview 40×40 layouts, and launch a custom floor through the existing worker/game-client flow.

Everything Forge-related is namespaced under `lokarta.forge.*` in `localStorage`. Campaign characters and dungeon saves are untouched, and Forge runs are transient: they never overwrite normal saves.

---

## Opening the Forge

1. Serve the static edition (see `browser-edition/README.md`).
2. On the title screen choose **⚒️ LOKARTA FORGE**.
3. Pick a shipped pack or generate a new one.

The Forge has four tabs:

- **Generate** — theme, difficulty, seed, optional prompt, provider mode, preview.
- **Bestiary** — roster, stats, behaviour, loot tier, sprite painter/upload.
- **Levels** — 40×40 preview, seed/regenerate, spawn/exit and enemy placement, launch.
- **Packs** — load, duplicate, rename, import, export, delete.

---

## Pack schema (v1)

Packs are JSON objects with `"schema": "lokarta.forge.pack/v1"`:

```json
{
  "schema": "lokarta.forge.pack/v1",
  "id": "pack-1101-0",
  "name": "Ember Crypt Descent",
  "description": "A deterministic measured descent…",
  "theme": {
    "name": "Ember Crypt",
    "biome": "crypt",
    "palette": ["#1a1016", "#4a2320", "#b4402c", "#f0a04b", "#ffd27a"]
  },
  "enemies": [
    {
      "id": "enemy-1101-1",
      "name": "Ember Wisp",
      "behavior": "melee",
      "stats": {
        "hp": 64,
        "attack": 10,
        "defense": 2,
        "moveCadence": 0.75,
        "attackCadence": 1.45
      },
      "sprite": { "kind": "painted", "dataUrl": "data:image/png;base64,…" },
      "lootTier": "common"
    }
  ],
  "levels": [
    {
      "id": "level-1118-1",
      "name": "Ember Crypt - Level 1",
      "floorNumber": 1,
      "seed": 1118,
      "tiles": [[0, 1, "… 40x40 integer matrix"]],
      "spawn": { "x": 2, "y": 2 },
      "exit": { "x": 35, "y": 35 },
      "placements": [{ "enemyId": "enemy-1101-1", "x": 17, "y": 5 }]
    }
  ]
}
```

The `tiles` value above is abbreviated for readability. In a real pack it is an actual 40×40 nested integer array (not a JSON string).

Tile ids: `0` floor, `1` wall, `2` stairs, `3` door.

### Validation and normalization

`browser-edition/forge/schema.js` exports:

- `validatePack(pack)` → `{ valid, errors }`, with path-based actionable errors such as `levels[0].placements[2] (40,12) must be on a walkable tile.`
- `normalizePack(pack)` → a new pack with defaults filled, numeric stats clamped, tiles forced to 40×40, and spawn/exit moved to the nearest walkable tile (spawn becomes floor, exit becomes stairs).
- `roundTripPack(pack)` → JSON stringify/parse plus validation, used by tests and import/export.

Invalid imports are rejected before they reach the engine. Normalization also removes placements that reference missing enemies or land on walls.

### Shipped packs

Three curated packs live in `browser-edition/forge/packs/`:

| File | Theme | Enemies | Level |
| :--- | :--- | :--- | :--- |
| `ember-crypt.json` | Ember Crypt | 3 | 1 |
| `frozen-catacombs.json` | Frozen Catacombs | 3 | 1 |
| `shadow-vaults.json` | Shadow Vaults | 4 | 1 |

`packs/index.json` lists the files. They load offline from the static server, validate at load time, and launch without AI or network access.

---

## Local deterministic generation

`browser-edition/forge/generator.js` uses the existing `floor-generator.js` layouts and a seeded PRNG:

- Same theme + difficulty + prompt + seed ⇒ byte-equivalent JSON pack.
- Generated IDs are derived from the seed.
- Enemy rosters always contain at least two archetypes; higher difficulty adds more enemies and a boss.
- Enemy placement uses room anchors from the base floor, then a small deterministic mutation/selection loop scores candidates on spawn-to-exit connectivity, spawn safety, behaviour variety, placement reachability, and enemy count.
- `generateLevelForPack()` regenerates a layout for the Levels tab without touching the rest of the pack.

No network or external dependency is used for local mode.

---

## AI adapter and provider setup

`browser-edition/forge/ai.js` exposes:

```js
generatePackWithAI({ prompt, theme, difficulty, seed, mode, settings })
```

It returns `{ pack, provider, mode, status, fellBack, warnings, … }`. The UI displays exactly which provider produced the pack, or why local fallback was used.

### Modes

- **`local`** — deterministic generator only.
- **`auto`** — Browser Prompt API if present, else a configured OpenCode.ai/OpenAI-compatible endpoint, else local.
- **`prompt`** — Browser Prompt API only; falls back to local if unavailable or the response fails validation.
- **`api`** — OpenCode.ai or another OpenAI-compatible chat-completions endpoint; falls back to local on configuration/network/CORS/validation errors.

### Browser Prompt API

Detection checks `window.LanguageModel` and `window.ai?.languageModel`. The adapter creates a session with a strict JSON-only instruction, extracts the first balanced JSON object from the response, completes any omitted 40×40 tile matrix locally, then validates the result.

Prompt API availability depends on the browser/version and may require a flag or model download. It is not testable in this environment; the adapter is exercised with injected mocks in `forge.test.mjs`.

### OpenCode.ai (OpenCode Zen) and other OpenAI-compatible endpoints

The Forge defaults to **OpenCode.ai** using its OpenAI-compatible Console endpoint:

- **Base URL** — `https://opencode.ai/inference/openai/v1` (the adapter appends `/chat/completions`).
- **Model** — defaults to `deepseek-v4.1-flash-free`; the Model field suggests other currently free models such as `big-pickle`, `mimo-v2.6-flash-free`, `nemotron-3.5-lightning-free`, `tidepool-alpha-free`, and `seaglass-alpha-free`.
- **API key** — an OpenCode Console API key (`OPENCODE_API_KEY`), stored only in this browser's `localStorage` under `lokarta.forge.settings`.

Free models are promotional and can change or be withdrawn. Paid OpenCode models work with the same endpoint if your account has credits. Any other OpenAI-compatible endpoint (including a keyless local server) can be entered manually.

The key is never written to source, packs, exported JSON, or the repository. CORS and provider-specific request format are outside this edition's control; failures produce a clear status message and local fallback.

The prompt requests the v1 schema, at least 2 enemies and 1 level, and tells the model that `tiles` may be omitted so the local engine can build a valid layout. AI output is always normalized and validated; malformed output is rejected.

---

## Enemy painter and PNG upload

The Bestiary sprite editor uses a 64×64 logical RGBA canvas rendered at 320×320 with nearest-neighbour scaling.

Tools:

- Brush
- Eraser (transparent)
- Flood fill
- Color picker
- Brush size (1–16)
- Undo (24 snapshots)
- Clear
- **Upload PNG** — the image is center/fit on a transparent 64×64 canvas; transparency is preserved.

Painting/uploading sets `enemy.sprite = { kind, dataUrl }` as a PNG data URL. The PNG encoder in `browser-edition/forge/painter.js` is dependency-free and works in Node, which is why the painter core is unit-tested.

At runtime, `SpriteRenderer.drawMonster` in `browser-edition/app.js` draws `monster.spriteDataUrl` when present (nearest-neighbour, smooth scaling disabled) and falls back to the existing procedural monster drawings if the image is missing or not yet loaded.

---

## Levels and runtime integration

- Preview is a 40×40 canvas; spawn/exit and placements are overlaid.
- **Regenerate layout** uses the existing floor generator with the chosen seed.
- Click-to-place modes: enemy, spawn, exit. Wall clicks are rejected; spawn/exit cannot share a tile; enemies cannot sit on spawn/exit.
- **Launch in Game** validates the pack and floor, then calls the new `loadCustomFloor` worker RPC through `game-client.js`. The worker returns a transient player positioned at custom floor spawn; nothing is persisted over campaign data.
- Enemy behaviour maps onto existing engine paths while preserving display data:

| Forge behaviour | Engine `type` | Engine path |
| :--- | :--- | :--- |
| `melee` | `crypt_skeleton` | `EntityAI.updateMeleeMonster` |
| `ranged` | `shadow_cultist` | `EntityAI.updateCultist` |
| `boss` | `abyssal_overlord` + `isBoss` | boss melee path + boss XP |

Custom `name`, `hp`, `max_hp`, `attack`, `defense`, `attackCadence`, `moveCadence`, `lootTier`, and `spriteDataUrl` are copied onto floor monsters. Combat, loot, and XP therefore use the existing systems. Reaching the exit stairs ends the Forge run and returns to the Forge instead of advancing the campaign.

---

## Import / export

- **Export JSON** downloads a normalized, validated pack.
- **Import JSON** accepts a `lokarta.forge.pack/v1` file; invalid files show field-level errors and are not saved.
- Importing a pack with an existing ID creates a suffixed copy so shipped packs are never overwritten.
- Shipped packs are read-only until you press **Save Pack**, which stores a local copy in `localStorage["lokarta.forge.packs"]`.

---

## Tests

```bash
node --test browser-edition/tests/forge.test.mjs
node --test browser-edition/tests/engine.test.mjs
```

`forge.test.mjs` covers schema success/failure, normalization/clamping, deterministic generation, round-trip JSON, AI JSON extraction and fallback with a mock provider, playable floor building, painter PNG export, and custom-sprite selection/fallback.

---

## Known gaps / limitations (Iteration 1)

- No server-side LLM proxy; direct browser calls depend on the provider's CORS policy.
- Browser Prompt API availability cannot be verified in this environment; tests use an injected mock.
- AI models frequently omit the full 40×40 tile matrix. The adapter deliberately completes missing tiles with the deterministic local generator before validation. Treat AI as a content/roster generator plus local layout generator, not a guaranteed tile artist.
- Freeform tile-by-tile painting of the map is not included. Level editing is seed/regenerate, spawn/exit, and enemy click-placement, matching the SOW's Iteration 1 scope.
- Player-character set editing is not included in Iteration 1. The Forge authors enemy rosters, enemy sprites, and levels; custom playable-character skins are a follow-up.
- Custom enemies reuse existing behaviour paths. Their `attack` and `defense` values are carried onto the monster objects, but legacy engine damage formulas still determine some attack rolls; custom HP and behaviour mapping are fully active.
- Forge runs are transient by design. Generated packs persist in `localStorage`; the in-game run does not create a campaign save slot.
