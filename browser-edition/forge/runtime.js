/**
 * Lokarta Forge - runtime bridge.
 *
 * Converts a Forge pack/level into the floor shape consumed by the existing
 * game client, worker, and Canvas renderer. Custom enemies are mapped onto the
 * engine's existing melee/ranged/boss behaviour types while keeping their
 * display name, stats, and sprite data.
 */

import { generateFloor } from '../floor-generator.js';
import { normalizePack, validatePack } from './schema.js';

export const BEHAVIOR_TO_ENGINE_TYPE = {
  melee: 'crypt_skeleton',
  ranged: 'shadow_cultist',
  boss: 'abyssal_overlord',
};

export function mapBehaviorToEngineType(behavior) {
  return BEHAVIOR_TO_ENGINE_TYPE[behavior] || BEHAVIOR_TO_ENGINE_TYPE.melee;
}

function isWalkable(tile) {
  return tile === 0 || tile === 2 || tile === 3;
}

function inBounds(x, y, width = 40, height = 40) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}

function bfsReach(tiles, start) {
  const reachable = new Set();
  if (!tiles?.[start.y] || !isWalkable(tiles[start.y][start.x])) return reachable;
  const queue = [{ x: start.x, y: start.y }];
  reachable.add(`${start.x},${start.y}`);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!inBounds(nx, ny, tiles[0].length, tiles.length)) continue;
      const key = `${nx},${ny}`;
      if (reachable.has(key) || !isWalkable(tiles[ny][nx])) continue;
      reachable.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return reachable;
}

/**
 * Choose custom sprite data when present, otherwise procedural drawing.
 */
export function selectMonsterSprite(monster) {
  const dataUrl = monster?.spriteDataUrl;
  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
    return { kind: 'custom', dataUrl, fallback: false };
  }
  return { kind: 'procedural', dataUrl: null, fallback: true };
}

/**
 * Build a playable engine floor from a pack and one of its levels.
 * @param {object} pack
 * @param {object} level
 * @returns {object}
 */
export function buildPlayableFloor(pack, level) {
  const normalized = normalizePack(pack);
  const validation = validatePack(normalized);
  if (!validation.valid) {
    throw new Error(`Cannot build floor from invalid pack:\n- ${validation.errors.join('\n- ')}`);
  }

  const normalizedLevel = normalized.levels.find(item => item.id === level?.id)
    || normalized.levels.find((item, index) => index === normalized.levels.indexOf(level))
    || normalized.levels[0];
  const enemyById = new Map(normalized.enemies.map(enemy => [enemy.id, enemy]));
  const tiles = normalizedLevel.tiles.map(row => [...row]);
  const base = generateFloor(normalizedLevel.floorNumber, normalizedLevel.seed);

  const monsters = normalizedLevel.placements
    .map((placement, index) => {
      const enemy = enemyById.get(placement.enemyId);
      if (!enemy) return null;
      const engineType = mapBehaviorToEngineType(enemy.behavior);
      const isBoss = enemy.behavior === 'boss';
      const spriteDataUrl = enemy.sprite?.dataUrl || null;
      return {
        id: `forge_${normalizedLevel.id}_${index + 1}`,
        type: engineType,
        behavior: enemy.behavior,
        forgeEnemyId: enemy.id,
        name: enemy.name,
        x: placement.x,
        y: placement.y,
        hp: enemy.stats.hp,
        max_hp: enemy.stats.hp,
        attack: enemy.stats.attack,
        defense: enemy.stats.defense,
        attackCadence: enemy.stats.attackCadence,
        moveCadence: enemy.stats.moveCadence,
        lootTier: enemy.lootTier,
        spriteDataUrl,
        facing: 'down',
        isAggroed: false,
        attackCooldown: 0,
        moveCooldown: 0,
        visible: false,
        isBoss,
      };
    })
    .filter(Boolean);

  const items = (base.items || [])
    .filter(item => isWalkable(tiles[item.y]?.[item.x]))
    .filter(item => !(item.x === normalizedLevel.spawn.x && item.y === normalizedLevel.spawn.y))
    .map(item => ({ ...item }));

  const lights = (base.ambient_lights || [])
    .filter(light => inBounds(light.x, light.y, tiles[0].length, tiles.length))
    .map(light => ({ ...light }));
  lights.push({ x: normalizedLevel.spawn.x, y: normalizedLevel.spawn.y, radius: 4, color: '#ff8800' });
  lights.push({ x: normalizedLevel.exit.x, y: normalizedLevel.exit.y, radius: 5, color: '#38bdf8' });

  return {
    floor_number: normalizedLevel.floorNumber,
    id: `forge:${normalized.id}:${normalizedLevel.id}`,
    name: `${normalized.name} - ${normalizedLevel.name}`,
    biome: normalized.theme.name,
    biome_name: normalized.theme.name,
    width: tiles[0].length,
    height: tiles.length,
    tiles,
    tile_matrix: tiles,
    spawn_coords: { ...normalizedLevel.spawn },
    entrance: { ...normalizedLevel.spawn },
    stairs_down_coords: { ...normalizedLevel.exit },
    exit: { ...normalizedLevel.exit },
    monsters,
    spawns: monsters,
    items,
    initial_loot: items,
    ambient_lights: lights,
    forgePackId: normalized.id,
    forgeLevelId: normalizedLevel.id,
  };
}

/**
 * Structural/playability check used by tests and the launch button.
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePlayableFloor(floor) {
  const errors = [];
  if (!floor || !Array.isArray(floor.tiles) || floor.tiles.length === 0) {
    return { valid: false, errors: ['floor.tiles is missing.'] };
  }
  const height = floor.tiles.length;
  const width = floor.tiles[0]?.length || 0;
  if (width !== 40 || height !== 40) errors.push(`floor must be 40x40 (received ${width}x${height}).`);

  const spawn = floor.spawn_coords;
  const exit = floor.exit || floor.stairs_down_coords;
  if (!inBounds(spawn?.x, spawn?.y, width, height)) errors.push('spawn is out of bounds.');
  else if (!isWalkable(floor.tiles[spawn.y][spawn.x])) errors.push('spawn is not on a walkable tile.');
  if (!inBounds(exit?.x, exit?.y, width, height)) errors.push('exit is out of bounds.');
  else if (!isWalkable(floor.tiles[exit.y][exit.x])) errors.push('exit is not on a walkable tile.');

  if (errors.length === 0) {
    const reachable = bfsReach(floor.tiles, spawn);
    if (!reachable.has(`${exit.x},${exit.y}`)) errors.push('exit is not reachable from spawn.');
    for (const monster of floor.monsters || []) {
      if (!inBounds(monster.x, monster.y, width, height)) errors.push(`monster ${monster.id} is out of bounds.`);
      else if (!isWalkable(floor.tiles[monster.y][monster.x])) errors.push(`monster ${monster.id} is inside a wall.`);
      else if (!reachable.has(`${monster.x},${monster.y}`)) errors.push(`monster ${monster.id} is unreachable.`);
      if (!Number.isFinite(monster.hp) || monster.hp <= 0) errors.push(`monster ${monster.id} has invalid hp.`);
    }
  }
  if (!Array.isArray(floor.monsters) || floor.monsters.length === 0) {
    errors.push('floor has no monsters.');
  }
  return { valid: errors.length === 0, errors };
}

export default buildPlayableFloor;
