/**
 * Lokarta Forge - Pack schema, validation, and normalization.
 *
 * This module is intentionally pure and import-safe in Node so the static
 * browser edition's tests can exercise the same logic the UI uses.
 */

export const PACK_SCHEMA = 'lokarta.forge.pack/v1';
export const MAP_WIDTH = 40;
export const MAP_HEIGHT = 40;

export const BEHAVIORS = ['melee', 'ranged', 'boss'];
export const LOOT_TIERS = ['common', 'rare', 'epic', 'legendary'];
export const SPRITE_KINDS = ['painted', 'uploaded', 'procedural'];

export const TILE = {
  FLOOR: 0,
  WALL: 1,
  STAIRS: 2,
  DOOR: 3,
};

export const THEME_PRESETS = {
  ember_crypt: {
    name: 'Ember Crypt',
    biome: 'crypt',
    palette: ['#1a1016', '#4a2320', '#b4402c', '#f0a04b', '#ffd27a'],
    enemyNames: ['Ember Wisp', 'Cinder Ghoul', 'Ashen Warden', 'Coal Hound', 'Flamebound Cultist'],
  },
  frozen_catacombs: {
    name: 'Frozen Catacombs',
    biome: 'catacombs',
    palette: ['#0b1420', '#16354d', '#2e6f95', '#7fd4e8', '#d9f7ff'],
    enemyNames: ['Frost Wraith', 'Rime Skeleton', 'Glacier Sentinel', 'Hollow Choir', 'Icebound Zealot'],
  },
  shadow_vaults: {
    name: 'Shadow Vaults',
    biome: 'shadow',
    palette: ['#0d0818', '#241338', '#5b2a86', '#a855f7', '#e9d5ff'],
    enemyNames: ['Umbral Stalker', 'Void Acolyte', 'Nightglass Knight', 'Whisper Shade', 'Dusk Oracle'],
  },
  abyssal_sanctum: {
    name: 'Abyssal Sanctum',
    biome: 'abyss',
    palette: ['#150808', '#3b0d0d', '#7f1d1d', '#ef4444', '#fca5a5'],
    enemyNames: ['Bloodbound Horror', 'Abyss Herald', 'Flesh Golem', 'Void Maw', 'Ruin Priest'],
  },
};

const DEFAULT_SPRITE = { kind: 'procedural', dataUrl: null };

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = value => Number.isInteger(value);
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function hashString(input) {
  const text = String(input ?? '');
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function deriveId(prefix, seed, index = 0) {
  return `${prefix}-${seed >>> 0}-${index}`;
}

function normalizeSprite(sprite) {
  if (!isObject(sprite)) return { ...DEFAULT_SPRITE };
  const kind = SPRITE_KINDS.includes(sprite.kind) ? sprite.kind : 'procedural';
  const dataUrl = typeof sprite.dataUrl === 'string' && sprite.dataUrl.startsWith('data:image/')
    ? sprite.dataUrl
    : null;
  return { kind: dataUrl ? kind : 'procedural', dataUrl };
}

function normalizeStats(stats) {
  const source = isObject(stats) ? stats : {};
  return {
    hp: clamp(Math.round(isFiniteNumber(source.hp) ? source.hp : 35), 1, 100000),
    attack: clamp(Math.round(isFiniteNumber(source.attack) ? source.attack : 6), 0, 100000),
    defense: clamp(Math.round(isFiniteNumber(source.defense) ? source.defense : 1), 0, 100000),
    moveCadence: clamp(isFiniteNumber(source.moveCadence) ? source.moveCadence : 0.9, 0.2, 10),
    attackCadence: clamp(isFiniteNumber(source.attackCadence) ? source.attackCadence : 1.6, 0.2, 10),
  };
}

function normalizeTiles(tiles) {
  const matrix = [];
  for (let y = 0; y < MAP_HEIGHT; y++) {
    const row = [];
    for (let x = 0; x < MAP_WIDTH; x++) {
      const value = Array.isArray(tiles) && Array.isArray(tiles[y]) ? tiles[y][x] : TILE.WALL;
      row.push(isInt(value) && value >= 0 && value <= 3 ? value : TILE.WALL);
    }
    matrix.push(row);
  }
  return matrix;
}

function isWalkableTile(value) {
  return value === TILE.FLOOR || value === TILE.STAIRS || value === TILE.DOOR;
}

function findNearestWalkable(matrix, origin, fallback = { x: 1, y: 1 }) {
  const startX = isInt(origin?.x) ? clamp(origin.x, 0, MAP_WIDTH - 1) : fallback.x;
  const startY = isInt(origin?.y) ? clamp(origin.y, 0, MAP_HEIGHT - 1) : fallback.y;
  if (isWalkableTile(matrix[startY]?.[startX])) return { x: startX, y: startY };

  const seen = new Set([`${startX},${startY}`]);
  const queue = [{ x: startX, y: startY }];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= MAP_WIDTH || ny >= MAP_HEIGHT) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (isWalkableTile(matrix[ny][nx])) return { x: nx, y: ny };
      queue.push({ x: nx, y: ny });
    }
  }
  return { x: fallback.x, y: fallback.y };
}

