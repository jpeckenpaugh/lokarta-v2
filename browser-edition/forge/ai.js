/**
 * Lokarta Forge - AI adapter.
 *
 * Modes:
 *   local  - deterministic local generator only.
 *   auto   - browser Prompt API, then OpenAI-compatible endpoint, then local.
 *   prompt - browser Prompt API only (local fallback if unavailable/failing).
 *   api    - OpenAI-compatible chat-completions (local fallback on failure).
 *
 * No key is ever stored in source. Settings live in localStorage under
 * `lokarta.forge.settings` (see ./store.js).
 */

import { generateLocalPack, generateLevelForPack } from './generator.js';
import { MAP_HEIGHT, MAP_WIDTH, normalizePack, validatePack } from './schema.js';

export const AI_MODES = ['local', 'auto', 'prompt', 'api'];

export function buildAIPrompt({ prompt, theme, difficulty, seed }) {
  const userPrompt = String(prompt || 'A dangerous forgotten dungeon').slice(0, 1200);
  return [
    'You are the Lokarta Forge, a dungeon design assistant.',
    'Return ONLY a single JSON object. No markdown, no commentary.',
    'The object MUST use this v1 schema:',
    JSON.stringify({
      schema: 'lokarta.forge.pack/v1',
      id: 'pack-...',
      name: 'Pack name',
      description: 'One sentence.',
      theme: { name: 'Theme name', palette: ['#111111', '#333333', '#aa5500'], biome: 'crypt' },
      enemies: [{
        id: 'enemy-...',
        name: 'Enemy name',
        behavior: 'melee | ranged | boss',
        stats: { hp: 40, attack: 8, defense: 2, moveCadence: 0.9, attackCadence: 1.6 },
        sprite: { kind: 'procedural', dataUrl: null },
        lootTier: 'common | rare | epic | legendary',
      }],
      levels: [{
        id: 'level-...',
        name: 'Level name',
        floorNumber: 1,
        seed: 12345,
        tiles: 'optional 40x40 integer matrix; omit to let the local engine build it',
        spawn: { x: 2, y: 2 },
        exit: { x: 35, y: 35 },
        placements: [{ enemyId: 'enemy-...', x: 10, y: 10 }],
      }],
    }, null, 0),
    `Theme hint: ${theme || 'ember_crypt'}. Difficulty 1-5: ${difficulty || 2}. Seed hint: ${seed ?? 'any'}.`,
    'Include at least 2 enemies and 1 level. Tile ids: 0 floor, 1 wall, 2 stairs, 3 door.',
    'If you cannot produce the full 40x40 tiles matrix, omit `tiles` (or set it to null) and'
      + ' the local engine will build a valid layout from the seed.',
    `Player prompt: ${userPrompt}`,
  ].join('\n');
}

function stripCodeFences(text) {
  return String(text || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
}

/**
 * Extract the first valid JSON object from an AI response.
 * @param {string} text
 * @returns {object|null}
 */
export function extractFirstJsonObject(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  if (typeof text !== 'string') return null;

  const direct = stripCodeFences(text);
  try {
    const parsed = JSON.parse(direct);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Fall through to balanced-brace scanning.
  }

  for (let start = direct.indexOf('{'); start !== -1; start = direct.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < direct.length; i++) {
      const ch = direct[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(direct.slice(start, i + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
          } catch {
            // Keep looking.
          }
          break;
        }
      }
    }
  }
  return null;
}

function validLevelTiles(level) {
  return Boolean(
    level
    && Array.isArray(level.tiles)
    && level.tiles.length === MAP_HEIGHT
    && level.tiles.every(row => Array.isArray(row) && row.length === MAP_WIDTH)
  );
}

/**
 * Accept a possibly-partial AI pack and complete it with deterministic local
 * layout data where the model omitted a valid 40x40 matrix.
 */
