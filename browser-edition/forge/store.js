/**
 * Lokarta Forge - namespaced local persistence.
 *
 * Everything Forge-related lives under `lokarta.forge.*` in localStorage and
 * shipped packs are fetched read-only from ./packs/. Normal game saves use a
 * different namespace and are never touched by this module.
 */

import { normalizePack, validatePack } from './schema.js';

export const FORGE_PREFIX = 'lokarta.forge.';
export const FORGE_KEYS = {
  PACKS: `${FORGE_PREFIX}packs`,
  SETTINGS: `${FORGE_PREFIX}settings`,
};

const memory = new Map();

function storageAvailable() {
  try {
    return typeof globalThis !== 'undefined' && Boolean(globalThis.localStorage);
  } catch {
    return false;
  }
}

function readRaw(key) {
  if (storageAvailable()) {
    try {
      return globalThis.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return memory.has(key) ? memory.get(key) : null;
}

function writeRaw(key, value) {
  if (storageAvailable()) {
    try {
      globalThis.localStorage.setItem(key, value);
      return;
    } catch {
      // Fall back to memory when localStorage is unavailable or full.
    }
  }
  memory.set(key, value);
}

export function readJson(key, fallback) {
  const raw = readRaw(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJson(key, value) {
  writeRaw(key, JSON.stringify(value));
}

export function loadUserPacks() {
  const packs = readJson(FORGE_KEYS.PACKS, []);
  if (!Array.isArray(packs)) return [];
  const valid = [];
  for (const pack of packs) {
    try {
      const normalized = normalizePack(pack);
      if (validatePack(normalized).valid) valid.push(normalized);
    } catch {
      // Skip corrupt records rather than breaking the Forge UI.
    }
  }
  return valid;
}

export function saveUserPack(pack) {
  const normalized = normalizePack(pack);
  const validation = validatePack(normalized);
  if (!validation.valid) {
    throw new Error(`Cannot save invalid pack: ${validation.errors.join('; ')}`);
  }
  const packs = loadUserPacks();
  const index = packs.findIndex(item => item.id === normalized.id);
  if (index >= 0) packs[index] = normalized;
  else packs.push(normalized);
  writeJson(FORGE_KEYS.PACKS, packs);
  return normalized;
}

export function deleteUserPack(id) {
  const packs = loadUserPacks().filter(pack => pack.id !== id);
  writeJson(FORGE_KEYS.PACKS, packs);
  return packs;
}

export const DEFAULT_FORGE_SETTINGS = {
  mode: 'auto',
  theme: 'ember_crypt',
  difficulty: 2,
  seed: '',
  prompt: '',
  api: {
    // OpenCode.ai (OpenCode Zen) exposes an OpenAI-compatible endpoint.
    // deepseek-v4.1-flash-free is one of the currently free chat models.
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    model: 'deepseek-v4.1-flash-free',
    apiKey: '',
  },
};

export function loadForgeSettings() {
  const stored = readJson(FORGE_KEYS.SETTINGS, null);
  if (!stored || typeof stored !== 'object') {
    return JSON.parse(JSON.stringify(DEFAULT_FORGE_SETTINGS));
  }
  return {
    ...DEFAULT_FORGE_SETTINGS,
    ...stored,
    api: {
      ...DEFAULT_FORGE_SETTINGS.api,
      ...(stored.api && typeof stored.api === 'object' ? stored.api : {}),
    },
  };
}

export function saveForgeSettings(settings) {
  const merged = {
    ...loadForgeSettings(),
    ...(settings && typeof settings === 'object' ? settings : {}),
    api: {
      ...loadForgeSettings().api,
      ...(settings?.api && typeof settings.api === 'object' ? settings.api : {}),
    },
  };
  writeJson(FORGE_KEYS.SETTINGS, merged);
  return merged;
}

export function clearForgeStorage() {
  if (storageAvailable()) {
    try {
      for (const key of Object.values(FORGE_KEYS)) {
        globalThis.localStorage.removeItem(key);
      }
    } catch {
      // Ignore.
    }
  }
  memory.clear();
}

async function defaultFetchJson(url) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

/**
 * Load the curated packs shipped alongside the static edition.
 * @param {{ fetchImpl?: Function, indexUrl?: string|URL }} [options]
 * @returns {Promise<{ packs: object[], errors: string[] }>}
 */
export async function loadShippedPacks(options = {}) {
  const fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) return { packs: [], errors: ['fetch is unavailable.'] };

  const indexUrl = options.indexUrl || new URL('./packs/index.json', import.meta.url).href;
  const errors = [];
  let index;
  try {
    const response = await fetchImpl(indexUrl, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    index = await response.json();
  } catch (error) {
    return { packs: [], errors: [`Unable to load shipped pack index: ${error instanceof Error ? error.message : String(error)}`] };
  }

  const files = Array.isArray(index) ? index : Array.isArray(index.packs) ? index.packs : [];
  const baseUrl = typeof indexUrl === 'string' ? indexUrl.replace(/[^/]*$/, '') : '';
  const packs = [];
  for (const file of files) {
    try {
      const url = typeof file === 'string' && /^https?:/i.test(file) ? file : `${baseUrl}${file}`;
      const response = await fetchImpl(url, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.json();
      const pack = normalizePack(raw);
      const validation = validatePack(pack);
      if (!validation.valid) throw new Error(validation.errors.join('; '));
      packs.push(pack);
    } catch (error) {
      errors.push(`Failed to load ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { packs, errors };
}

/**
 * Shipped packs first, then user packs (user copy wins on duplicate IDs).
 */
export async function loadAllPacks(options = {}) {
  const shipped = await loadShippedPacks(options);
  const user = loadUserPacks();
  const byId = new Map();
  for (const pack of shipped.packs) byId.set(pack.id, { pack, source: 'shipped' });
  for (const pack of user) byId.set(pack.id, { pack, source: 'user' });
  return {
    entries: [...byId.values()],
    errors: shipped.errors,
  };
}