function normalizePoint(matrix, point, fallback) {
  const found = findNearestWalkable(matrix, point, fallback);
  return { x: clamp(found.x, 0, MAP_WIDTH - 1), y: clamp(found.y, 0, MAP_HEIGHT - 1) };
}

/**
 * Validate a pack and return actionable, path-based errors.
 * @param {any} pack
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePack(pack) {
  const errors = [];

  if (!isObject(pack)) {
    return { valid: false, errors: ['Pack must be a JSON object.'] };
  }
  if (pack.schema !== PACK_SCHEMA) {
    errors.push(`schema must be "${PACK_SCHEMA}" (received ${JSON.stringify(pack.schema)}).`);
  }
  if (typeof pack.id !== 'string' || !pack.id.trim()) {
    errors.push('id must be a non-empty string.');
  }
  if (typeof pack.name !== 'string' || !pack.name.trim()) {
    errors.push('name must be a non-empty string.');
  }
  if (pack.description !== undefined && typeof pack.description !== 'string') {
    errors.push('description must be a string when present.');
  }

  if (!isObject(pack.theme)) {
    errors.push('theme must be an object.');
  } else {
    if (typeof pack.theme.name !== 'string' || !pack.theme.name.trim()) {
      errors.push('theme.name must be a non-empty string.');
    }
    if (!Array.isArray(pack.theme.palette) || pack.theme.palette.length === 0) {
      errors.push('theme.palette must be a non-empty array of color strings.');
    } else {
      pack.theme.palette.forEach((color, i) => {
        if (typeof color !== 'string' || !/^#[0-9a-f]{3,8}$/i.test(color)) {
          errors.push(`theme.palette[${i}] must be a hex color string.`);
        }
      });
    }
    if (typeof pack.theme.biome !== 'string' || !pack.theme.biome.trim()) {
      errors.push('theme.biome must be a non-empty string.');
    }
  }

  const enemyIds = new Set();
  if (!Array.isArray(pack.enemies) || pack.enemies.length === 0) {
    errors.push('enemies must be a non-empty array.');
  } else {
    pack.enemies.forEach((enemy, i) => {
      const path = `enemies[${i}]`;
      if (!isObject(enemy)) {
        errors.push(`${path} must be an object.`);
        return;
      }
      if (typeof enemy.id !== 'string' || !enemy.id.trim()) {
        errors.push(`${path}.id must be a non-empty string.`);
      } else if (enemyIds.has(enemy.id)) {
        errors.push(`${path}.id "${enemy.id}" is duplicated.`);
      } else {
        enemyIds.add(enemy.id);
      }
      if (typeof enemy.name !== 'string' || !enemy.name.trim()) {
        errors.push(`${path}.name must be a non-empty string.`);
      }
      if (!BEHAVIORS.includes(enemy.behavior)) {
        errors.push(`${path}.behavior must be one of ${BEHAVIORS.join(', ')}.`);
      }
      if (!isObject(enemy.stats)) {
        errors.push(`${path}.stats must be an object.`);
      } else {
        const numericFields = ['hp', 'attack', 'defense', 'moveCadence', 'attackCadence'];
        for (const field of numericFields) {
          if (!isFiniteNumber(enemy.stats[field])) {
            errors.push(`${path}.stats.${field} must be a finite number.`);
          }
        }
        if (isFiniteNumber(enemy.stats.hp) && (enemy.stats.hp < 1 || enemy.stats.hp > 100000)) {
          errors.push(`${path}.stats.hp must be between 1 and 100000.`);
        }
        if (isFiniteNumber(enemy.stats.attack) && (enemy.stats.attack < 0 || enemy.stats.attack > 100000)) {
          errors.push(`${path}.stats.attack must be between 0 and 100000.`);
        }
        if (isFiniteNumber(enemy.stats.defense) && (enemy.stats.defense < 0 || enemy.stats.defense > 100000)) {
          errors.push(`${path}.stats.defense must be between 0 and 100000.`);
        }
        for (const field of ['moveCadence', 'attackCadence']) {
          if (isFiniteNumber(enemy.stats[field]) && (enemy.stats[field] < 0.2 || enemy.stats[field] > 10)) {
            errors.push(`${path}.stats.${field} must be between 0.2 and 10 seconds.`);
          }
        }
      }
      if (!isObject(enemy.sprite)) {
        errors.push(`${path}.sprite must be an object.`);
      } else {
        if (!SPRITE_KINDS.includes(enemy.sprite.kind)) {
          errors.push(`${path}.sprite.kind must be one of ${SPRITE_KINDS.join(', ')}.`);
        }
        if (enemy.sprite.dataUrl !== null && enemy.sprite.dataUrl !== undefined) {
          if (typeof enemy.sprite.dataUrl !== 'string' || !enemy.sprite.dataUrl.startsWith('data:image/')) {
            errors.push(`${path}.sprite.dataUrl must be null or an image data URL.`);
          }
        }
      }
      if (!LOOT_TIERS.includes(enemy.lootTier)) {
        errors.push(`${path}.lootTier must be one of ${LOOT_TIERS.join(', ')}.`);
      }
    });
  }

  const levelIds = new Set();
  if (!Array.isArray(pack.levels) || pack.levels.length === 0) {
    errors.push('levels must be a non-empty array.');
  } else {
    pack.levels.forEach((level, i) => {
      const path = `levels[${i}]`;
      if (!isObject(level)) {
        errors.push(`${path} must be an object.`);
        return;
      }
      if (typeof level.id !== 'string' || !level.id.trim()) {
        errors.push(`${path}.id must be a non-empty string.`);
      } else if (levelIds.has(level.id)) {
        errors.push(`${path}.id "${level.id}" is duplicated.`);
      } else {
        levelIds.add(level.id);
      }
      if (typeof level.name !== 'string' || !level.name.trim()) {
        errors.push(`${path}.name must be a non-empty string.`);
      }
      if (!isInt(level.floorNumber) || level.floorNumber < 1 || level.floorNumber > 20) {
        errors.push(`${path}.floorNumber must be an integer between 1 and 20.`);
      }
      if (!isInt(level.seed)) {
        errors.push(`${path}.seed must be an integer.`);
      }

      if (!Array.isArray(level.tiles) || level.tiles.length !== MAP_HEIGHT) {
        errors.push(`${path}.tiles must contain exactly ${MAP_HEIGHT} rows.`);
      } else {
        const rowsValid = level.tiles.every((row, y) => {
          if (!Array.isArray(row) || row.length !== MAP_WIDTH) {
            errors.push(`${path}.tiles[${y}] must contain exactly ${MAP_WIDTH} columns.`);
            return false;
          }
          return row.every((value, x) => {
            if (!isInt(value) || value < 0 || value > 3) {
              errors.push(`${path}.tiles[${y}][${x}] must be an integer tile id (0-3).`);
              return false;
            }
            return true;
          });
        });
        if (!rowsValid) {
          // Individual errors above are enough.
        }
      }

      const spawnValid = isObject(level.spawn) && isInt(level.spawn.x) && isInt(level.spawn.y)
        && level.spawn.x >= 0 && level.spawn.x < MAP_WIDTH && level.spawn.y >= 0 && level.spawn.y < MAP_HEIGHT;
      if (!spawnValid) {
        errors.push(`${path}.spawn must be an in-bounds {x,y} integer point.`);
      } else if (Array.isArray(level.tiles?.[level.spawn.y]) && !isWalkableTile(level.tiles[level.spawn.y][level.spawn.x])) {
        errors.push(`${path}.spawn (${level.spawn.x},${level.spawn.y}) must be on a walkable tile.`);
      }

      const exitValid = isObject(level.exit) && isInt(level.exit.x) && isInt(level.exit.y)
        && level.exit.x >= 0 && level.exit.x < MAP_WIDTH && level.exit.y >= 0 && level.exit.y < MAP_HEIGHT;
      if (!exitValid) {
        errors.push(`${path}.exit must be an in-bounds {x,y} integer point.`);
      } else if (Array.isArray(level.tiles?.[level.exit.y]) && !isWalkableTile(level.tiles[level.exit.y][level.exit.x])) {
        errors.push(`${path}.exit (${level.exit.x},${level.exit.y}) must be on a walkable tile or stairs.`);
      }

      if (!Array.isArray(level.placements)) {
        errors.push(`${path}.placements must be an array.`);
      } else {
        level.placements.forEach((placement, j) => {
          const ppath = `${path}.placements[${j}]`;
          if (!isObject(placement)) {
            errors.push(`${ppath} must be an object.`);
            return;
          }
          if (typeof placement.enemyId !== 'string' || !enemyIds.has(placement.enemyId)) {
            errors.push(`${ppath}.enemyId must reference an enemy in this pack.`);
          }
          if (!isInt(placement.x) || !isInt(placement.y)
            || placement.x < 0 || placement.x >= MAP_WIDTH
            || placement.y < 0 || placement.y >= MAP_HEIGHT) {
            errors.push(`${ppath} must have in-bounds integer x and y.`);
          } else if (Array.isArray(level.tiles?.[placement.y]) && !isWalkableTile(level.tiles[placement.y][placement.x])) {
            errors.push(`${ppath} (${placement.x},${placement.y}) must be on a walkable tile.`);
          }
        });
      }
    });
  }

  return { valid: errors.length === 0, errors };
}

export function assertValidPack(pack) {
  const result = validatePack(pack);
  if (!result.valid) {
    throw new Error(`Invalid Forge pack:\n- ${result.errors.join('\n- ')}`);
  }
  return pack;
}

/**
 * Fill defaults and clamp unsafe values. Never mutates the input.
 * @param {any} pack
 * @param {{ seed?: number }} [options]
 * @returns {object}
 */
