/**
 * Lokarta Forge - deterministic local pack generator.
 *
 * The generator is seeded and offline-only. Given the same theme, difficulty,
 * prompt and seed it returns byte-equivalent JSON. It reuses the game's
 * `generateFloor()` layouts and then layers Forge-specific enemies, placements,
 * and quality scoring on top.
 */

import { generateFloor, createPRNG } from '../floor-generator.js';
import {
  MAP_WIDTH,
  MAP_HEIGHT,
  PACK_SCHEMA,
  THEME_PRESETS,
  TILE,
  clamp,
  deriveId,
  hashString,
  normalizePack,
  validatePack,
} from './schema.js';

const BEHAVIOR_PATTERNS = {
  1: ['melee', 'melee', 'ranged'],
  2: ['melee', 'ranged', 'ranged'],
  3: ['melee', 'ranged', 'boss'],
  4: ['melee', 'ranged', 'boss'],
  5: ['melee', 'ranged', 'boss'],
};

const LOOT_BY_INDEX = ['common', 'common', 'rare', 'epic', 'legendary'];

function titleCase(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function themeFor(themeKey) {
  const key = THEME_PRESETS[themeKey] ? themeKey : 'ember_crypt';
  return { key, preset: THEME_PRESETS[key] };
}

function pickNames(rng, theme, count) {
  const names = [...theme.preset.enemyNames];
  const picked = [];
  for (let i = 0; i < count; i++) {
    if (names.length === 0) {
      names.push(`${theme.preset.name} Horror ${i + 1}`);
    }
    const idx = rng.randomInt(0, names.length - 1);
    picked.push(names.splice(idx, 1)[0]);
  }
  return picked;
}

function statsFor(behavior, difficulty, index) {
  const hpBase = behavior === 'boss' ? 180 : behavior === 'ranged' ? 38 : 52;
  const hp = Math.round((hpBase + index * 16 + difficulty * 18) * (0.85 + difficulty * 0.08));
  const attack = Math.round((behavior === 'boss' ? 14 : 7) + index * 2 + difficulty * 2);
  const defense = Math.round((behavior === 'boss' ? 4 : 1) + index + difficulty * 0.5);
  return {
    hp: clamp(hp, 1, 100000),
    attack: clamp(attack, 0, 100000),
    defense: clamp(defense, 0, 100000),
    moveCadence: behavior === 'boss' ? 0.8 : behavior === 'ranged' ? 1.05 : 0.75,
    attackCadence: behavior === 'boss' ? 1.25 : behavior === 'ranged' ? 1.9 : 1.45,
  };
}

/**
 * Generate a deterministic enemy roster for a theme and difficulty.
 * @param {number} seed
 * @param {string} themeKey
 * @param {number} difficulty 1-5
 * @returns {Array<object>}
 */
export function generateEnemyRoster(seed, themeKey = 'ember_crypt', difficulty = 2) {
  const { key, preset } = themeFor(themeKey);
  const diff = clamp(Math.round(difficulty), 1, 5);
  const rng = createPRNG(seed);
  const count = diff >= 4 ? 4 : 3;
  const patterns = BEHAVIOR_PATTERNS[diff] || BEHAVIOR_PATTERNS[2];
  const names = pickNames(rng, themeFor(key), count);

  return Array.from({ length: count }, (_, i) => {
    const behavior = patterns[i % patterns.length];
    return {
      id: deriveId('enemy', seed, i + 1),
      name: names[i],
      behavior,
      stats: statsFor(behavior, diff, i),
      sprite: { kind: 'procedural', dataUrl: null },
      lootTier: LOOT_BY_INDEX[Math.min(i + Math.max(0, diff - 2), LOOT_BY_INDEX.length - 1)],
    };
  });
}

function tileIsWalkable(tile) {
  return tile === TILE.FLOOR || tile === TILE.STAIRS || tile === TILE.DOOR;
}

function reachableSet(tiles, start) {
  const seen = new Set();
  if (!tiles?.[start.y] || !tileIsWalkable(tiles[start.y][start.x])) return seen;
  const queue = [{ x: start.x, y: start.y }];
  seen.add(`${start.x},${start.y}`);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= MAP_WIDTH || ny >= MAP_HEIGHT) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key) || !tileIsWalkable(tiles[ny][nx])) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}

