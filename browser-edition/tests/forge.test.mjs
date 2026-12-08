/**
 * Lokarta Forge test suite.
 * Covers schema validation, normalization, deterministic generation, AI JSON
 * handling/fallback, playable floor building, painter export, and sprite choice.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PACK_SCHEMA,
  TILE,
  normalizePack,
  roundTripPack,
  validatePack,
} from '../forge/schema.js';
import { generateLocalPack } from '../forge/generator.js';
import {
  buildAIPrompt,
  coerceAIPack,
  detectProviders,
  extractFirstJsonObject,
  generatePackWithAI,
} from '../forge/ai.js';
import { DEFAULT_FORGE_SETTINGS } from '../forge/store.js';
import { PixelCanvas, hexToRgba } from '../forge/painter.js';
import {
  buildPlayableFloor,
  mapBehaviorToEngineType,
  selectMonsterSprite,
  validatePlayableFloor,
} from '../forge/runtime.js';

function generatedPack(seed = 9090) {
  return generateLocalPack({ theme: 'ember_crypt', difficulty: 3, seed }).pack;
}

function aiPackShape() {
  return {
    schema: PACK_SCHEMA,
    id: 'pack-ai-test',
    name: 'AI Test Pack',
    description: 'A mock AI pack.',
    theme: { name: 'Mock Crypt', biome: 'crypt', palette: ['#111111', '#333333', '#aa5500'] },
    enemies: [
      {
        id: 'enemy-ai-melee',
        name: 'Mock Warden',
        behavior: 'melee',
        stats: { hp: 55, attack: 9, defense: 2, moveCadence: 0.8, attackCadence: 1.4 },
        sprite: { kind: 'procedural', dataUrl: null },
        lootTier: 'common',
      },
      {
        id: 'enemy-ai-ranged',
        name: 'Mock Oracle',
        behavior: 'ranged',
        stats: { hp: 38, attack: 7, defense: 1, moveCadence: 1, attackCadence: 1.9 },
        sprite: { kind: 'procedural', dataUrl: null },
        lootTier: 'rare',
      },
    ],
    levels: [
      {
        id: 'level-ai-1',
        name: 'Mock Level',
        floorNumber: 1,
        seed: 4321,
        spawn: { x: 2, y: 2 },
        exit: { x: 35, y: 35 },
        placements: [
          { enemyId: 'enemy-ai-melee', x: 17, y: 5 },
        ],
      },
    ],
  };
}

describe('Forge schema validation', () => {
  it('accepts a valid generated v1 pack', () => {
    const result = validatePack(generatedPack());
    assert.equal(result.valid, true, result.errors.join('\n'));
  });

  it('rejects malformed packs with path-specific errors', () => {
    const result = validatePack({
      schema: 'wrong/v0',
      id: '',
      theme: {},
      enemies: [{ id: 'same', name: '', behavior: 'teleport', stats: {}, sprite: {}, lootTier: 'mythic' }],
      levels: [{
        id: 'same-level',
        name: '',
        floorNumber: 99,
        seed: 'x',
        tiles: [],
        spawn: { x: -1, y: 2 },
        exit: { x: 999, y: 2 },
        placements: [{ enemyId: 'missing', x: 100, y: 100 }],
      }],
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(error => error.includes('schema')));
    assert.ok(result.errors.some(error => error.includes('theme.palette')));
    assert.ok(result.errors.some(error => error.includes('enemies[0].behavior')));
    assert.ok(result.errors.some(error => error.includes('levels[0].floorNumber')));
    assert.ok(result.errors.some(error => error.includes('levels[0].tiles')));
    assert.ok(result.errors.some(error => error.includes('placements[0].enemyId')));
  });
});

describe('Forge normalization and clamping', () => {
  it('fills defaults and clamps unsafe stats, tiles, spawn and placements', () => {
    const pack = generatedPack();
    const broken = JSON.parse(JSON.stringify(pack));
    broken.description = 123;
    broken.enemies[0].stats.hp = -50;
    broken.enemies[0].stats.attack = 999999;
    broken.enemies[0].stats.moveCadence = 99;
    broken.enemies[0].sprite = { kind: 'painted', dataUrl: 'not-a-data-url' };
    broken.levels[0].seed = 123456;
    broken.levels[0].spawn = { x: 39, y: 39 };
    broken.levels[0].tiles[39][39] = TILE.WALL;
    broken.levels[0].placements[0] = { enemyId: broken.enemies[0].id, x: 400, y: -20 };

    const normalized = normalizePack(broken);
    const enemy = normalized.enemies[0];
    const level = normalized.levels[0];

    assert.equal(normalized.description, '');
    assert.equal(enemy.stats.hp, 1);
    assert.equal(enemy.stats.attack, 100000);
    assert.equal(enemy.stats.moveCadence, 10);
    assert.equal(enemy.sprite.kind, 'procedural');
    assert.equal(enemy.sprite.dataUrl, null);
    assert.ok(level.spawn.x >= 0 && level.spawn.x < 40);
    assert.ok(level.spawn.y >= 0 && level.spawn.y < 40);
    assert.notEqual(level.tiles[level.spawn.y][level.spawn.x], TILE.WALL);
    assert.equal(level.tiles[level.exit.y][level.exit.x], TILE.STAIRS);
    assert.ok(level.placements[0].x >= 0 && level.placements[0].x < 40);
    assert.ok(level.placements[0].y >= 0 && level.placements[0].y < 40);
    assert.equal(validatePack(normalized).valid, true);
  });
});

describe('Deterministic local generation', () => {
  it('returns byte-equivalent packs for the same seed and inputs', () => {
    const a = generateLocalPack({ theme: 'shadow_vaults', difficulty: 4, seed: 777, prompt: 'glass wings' });
    const b = generateLocalPack({ theme: 'shadow_vaults', difficulty: 4, seed: 777, prompt: 'glass wings' });
    assert.equal(JSON.stringify(a.pack), JSON.stringify(b.pack));
    assert.equal(a.seed, b.seed);
    assert.equal(validatePack(a.pack).valid, true);
  });

  it('changes the pack when the seed changes', () => {
    const a = generateLocalPack({ theme: 'ember_crypt', difficulty: 2, seed: 111 }).pack;
    const b = generateLocalPack({ theme: 'ember_crypt', difficulty: 2, seed: 112 }).pack;
    assert.notEqual(JSON.stringify(a), JSON.stringify(b));
  });

  it('always includes at least two enemy archetypes and a connected level', () => {
    const pack = generateLocalPack({ theme: 'frozen_catacombs', difficulty: 2, seed: 3 }).pack;
    assert.ok(pack.enemies.length >= 2);
    assert.ok(pack.levels.length >= 1);
    const floor = buildPlayableFloor(pack, pack.levels[0]);
    assert.equal(validatePlayableFloor(floor).valid, true);
  });
});

describe('Pack import/export round-trip', () => {
  it('survives JSON stringify/parse without losing schema fields', () => {
    const original = generatedPack(5150);
    const { pack, json } = roundTripPack(original);
    assert.equal(validatePack(pack).valid, true);
    assert.equal(pack.schema, PACK_SCHEMA);
    assert.deepEqual(pack.enemies.map(enemy => enemy.id), original.enemies.map(enemy => enemy.id));
    assert.deepEqual(pack.levels[0].tiles, original.levels[0].tiles);
    assert.deepEqual(JSON.parse(json), pack);
  });
});

describe('Forge AI adapter', () => {
  it('defaults to OpenCode.ai with a free model and no key configured', () => {
    assert.equal(DEFAULT_FORGE_SETTINGS.api.baseUrl, 'https://opencode.ai/inference/openai/v1');
    assert.equal(DEFAULT_FORGE_SETTINGS.api.model, 'deepseek-v4.1-flash-free');
    const providers = detectProviders(DEFAULT_FORGE_SETTINGS);
    assert.equal(providers.api, false);
  });

  it('treats OpenCode.ai as configured once an API key is present', () => {
    const providers = detectProviders({
      api: {
        ...DEFAULT_FORGE_SETTINGS.api,
        apiKey: 'opencode-test-key',
      },
    });
    assert.equal(providers.api, true);
  });

  it('allows keyless local OpenAI-compatible endpoints', () => {
    const providers = detectProviders({
      api: {
        baseUrl: 'http://localhost:11434/v1',
        model: 'local-model',
        apiKey: '',
      },
    });
    assert.equal(providers.api, true);
  });

  it('does not call fetch in auto mode with default hosted settings and falls back locally', async () => {
    let fetchCalls = 0;
    const result = await generatePackWithAI({
      mode: 'auto',
      theme: 'ember_crypt',
      difficulty: 2,
      seed: 123,
      settings: {
        ...DEFAULT_FORGE_SETTINGS,
        fetch: async () => {
          fetchCalls++;
          throw new Error('fetch should not be called without an API key');
        },
      },
    });
    assert.equal(fetchCalls, 0);
    assert.equal(result.provider, 'local');
    assert.equal(result.fellBack, true);
    assert.equal(validatePack(result.pack).valid, true);
  });

  it('extracts the first JSON object from prose and code fences', () => {
    const extracted = extractFirstJsonObject('Here is the pack:\n```json\n{"schema":"x","nested":{"a":1}}\n```\nThanks!');
    assert.deepEqual(extracted, { schema: 'x', nested: { a: 1 } });
  });

  it('returns null for non-JSON output', () => {
    assert.equal(extractFirstJsonObject('I cannot do that.'), null);
    assert.equal(extractFirstJsonObject('{broken: true'), null);
  });

  it('falls back to local generation when the mock provider returns invalid JSON', async () => {
    const result = await generatePackWithAI({
      mode: 'prompt',
      theme: 'ember_crypt',
      difficulty: 2,
      seed: 4242,
      settings: {
        promptProvider: {
          create: async () => ({ prompt: async () => 'not json at all', destroy() {} }),
        },
      },
    });
    assert.equal(result.provider, 'local');
    assert.equal(result.fellBack, true);
    assert.match(result.status, /failed|locally/i);
    assert.equal(validatePack(result.pack).valid, true);
  });

  it('uses a valid mock Prompt API response and completes missing tiles locally', async () => {
    const result = await generatePackWithAI({
      mode: 'prompt',
      theme: 'ember_crypt',
      difficulty: 2,
      seed: 8080,
      settings: {
        promptProvider: {
          create: async () => ({ prompt: async () => JSON.stringify(aiPackShape()), destroy() {} }),
        },
      },
    });
    assert.equal(result.provider, 'Browser Prompt API');
    assert.equal(result.fellBack, false);
    assert.equal(result.pack.levels[0].tiles.length, 40);
    assert.equal(validatePack(result.pack).valid, true);
  });

  it('supports an injected OpenAI-compatible fetch', async () => {
    const called = [];
    const result = await generatePackWithAI({
      mode: 'api',
      theme: 'shadow_vaults',
      difficulty: 3,
      seed: 99,
      settings: {
        api: { baseUrl: 'https://mock.local/v1', model: 'mock-model', apiKey: 'test-only' },
        fetch: async (url, init) => {
          called.push({ url, init });
          return {
            ok: true,
            async json() {
              return { choices: [{ message: { content: JSON.stringify(aiPackShape()) } }] };
            },
          };
        },
      },
    });
    assert.equal(called.length, 1);
    assert.match(called[0].url, /\/v1\/chat\/completions$/);
    assert.equal(called[0].init.headers.Authorization, 'Bearer test-only');
    assert.equal(result.fellBack, false);
    assert.match(result.provider, /mock-model/);
  });

  it('builds a strict schema prompt', () => {
    const prompt = buildAIPrompt({ prompt: 'sunken shrine', theme: 'ember_crypt', difficulty: 3, seed: 1 });
    assert.match(prompt, /lokarta\.forge\.pack\/v1/);
    assert.match(prompt, /Return ONLY a single JSON object/);
    assert.match(prompt, /sunken shrine/);
  });

  it('coerces partial AI output and rejects packs without enemies', () => {
    assert.throws(() => coerceAIPack({ schema: PACK_SCHEMA }, { seed: 1 }), /enemies/i);
    const pack = coerceAIPack(aiPackShape(), { seed: 1 });
    assert.equal(pack.levels[0].tiles.length, 40);
  });
});

describe('Forge runtime floor builder', () => {
  it('maps behaviours to existing engine types', () => {
    assert.equal(mapBehaviorToEngineType('melee'), 'crypt_skeleton');
    assert.equal(mapBehaviorToEngineType('ranged'), 'shadow_cultist');
    assert.equal(mapBehaviorToEngineType('boss'), 'abyssal_overlord');
    assert.equal(mapBehaviorToEngineType('unknown'), 'crypt_skeleton');
  });

  it('produces a playable floor with valid spawn/exit and custom enemies', () => {
    const pack = generatedPack(2024);
    pack.enemies[0].sprite = {
      kind: 'painted',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    };
    const level = pack.levels[0];
    const floor = buildPlayableFloor(pack, level);

    assert.equal(floor.tiles.length, 40);
    assert.equal(floor.tiles[0].length, 40);
    assert.equal(floor.tiles[level.spawn.y][level.spawn.x], TILE.FLOOR);
    assert.equal(floor.tiles[level.exit.y][level.exit.x], TILE.STAIRS);
    assert.ok(floor.monsters.length >= 1);
    assert.equal(validatePlayableFloor(floor).valid, true);

    const custom = floor.monsters.find(monster => monster.forgeEnemyId === pack.enemies[0].id);
    assert.ok(custom);
    assert.equal(custom.spriteDataUrl, pack.enemies[0].sprite.dataUrl);
    assert.equal(custom.name, pack.enemies[0].name);
    assert.equal(custom.type, mapBehaviorToEngineType(pack.enemies[0].behavior));

    const boss = floor.monsters.find(monster => monster.behavior === 'boss');
    if (boss) assert.equal(boss.type, 'abyssal_overlord');
  });

  it('rejects a floor whose exit is walled off', () => {
    const pack = generatedPack(31);
    const level = pack.levels[0];
    const walled = JSON.parse(JSON.stringify(level));
    // Fill every tile with walls except a tiny spawn pocket. Normalization is
    // applied by buildPlayableFloor, so test validatePlayableFloor directly.
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) walled.tiles[y][x] = TILE.WALL;
    }
    walled.tiles[2][2] = TILE.FLOOR;
    walled.tiles[35][35] = TILE.STAIRS;
    const floor = {
      tiles: walled.tiles,
      spawn_coords: walled.spawn,
      exit: walled.exit,
      stairs_down_coords: walled.exit,
      monsters: [{ id: 'm1', x: 2, y: 2, hp: 10 }],
    };
    const result = validatePlayableFloor(floor);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some(error => error.includes('not reachable')));
  });

  it('prefers a custom sprite and safely falls back to procedural rendering', () => {
    const custom = selectMonsterSprite({
      spriteDataUrl: 'data:image/png;base64,AAAA',
    });
    assert.equal(custom.kind, 'custom');
    assert.equal(custom.fallback, false);

    const fallback = selectMonsterSprite({ spriteDataUrl: null });
    assert.equal(fallback.kind, 'procedural');
    assert.equal(fallback.fallback, true);
    assert.equal(fallback.dataUrl, null);
  });
});

describe('Forge painter core', () => {
  it('paints, flood-fills, and exports a PNG data URL', () => {
    const canvas = new PixelCanvas(64, 64);
    assert.equal(canvas.width, 64);
    assert.equal(canvas.height, 64);

    canvas.paint(10, 10, 3, hexToRgba('#ff5522', 255));
    assert.deepEqual(canvas.getPixel(10, 10), [255, 85, 34, 255]);

    canvas.floodFill(0, 0, hexToRgba('#00ff00', 255));
    assert.deepEqual(canvas.getPixel(1, 1), [0, 255, 0, 255]);

    const dataUrl = canvas.toDataURL();
    assert.match(dataUrl, /^data:image\/png;base64,/);
    const base64 = dataUrl.split(',')[1];
    const bytes = Buffer.from(base64, 'base64');
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.length > 100, true);
  });

  it('center/fits uploaded pixels preserving transparency and aspect ratio', () => {
    const source = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 0, 0, 0,
      255, 0, 0, 255, 0, 0, 0, 0,
    ]);
    const canvas = new PixelCanvas(8, 8);
    canvas.drawImageContain(source, 2, 2);
    assert.deepEqual(canvas.getPixel(0, 0), [255, 0, 0, 255]);
    assert.deepEqual(canvas.getPixel(3, 2), [255, 0, 0, 255]);
    assert.deepEqual(canvas.getPixel(4, 2), [0, 0, 0, 0]);
  });
});