export function normalizePack(pack, options = {}) {
  const source = isObject(pack) ? pack : {};
  const baseSeed = isInt(options.seed)
    ? options.seed
    : isInt(source.levels?.[0]?.seed)
      ? source.levels[0].seed
      : hashString(`${source.id ?? 'pack'}:${source.name ?? ''}`);

  const sourceTheme = isObject(source.theme) ? source.theme : {};
  const preset = THEME_PRESETS[sourceTheme.biome] || THEME_PRESETS.ember_crypt;
  const palette = Array.isArray(sourceTheme.palette)
    ? sourceTheme.palette.filter(color => typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color))
    : [];
  const theme = {
    name: typeof sourceTheme.name === 'string' && sourceTheme.name.trim() ? sourceTheme.name : preset.name,
    biome: typeof sourceTheme.biome === 'string' && sourceTheme.biome.trim() ? sourceTheme.biome : preset.biome,
    palette: palette.length > 0 ? palette : [...preset.palette],
  };

  const enemies = (Array.isArray(source.enemies) ? source.enemies : []).map((enemy, i) => {
    const raw = isObject(enemy) ? enemy : {};
    return {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : deriveId('enemy', baseSeed, i),
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : `Forged Enemy ${i + 1}`,
      behavior: BEHAVIORS.includes(raw.behavior) ? raw.behavior : 'melee',
      stats: normalizeStats(raw.stats),
      sprite: normalizeSprite(raw.sprite),
      lootTier: LOOT_TIERS.includes(raw.lootTier) ? raw.lootTier : 'common',
    };
  });

  const enemyIds = new Set(enemies.map(enemy => enemy.id));
  const levels = (Array.isArray(source.levels) ? source.levels : []).map((level, i) => {
    const raw = isObject(level) ? level : {};
    const tiles = normalizeTiles(raw.tiles);
    const leadSeed = isInt(raw.seed) ? raw.seed : baseSeed + i;
    const spawn = normalizePoint(tiles, raw.spawn, { x: 2, y: 2 });
    tiles[spawn.y][spawn.x] = TILE.FLOOR;
    const exit = normalizePoint(tiles, raw.exit, { x: MAP_WIDTH - 3, y: MAP_HEIGHT - 3 });
    tiles[exit.y][exit.x] = TILE.STAIRS;

    const placements = [];
    const seenPlacements = new Set();
    if (Array.isArray(raw.placements)) {
      for (const placement of raw.placements) {
        if (!isObject(placement) || !enemyIds.has(placement.enemyId)) continue;
        const point = normalizePoint(tiles, placement, spawn);
        if ((point.x === spawn.x && point.y === spawn.y) || (point.x === exit.x && point.y === exit.y)) {
          continue;
        }
        const key = `${point.x},${point.y}`;
        if (seenPlacements.has(key)) continue;
        seenPlacements.add(key);
        placements.push({ enemyId: placement.enemyId, x: point.x, y: point.y });
      }
    }

    return {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : deriveId('level', leadSeed, i),
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : `Forged Level ${i + 1}`,
      floorNumber: clamp(isInt(raw.floorNumber) ? raw.floorNumber : 1, 1, 20),
      seed: leadSeed,
      tiles,
      spawn,
      exit,
      placements,
    };
  });

  return {
    schema: PACK_SCHEMA,
    id: typeof source.id === 'string' && source.id.trim()
      ? source.id
      : deriveId('pack', baseSeed),
    name: typeof source.name === 'string' && source.name.trim() ? source.name : 'Forged Pack',
    description: typeof source.description === 'string' ? source.description : '',
    theme,
    enemies,
    levels,
  };
}

/**
 * Serialize a pack and parse it back, then validate. Useful for import/export
 * round-trip checks in tests and UI.
 */
export function roundTripPack(pack) {
  const json = JSON.stringify(normalizePack(pack));
  const parsed = JSON.parse(json);
  assertValidPack(parsed);
  return { pack: parsed, json };
}