function choosePlacementPoints(baseFloor, desiredCount) {
  const points = [];
  const seen = new Set();
  for (const monster of baseFloor.monsters || []) {
    if (!tileIsWalkable(baseFloor.tiles?.[monster.y]?.[monster.x])) continue;
    if (monster.x === baseFloor.spawn_coords.x && monster.y === baseFloor.spawn_coords.y) continue;
    if (monster.x === baseFloor.exit.x && monster.y === baseFloor.exit.y) continue;
    const key = `${monster.x},${monster.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push({ x: monster.x, y: monster.y });
    if (points.length >= desiredCount) break;
  }

  if (points.length < desiredCount) {
    const reachable = [...reachableSet(baseFloor.tiles, baseFloor.spawn_coords)]
      .map(key => {
        const [x, y] = key.split(',').map(Number);
        return { x, y };
      })
      .filter(point => Math.abs(point.x - baseFloor.spawn_coords.x) + Math.abs(point.y - baseFloor.spawn_coords.y) >= 7)
      .sort((a, b) => (a.y - b.y) || (a.x - b.x));
    for (const point of reachable) {
      const key = `${point.x},${point.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      points.push(point);
      if (points.length >= desiredCount) break;
    }
  }

  return points;
}

function placeEnemies(enemies, points, spawn) {
  const boss = enemies.find(enemy => enemy.behavior === 'boss');
  const nonBoss = enemies.filter(enemy => enemy.behavior !== 'boss');
  const sorted = [...points].sort((a, b) => {
    const da = Math.abs(a.x - spawn.x) + Math.abs(a.y - spawn.y);
    const db = Math.abs(b.x - spawn.x) + Math.abs(b.y - spawn.y);
    return db - da;
  });
  const placements = [];
  let nonBossIndex = 0;
  let bossPlaced = false;

  for (let i = 0; i < sorted.length; i++) {
    const point = sorted[i];
    let enemy = null;
    if (boss && !bossPlaced && i === 0) {
      enemy = boss;
      bossPlaced = true;
    } else {
      const roster = nonBoss.length > 0 ? nonBoss : enemies;
      enemy = roster[nonBossIndex % roster.length];
      nonBossIndex++;
    }
    placements.push({ enemyId: enemy.id, x: point.x, y: point.y });
  }
  return placements;
}

/**
 * Generate a Forge level (schema shape) using the existing dungeon generator.
 */
export function generateLevelForPack({ seed, floorNumber = 1, enemies = [], name = null, id = null }) {
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) : hashString(`${floorNumber}:${name ?? ''}`);
  const base = generateFloor(clamp(Math.round(floorNumber), 1, 20), safeSeed);
  const desired = clamp(Math.max(6, enemies.length * 2 + 2), 6, 12);
  const points = choosePlacementPoints(base, desired);
  const placements = placeEnemies(enemies, points, base.spawn_coords);

  return {
    id: id || deriveId('level', safeSeed, 1),
    name: name || `${base.name} - Forge Layout`,
    floorNumber: clamp(Math.round(floorNumber), 1, 20),
    seed: safeSeed,
    tiles: base.tiles.map(row => [...row]),
    spawn: { ...base.spawn_coords },
    exit: { ...base.exit },
    placements,
  };
}

function scorePack(pack) {
  const level = pack.levels[0];
  const reachable = reachableSet(level.tiles, level.spawn);
  const exitReached = reachable.has(`${level.exit.x},${level.exit.y}`);
  let score = exitReached ? 1000 : 0;

  const distances = level.placements.map(placement =>
    Math.abs(placement.x - level.spawn.x) + Math.abs(placement.y - level.spawn.y)
  );
  const minDistance = distances.length > 0 ? Math.min(...distances) : 0;
  score += Math.min(10, minDistance) * 60;

  const behaviors = new Set(pack.enemies.map(enemy => enemy.behavior));
  score += behaviors.size * 90;
  if (behaviors.has('melee')) score += 40;
  if (behaviors.has('ranged')) score += 60;
  if (behaviors.has('boss')) score += 40;

  const reachablePlacements = level.placements.filter(placement =>
    reachable.has(`${placement.x},${placement.y}`)
  ).length;
  score += reachablePlacements * 35;

  if (level.placements.length >= 6 && level.placements.length <= 12) score += 80;
  if (exitReached && minDistance >= 6) score += 100;

  return { score, exitReached, minDistance, reachablePlacements };
}