export function coerceAIPack(raw, { seed, theme, difficulty } = {}) {
  const draft = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  const baseSeed = Number.isFinite(seed) ? Math.trunc(seed) : 1337;
  if (!Array.isArray(draft.enemies) || draft.enemies.length === 0) {
    throw new Error('AI response did not include any enemies.');
  }
  draft.schema = 'lokarta.forge.pack/v1';
  draft.id = draft.id || `pack-ai-${baseSeed}`;
  draft.name = draft.name || 'AI Forged Pack';
  draft.theme = {
    name: draft.theme?.name || (theme ? String(theme) : 'AI Forge'),
    biome: draft.theme?.biome || (theme || 'crypt'),
    palette: Array.isArray(draft.theme?.palette) && draft.theme.palette.length > 0
      ? draft.theme.palette
      : ['#111111', '#333333', '#aa5500'],
  };
  if (!Array.isArray(draft.levels) || draft.levels.length === 0) {
    draft.levels = [{
      id: `level-ai-${baseSeed}`,
      name: 'Forged Descent',
      floorNumber: 1,
      seed: baseSeed,
      spawn: { x: 2, y: 2 },
      exit: { x: 35, y: 35 },
      placements: [],
    }];
  }

  draft.levels = draft.levels.map((level, index) => {
    const rawLevel = level && typeof level === 'object' ? level : {};
    const levelSeed = Number.isFinite(rawLevel.seed) ? Math.trunc(rawLevel.seed) : baseSeed + index;
    const floorNumber = Number.isFinite(rawLevel.floorNumber)
      ? Math.max(1, Math.min(20, Math.round(rawLevel.floorNumber)))
      : 1;
    if (validLevelTiles(rawLevel)) return { ...rawLevel, seed: levelSeed, floorNumber };

    const generated = generateLevelForPack({
      seed: levelSeed,
      floorNumber,
      enemies: draft.enemies,
      name: rawLevel.name,
      id: rawLevel.id,
    });
    return {
      ...rawLevel,
      id: rawLevel.id || generated.id,
      name: rawLevel.name || generated.name,
      floorNumber,
      seed: levelSeed,
      tiles: generated.tiles,
      spawn: rawLevel.spawn || generated.spawn,
      exit: rawLevel.exit || generated.exit,
      placements: Array.isArray(rawLevel.placements) && rawLevel.placements.length > 0
        ? rawLevel.placements
        : generated.placements,
    };
  });

  const pack = normalizePack(draft, { seed: baseSeed });

  // AI packs without placements still need something to fight.
  for (const level of pack.levels) {
    if (level.placements.length === 0) {
      const generated = generateLevelForPack({
        seed: level.seed,
        floorNumber: level.floorNumber,
        enemies: pack.enemies,
        name: level.name,
        id: level.id,
      });
      level.placements = generated.placements;
    }
  }

  const validation = validatePack(pack);
  if (!validation.valid) {
    throw new Error(`AI pack failed validation: ${validation.errors.join('; ')}`);
  }
  return pack;
}

function isHostedProviderEndpoint(baseUrl) {
  if (!baseUrl) return false;
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    return hostname === 'openai.com'
      || hostname.endsWith('.openai.com')
      || hostname === 'opencode.ai'
      || hostname.endsWith('.opencode.ai');
  } catch {
    return false;
  }
}

/**
 * Detect available AI providers. `settings.promptProvider` exists so tests and
 * non-browser hosts can inject a compatible mock.
 *
 * An OpenAI-compatible endpoint counts as configured only when it has a base
 * URL + model AND either an API key or a keyless local endpoint. Hosted
 * providers (OpenAI, OpenCode.ai) always require a key, so default settings do
 * not trigger an unauthenticated request in `auto` mode.
 */
export function detectProviders(settings = {}) {
  const root = typeof globalThis !== 'undefined' ? globalThis : {};
  const promptProvider = settings.promptProvider
    || root.window?.LanguageModel
    || root.window?.ai?.languageModel
    || null;
  const api = normalizeApiSettings(settings);
  const hasCoreConfig = Boolean(api.baseUrl && api.model);
  const hasKey = Boolean(api.apiKey.trim());
  const keylessAllowed = hasCoreConfig && !isHostedProviderEndpoint(api.baseUrl);
  const apiConfigured = hasCoreConfig && (hasKey || keylessAllowed);
  return {
    prompt: Boolean(promptProvider && typeof promptProvider.create === 'function'),
    promptProvider,
    api: apiConfigured,
    apiSettings: api,
  };
}

export function normalizeApiSettings(settings = {}) {
  const api = settings.api && typeof settings.api === 'object' ? settings.api : settings;
  return {
    baseUrl: typeof api.baseUrl === 'string' ? api.baseUrl.trim() : '',
    model: typeof api.model === 'string' ? api.model.trim() : '',
    apiKey: typeof api.apiKey === 'string' ? api.apiKey : '',
  };
}

async function callPromptProvider(provider, promptText) {
  let session = null;
  try {
    try {
      session = await provider.create({ systemPrompt: 'You are a strict JSON-only dungeon design API.' });
    } catch {
      session = await provider.create();
    }
    const result = await session.prompt(promptText);
    if (typeof result === 'string') return result;
    if (result && typeof result === 'object' && typeof result.text === 'string') return result.text;
    throw new Error('Prompt API returned a non-text response.');
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // Ignore cleanup failures.
    }
  }
}

function chatCompletionsUrl(baseUrl) {
  const trimmed = String(baseUrl || '').replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

async function callOpenAICompatible(api, promptText, settings = {}) {
  const fetchImpl = settings.fetch || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) throw new Error('fetch is not available in this environment.');
  const endpoint = chatCompletionsUrl(api.baseUrl);
  if (!endpoint) throw new Error('API base URL is not configured.');

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = Number(settings.timeoutMs) > 0 ? Number(settings.timeoutMs) : 30000;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (api.apiKey) headers.Authorization = `Bearer ${api.apiKey}`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      signal: controller?.signal,
      body: JSON.stringify({
        model: api.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: 'Return only valid JSON matching the requested schema.' },
          { role: 'user', content: promptText },
        ],
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`API responded ${response.status}${body ? `: ${body.slice(0, 300)}` : ''}`);
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map(part => (typeof part === 'string' ? part : part?.text || '')).join('');
    }
    throw new Error('API response did not contain choices[0].message.content.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function localResult(context, extra = {}) {
  const local = generateLocalPack(context);
  return {
    pack: local.pack,
    provider: 'local',
    mode: 'local',
    status: extra.status || 'Generated locally with the deterministic engine.',
    fellBack: Boolean(extra.fellBack),
    quality: local.quality,
    seed: local.seed,
    warnings: extra.warnings || [],
  };
}

/**
 * Single entry point used by the Forge UI.
 *
 * @param {{
 *   prompt?: string,
 *   theme?: string,
 *   difficulty?: number,
 *   seed?: number,
 *   mode?: 'local'|'auto'|'prompt'|'api',
 *   settings?: object
 * }} options
 * @returns {Promise<{ pack: object, provider: string, mode: string, status: string,
 *   fellBack: boolean, warnings: string[], quality?: object, seed?: number }>}
 */
export async function generatePackWithAI(options = {}) {
  const mode = AI_MODES.includes(options.mode) ? options.mode : 'auto';
  const context = {
    prompt: options.prompt || '',
    theme: options.theme || 'ember_crypt',
    difficulty: options.difficulty ?? 2,
    seed: Number.isFinite(options.seed) ? Math.trunc(options.seed) : undefined,
  };
  const settings = options.settings || {};
  const providers = detectProviders(settings);
  const promptText = buildAIPrompt(context);

  if (mode === 'local') {
    return localResult(context, { status: 'Generated locally with the deterministic engine.' });
  }

  if (mode === 'prompt' && !providers.prompt) {
    return localResult(context, {
      fellBack: true,
      status: 'Browser Prompt API is unavailable in this browser; generated locally instead.',
    });
  }

  if (mode === 'api' && !providers.api) {
    return localResult(context, {
      fellBack: true,
      status: 'OpenCode.ai / OpenAI-compatible endpoint is not configured (API key missing); generated locally instead.',
    });
  }

  const attempts = [];
  if (mode === 'prompt' || mode === 'api') {
    attempts.push(mode);
  } else {
    if (providers.prompt) attempts.push('prompt');
    if (providers.api) attempts.push('api');
  }

  if (attempts.length === 0) {
    return localResult(context, {
      fellBack: true,
      status: 'No AI provider is available; generated locally with the deterministic engine.',
    });
  }

  const failures = [];
  for (const provider of attempts) {
    try {
      let text;
      if (provider === 'prompt') {
        text = await callPromptProvider(providers.promptProvider, promptText);
      } else {
        text = await callOpenAICompatible(providers.apiSettings, promptText, settings);
      }
      const raw = extractFirstJsonObject(text);
      if (!raw) throw new Error('Response did not contain a JSON object.');
      const pack = coerceAIPack(raw, context);
      return {
        pack,
        provider: provider === 'prompt' ? 'Browser Prompt API' : `OpenCode.ai / OpenAI-compatible (${providers.apiSettings.model})`,
        mode,
        status: provider === 'prompt'
          ? 'Generated with the browser Prompt API and validated locally.'
          : 'Generated with the configured OpenCode.ai / OpenAI-compatible endpoint and validated locally.',
        fellBack: false,
        warnings: [],
        seed: context.seed,
      };
    } catch (error) {
      failures.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return localResult(context, {
    fellBack: true,
    status: `AI generation failed (${failures.join(' | ')}). Generated locally instead.`,
    warnings: failures,
  });
}

export default generatePackWithAI;