function buildCandidate({ seed, themeKey, difficulty, prompt }) {
  const { key, preset } = themeFor(themeKey);
  const diff = clamp(Math.round(difficulty), 1, 5);
  const enemies = generateEnemyRoster(seed, key, diff);
  const level = generateLevelForPack({
    seed: seed + 17,
    floorNumber: 1,
    enemies,
    id: deriveId('level', seed, 1),
    name: `${preset.name} - Level 1`,
  });
  const promptNote = prompt && String(prompt).trim()
    ? ` Inspired by: ${String(prompt).trim().slice(0, 240)}`
    : '';
  const pack = normalizePack({
    schema: PACK_SCHEMA,
    id: deriveId('pack', seed),
    name: `${preset.name} Descent`,
    description: `A deterministic ${diff >= 4 ? 'brutal' : diff >= 3 ? 'perilous' : 'measured'} descent through the ${preset.name.toLowerCase()}.${promptNote}`,
    theme: {
      name: preset.name,
      biome: preset.biome,
      palette: [...preset.palette],
    },
    enemies,
    levels: [level],
  }, { seed });
  return pack;
}

/**
 * Generate a complete, validated pack with the local deterministic engine.
 * A small mutation/selection loop tries several deterministic seed variants and
 * keeps the best-scoring layout.
 *
 * @param {{ prompt?: string, theme?: string, difficulty?: number, seed?: number, mutations?: number }} options
 * @returns {{ pack: object, quality: object, seed: number }}
 */
export function generateLocalPack(options = {}) {
  const prompt = typeof options.prompt === 'string' ? options.prompt : '';
  const themeKey = THEME_PRESETS[options.theme] ? options.theme : 'ember_crypt';
  const difficulty = clamp(Math.round(options.difficulty ?? 2), 1, 5);
  const baseSeed = Number.isFinite(options.seed)
    ? (Math.trunc(options.seed) >>> 0)
    : hashString(`${themeKey}:${difficulty}:${prompt || 'lokarta'}`) >>> 0;
  const mutations = clamp(Math.round(options.mutations ?? 8), 1, 24);

  let best = null;
  for (let i = 0; i < mutations; i++) {
    const candidateSeed = (baseSeed + i * 7919) >>> 0;
    const pack = buildCandidate({ seed: candidateSeed, themeKey, difficulty, prompt });
    const quality = scorePack(pack);
    if (!best || quality.score > best.quality.score) {
      best = { pack, quality, seed: candidateSeed, variant: i };
    }
  }

  // Ensure the returned pack validates; normalization guarantees shape, but
  // validation also catches any regression in placement logic.
  const validation = validatePack(best.pack);
  if (!validation.valid) {
    throw new Error(`Local generator produced an invalid pack:\n- ${validation.errors.join('\n- ')}`);
  }

  return {
    pack: best.pack,
    quality: {
      ...best.quality,
      variant: best.variant,
      seed: best.seed,
      baseSeed,
      requestedSeed: options.seed ?? null,
    },
    seed: best.seed,
  };
}

/**
 * Deterministic helpers used by the UI preview.
 */
export function levelTileStats(level) {
  const counts = { floor: 0, wall: 0, stairs: 0, door: 0 };
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const tile = level.tiles?.[y]?.[x] ?? TILE.WALL;
      if (tile === TILE.FLOOR) counts.floor++;
      else if (tile === TILE.WALL) counts.wall++;
      else if (tile === TILE.STAIRS) counts.stairs++;
      else if (tile === TILE.DOOR) counts.door++;
    }
  }
  return counts;
}

export function describeGeneratedPack(pack) {
  const enemies = pack.enemies.length;
  const levels = pack.levels.length;
  const placements = pack.levels.reduce((sum, level) => sum + level.placements.length, 0);
  return `${pack.name} - ${enemies} enemies, ${levels} level${levels === 1 ? '' : 's'}, ${placements} placements`;
}

export { titleCase };
