/**
 * Lokarta Forge - full-screen editor UI.
 *
 * Tabs: Generate, Bestiary, Levels, Packs.
 * The UI is deliberately plain DOM + Canvas so the static edition stays
 * dependency-free. All pack mutations are validated before save/launch.
 */

import {
  BEHAVIORS,
  LOOT_TIERS,
  THEME_PRESETS,
  normalizePack,
  validatePack,
} from './schema.js';
import {
  generateLocalPack,
  generateLevelForPack,
  levelTileStats,
} from './generator.js';
import { generatePackWithAI, detectProviders } from './ai.js';
import { PixelCanvas, hexToRgba } from './painter.js';
import { buildPlayableFloor, validatePlayableFloor } from './runtime.js';
import {
  deleteUserPack,
  loadAllPacks,
  loadForgeSettings,
  loadUserPacks,
  saveForgeSettings,
  saveUserPack,
} from './store.js';

const TABS = [
  { id: 'generate', label: '⚒️ Generate' },
  { id: 'bestiary', label: '🐉 Bestiary' },
  { id: 'levels', label: '🗺️ Levels' },
  { id: 'packs', label: '📦 Packs' },
];

const THEME_KEYS = Object.keys(THEME_PRESETS);
const PAINTER_DISPLAY_SIZE = 320;

// Free OpenCode.ai models available via the OpenAI-compatible Console endpoint.
// Promotional free models can change; the text input still accepts any model id.
const OPENCODE_FREE_MODELS = [
  'deepseek-v4.1-flash-free',
  'big-pickle',
  'mimo-v2.6-flash-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
  'tidepool-alpha-free',
  'seaglass-alpha-free',
  'iceman-free',
  'flint-40b-free',
  'hy4-flash-free',
  'tinsel-alpha-free',
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function behaviorColor(behavior) {
  if (behavior === 'boss') return '#ef4444';
  if (behavior === 'ranged') return '#a855f7';
  return '#f59e0b';
}

function randomSeed() {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

export class ForgeUI {
  constructor(app) {
    this.app = app;
    this.overlay = app.modalOverlayEl;
    this.settings = loadForgeSettings();
    this.shippedPacks = [];
    this.entries = [];
    this.activePack = null;
    this.activeSource = 'draft';
    this.activeTab = 'generate';
    this.selectedEnemyId = null;
    this.selectedLevelId = null;
    this.levelMode = 'enemy';
    this.placementEnemyId = null;
    this.painter = null;
    this.generateState = {
      mode: this.settings.mode || 'auto',
      theme: this.settings.theme || 'ember_crypt',
      difficulty: Number(this.settings.difficulty) || 2,
      seed: this.settings.seed ?? '',
      prompt: this.settings.prompt || '',
    };
    this.status = { text: 'Forge ready. Generate a pack or open a shipped pack.', kind: 'info' };
    this.busy = false;
  }

  async mount() {
    this.overlay.classList.remove('hidden');
    this.overlay.innerHTML = '<div class="forge-screen"><div class="forge-loading">Loading Forge packs…</div></div>';

    const loaded = await loadAllPacks();
    this.shippedPacks = loaded.entries?.filter(entry => entry.source === 'shipped').map(entry => entry.pack) || [];
    this.entries = loaded.entries || [];
    if (loaded.errors?.length) {
      this.status = { text: loaded.errors.join(' '), kind: 'warning' };
    }
    if (this.entries.length > 0) {
      this.setActivePack(this.entries[0].pack, this.entries[0].source, false);
    }
    this.render();
    return this;
  }

  close() {
    if (this.painter) this.painter = null;
    this.overlay.classList.add('hidden');
    this.overlay.innerHTML = '';
    if (typeof this.app.closeForge === 'function') {
      this.app.closeForge();
    } else {
      this.app.showTitleScreen(null);
    }
  }

  setStatus(text, kind = 'info') {
    this.status = { text, kind };
    const el = this.overlay.querySelector('#forge-status-text');
    if (el) {
      el.textContent = text;
      el.className = `forge-status-text forge-status-${kind}`;
    }
  }

  refreshEntries() {
    const shippedEntries = this.shippedPacks.map(pack => ({ pack, source: 'shipped' }));
    const userEntries = loadUserPacks().map(pack => ({ pack, source: 'user' }));
    const byId = new Map();
    for (const entry of shippedEntries) byId.set(entry.pack.id, entry);
    for (const entry of userEntries) byId.set(entry.pack.id, entry);
    this.entries = [...byId.values()];
  }

  setActivePack(pack, source = 'draft', rerender = true) {
    this.activePack = normalizePack(pack);
    this.activeSource = source;
    this.ensureSelections();
    this.painter = null;
    if (rerender) this.render();
  }

  ensureSelections() {
    if (!this.activePack) {
      this.selectedEnemyId = null;
      this.selectedLevelId = null;
      return;
    }
    if (!this.activePack.enemies.some(enemy => enemy.id === this.selectedEnemyId)) {
      this.selectedEnemyId = this.activePack.enemies[0]?.id || null;
    }
    if (!this.activePack.levels.some(level => level.id === this.selectedLevelId)) {
      this.selectedLevelId = this.activePack.levels[0]?.id || null;
    }
    if (!this.activePack.enemies.some(enemy => enemy.id === this.placementEnemyId)) {
      this.placementEnemyId = this.activePack.enemies[0]?.id || null;
    }
  }

  getActiveEnemy() {
    return this.activePack?.enemies.find(enemy => enemy.id === this.selectedEnemyId) || null;
  }

  getActiveLevel() {
    return this.activePack?.levels.find(level => level.id === this.selectedLevelId) || this.activePack?.levels[0] || null;
  }

  saveActivePack() {
    if (!this.activePack) {
      this.setStatus('No active pack to save.', 'warning');
      return;
    }
    this.activePack = normalizePack(this.activePack);
    const validation = validatePack(this.activePack);
    if (!validation.valid) {
      this.setStatus(`Pack is not valid yet: ${validation.errors.slice(0, 3).join(' | ')}`, 'error');
      return;
    }
    try {
      this.activePack = saveUserPack(this.activePack);
      this.activeSource = 'user';
      this.refreshEntries();
      this.setStatus(`Saved "${this.activePack.name}" locally under ${'lokarta.forge.packs'}.`, 'success');
      this.render();
    } catch (error) {
      this.setStatus(`Save failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  }

  render() {
    if (!this.overlay) return;
    this.ensureSelections();
    const activeName = this.activePack ? this.activePack.name : 'No pack selected';
    const sourceLabel = this.activeSource === 'shipped'
      ? 'shipped (read-only until saved)'
      : this.activeSource === 'user'
        ? 'saved locally'
        : 'draft';
    const tabs = TABS.map(tab => `
      <button class="forge-tab ${tab.id === this.activeTab ? 'active' : ''}" data-tab="${tab.id}" role="tab"
        aria-selected="${tab.id === this.activeTab}">${tab.label}</button>
    `).join('');

    this.overlay.classList.remove('hidden');
    this.overlay.innerHTML = `
      <div class="forge-screen" role="dialog" aria-modal="true" aria-label="Lokarta Forge">
        <header class="forge-header">
          <div class="forge-title-group">
            <span class="forge-mark">⚒️</span>
            <div>
              <h1>LOKARTA FORGE</h1>
              <div class="forge-subtitle">Bestiary & Level Design</div>
            </div>
          </div>
          <div class="forge-header-info">
            <div class="forge-active-pack"><span class="forge-label">ACTIVE PACK</span> <strong>${escapeHtml(activeName)}</strong></div>
            <div class="forge-active-source">${escapeHtml(sourceLabel)}</div>
          </div>
          <div class="forge-header-actions">
            <button class="forge-btn primary" id="forge-save-pack">💾 Save Pack</button>
            <button class="forge-btn" id="forge-close">✕ Close</button>
          </div>
        </header>
        <nav class="forge-tabs" role="tablist">${tabs}</nav>
        <div class="forge-body" id="forge-body"></div>
        <footer class="forge-status-bar">
          <span id="forge-status-text" class="forge-status-text forge-status-${this.status.kind}">${escapeHtml(this.status.text)}</span>
        </footer>
      </div>
    `;

    this.bindShell();
    this.renderBody();
  }

  bindShell() {
    this.overlay.querySelectorAll('.forge-tab').forEach(button => {
      button.addEventListener('click', () => {
        this.activeTab = button.getAttribute('data-tab');
        this.render();
      });
    });
    this.overlay.querySelector('#forge-close')?.addEventListener('click', () => this.close());
    this.overlay.querySelector('#forge-save-pack')?.addEventListener('click', () => this.saveActivePack());
  }

  renderBody() {
    const body = this.overlay.querySelector('#forge-body');
    if (!body) return;
    this.painter = null;
    if (this.activeTab === 'generate') this.renderGenerate(body);
    else if (this.activeTab === 'bestiary') this.renderBestiary(body);
    else if (this.activeTab === 'levels') this.renderLevels(body);
    else this.renderPacks(body);
  }

  // ==========================================================================
  // Generate
  // ==========================================================================

  renderGenerate(body) {
    const state = this.generateState;
    const providers = detectProviders({ api: this.settings.api });
    const themeOptions = THEME_KEYS.map(key => `
      <option value="${key}" ${state.theme === key ? 'selected' : ''}>${escapeHtml(THEME_PRESETS[key].name)}</option>
    `).join('');
    const difficultyOptions = [1, 2, 3, 4, 5].map(value => `
      <option value="${value}" ${Number(state.difficulty) === value ? 'selected' : ''}>${value} — ${['Gentle', 'Measured', 'Perilous', 'Brutal', 'Nightmare'][value - 1]}</option>
    `).join('');
    const modeOptions = ['local', 'auto', 'prompt', 'api'].map(mode => `
      <option value="${mode}" ${state.mode === mode ? 'selected' : ''}>${mode}${mode === 'auto' ? ' (best available)' : ''}</option>
    `).join('');

    const preview = this.activePack ? this.renderPackPreview(this.activePack) : '<p class="forge-muted">Generate a pack to see a preview.</p>';

    body.innerHTML = `
      <div class="forge-generate-layout">
        <form class="forge-panel forge-form" id="forge-generate-form">
          <h2>Generate a Pack</h2>
          <div class="forge-field-row">
            <label>Theme<select id="forge-gen-theme">${themeOptions}</select></label>
            <label>Difficulty<select id="forge-gen-difficulty">${difficultyOptions}</select></label>
          </div>
          <div class="forge-field-row">
            <label>Seed <span class="forge-hint">(blank = derived)</span><input id="forge-gen-seed" type="number" min="0" step="1" value="${escapeHtml(state.seed)}" placeholder="e.g. 4242"></label>
            <label>Mode<select id="forge-gen-mode">${modeOptions}</select></label>
          </div>
          <label class="forge-full">Prompt / brief
            <textarea id="forge-gen-prompt" rows="3" placeholder="E.g. a flooded ossuary guarded by glass-winged wardens">${escapeHtml(state.prompt)}</textarea>
          </label>
          <details class="forge-provider-settings" ${state.mode === 'api' ? 'open' : ''}>
            <summary>AI provider settings (stored only in this browser)</summary>
            <div class="forge-provider-status">
              <span class="forge-dot ${providers.prompt ? 'ok' : 'off'}"></span> Browser Prompt API: ${providers.prompt ? 'available' : 'not detected'}
              <span class="forge-dot ${providers.api ? 'ok' : 'off'}"></span> OpenCode.ai / OpenAI-compatible: ${providers.api ? 'configured' : 'not configured'}
            </div>
            <datalist id="forge-free-models">
              ${OPENCODE_FREE_MODELS.map(model => `<option value="${escapeHtml(model)}"></option>`).join('')}
            </datalist>
            <label class="forge-full">Base URL<input id="forge-api-base" type="text" value="${escapeHtml(this.settings.api.baseUrl)}" placeholder="https://opencode.ai/inference/openai/v1"></label>
            <div class="forge-field-row">
              <label>Model<input id="forge-api-model" type="text" list="forge-free-models" value="${escapeHtml(this.settings.api.model)}" placeholder="deepseek-v4.1-flash-free"></label>
              <label>API key<input id="forge-api-key" type="password" value="${escapeHtml(this.settings.api.apiKey)}" autocomplete="off" placeholder="OpenCode Console API key"></label>
            </div>
            <p class="forge-hint">Defaults to OpenCode.ai (OpenCode Zen) with a currently free model. Get a key at <code>opencode.ai/console</code>; the key is stored only in this browser's localStorage (<code>lokarta.forge.settings</code>).</p>
            <p class="forge-hint">Free models are promotional and may change. Keyless local OpenAI-compatible servers are also supported; without a key for a hosted provider, <code>auto</code> uses the local generator.</p>
          </details>
          <div class="forge-form-actions">
            <button class="forge-btn primary" id="forge-generate-btn" type="submit" ${this.busy ? 'disabled' : ''}>${this.busy ? '⏳ Generating…' : '⚡ Generate Pack'}</button>
            <button class="forge-btn" type="button" id="forge-save-api-settings">Save provider settings</button>
          </div>
        </form>
        <section class="forge-panel forge-preview-panel">
          <h2>Preview</h2>
          ${preview}
          ${this.activePack ? `<div class="forge-form-actions">
            <button class="forge-btn" id="forge-preview-bestiary">Open Bestiary</button>
            <button class="forge-btn" id="forge-preview-levels">Open Levels</button>
          </div>` : ''}
        </section>
      </div>
    `;

    this.overlay.querySelector('#forge-save-api-settings')?.addEventListener('click', () => {
      this.persistSettingsFromForm();
      this.setStatus('Provider settings saved locally.', 'success');
      this.render();
    });
    this.overlay.querySelector('#forge-preview-bestiary')?.addEventListener('click', () => {
      this.activeTab = 'bestiary';
      this.render();
    });
    this.overlay.querySelector('#forge-preview-levels')?.addEventListener('click', () => {
      this.activeTab = 'levels';
      this.render();
    });

    this.overlay.querySelector('#forge-generate-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      if (this.busy) return;
      this.generateState = {
        mode: this.overlay.querySelector('#forge-gen-mode')?.value || 'local',
        theme: this.overlay.querySelector('#forge-gen-theme')?.value || 'ember_crypt',
        difficulty: clampInt(this.overlay.querySelector('#forge-gen-difficulty')?.value, 1, 5, 2),
        seed: this.overlay.querySelector('#forge-gen-seed')?.value || '',
        prompt: this.overlay.querySelector('#forge-gen-prompt')?.value || '',
      };
      const api = this.persistSettingsFromForm(false);
      this.busy = true;
      this.setStatus('Generating…');
      this.render();
      try {
        const result = await generatePackWithAI({
          prompt: this.generateState.prompt,
          theme: this.generateState.theme,
          difficulty: this.generateState.difficulty,
          seed: this.generateState.seed === '' ? undefined : Number(this.generateState.seed),
          mode: this.generateState.mode,
          settings: { api },
        });
        this.activePack = result.pack;
        this.activeSource = 'draft';
        this.ensureSelections();
        this.busy = false;
        this.status = { text: `${result.provider}: ${result.status}`, kind: result.fellBack ? 'warning' : 'success' };
        this.render();
      } catch (error) {
        this.busy = false;
        this.setStatus(`Generation failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
        this.render();
      }
    });
  }

  persistSettingsFromForm(updateState = true) {
    const api = {
      baseUrl: this.overlay.querySelector('#forge-api-base')?.value?.trim() || '',
      model: this.overlay.querySelector('#forge-api-model')?.value?.trim() || '',
      apiKey: this.overlay.querySelector('#forge-api-key')?.value || '',
    };
    this.settings = saveForgeSettings({
      ...this.generateState,
      api,
    });
    if (updateState) {
      this.generateState = {
        mode: this.settings.mode,
        theme: this.settings.theme,
        difficulty: this.settings.difficulty,
        seed: this.settings.seed,
        prompt: this.settings.prompt,
      };
    }
    return api;
  }

  renderPackPreview(pack) {
    const enemyChips = pack.enemies.map(enemy => `
      <div class="forge-chip">
        <span class="forge-chip-dot" style="background:${behaviorColor(enemy.behavior)}"></span>
        <strong>${escapeHtml(enemy.name)}</strong>
        <span>${escapeHtml(enemy.behavior)} · ${enemy.stats.hp} HP</span>
      </div>
    `).join('');
    const levels = pack.levels.map(level => {
      const stats = levelTileStats(level);
      return `<li><strong>${escapeHtml(level.name)}</strong> — floor ${level.floorNumber}, ${level.placements.length} enemies, ${stats.floor} floor tiles</li>`;
    }).join('');
    return `
      <div class="forge-pack-summary">
        <div class="forge-pack-title">${escapeHtml(pack.name)}</div>
        <div class="forge-pack-theme">${escapeHtml(pack.theme.name)} · ${escapeHtml(pack.theme.biome)}</div>
        <p>${escapeHtml(pack.description || 'No description.')}</p>
        <div class="forge-chip-list">${enemyChips}</div>
        <h3>Levels</h3>
        <ul class="forge-level-list">${levels}</ul>
      </div>
    `;
  }

  // ==========================================================================
  // Bestiary
  // ==========================================================================

  renderBestiary(body) {
    if (!this.activePack) {
      body.innerHTML = '<div class="forge-empty">No active pack. Load or generate one first.</div>';
      return;
    }
    const enemy = this.getActiveEnemy();
    const list = this.activePack.enemies.map(item => `
      <button class="forge-list-item ${item.id === this.selectedEnemyId ? 'active' : ''}" data-enemy-id="${escapeHtml(item.id)}">
        <span class="forge-sprite-thumb">${item.sprite?.dataUrl ? `<img alt="" src="${item.sprite.dataUrl}">` : '◆'}</span>
        <span class="forge-list-text"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.behavior)}</small></span>
      </button>
    `).join('');

    const editor = enemy ? this.renderEnemyEditor(enemy) : '<div class="forge-empty">Select or create an enemy.</div>';

    body.innerHTML = `
      <div class="forge-split">
        <aside class="forge-panel forge-list-panel">
          <div class="forge-panel-title-row">
            <h2>Bestiary (${this.activePack.enemies.length})</h2>
            <button class="forge-btn small" id="forge-add-enemy">+ Enemy</button>
          </div>
          <div class="forge-list">${list}</div>
        </aside>
        <section class="forge-panel forge-detail-panel">${editor}</section>
      </div>
    `;

    this.overlay.querySelectorAll('[data-enemy-id]').forEach(button => {
      button.addEventListener('click', () => {
        this.selectedEnemyId = button.getAttribute('data-enemy-id');
        this.render();
      });
    });
    this.overlay.querySelector('#forge-add-enemy')?.addEventListener('click', () => this.addEnemy());
    if (enemy) this.bindEnemyEditor(enemy);
  }

  renderEnemyEditor(enemy) {
    const sprite = enemy.sprite?.dataUrl
      ? `<img class="forge-sprite-preview" alt="Enemy sprite" src="${enemy.sprite.dataUrl}">`
      : '<div class="forge-sprite-placeholder">No sprite<br><small>paint or upload one</small></div>';
    const behaviorOptions = BEHAVIORS.map(value => `<option value="${value}" ${enemy.behavior === value ? 'selected' : ''}>${value}</option>`).join('');
    const lootOptions = LOOT_TIERS.map(value => `<option value="${value}" ${enemy.lootTier === value ? 'selected' : ''}>${value}</option>`).join('');

    return `
      <div class="forge-detail-header">
        <div>
          <h2>${escapeHtml(enemy.name)}</h2>
          <div class="forge-hint">${escapeHtml(enemy.id)}</div>
        </div>
        ${sprite}
      </div>
      <div class="forge-field-grid">
        <label>Name<input id="forge-enemy-name" type="text" value="${escapeHtml(enemy.name)}"></label>
        <label>Behaviour<select id="forge-enemy-behavior">${behaviorOptions}</select></label>
        <label>Loot tier<select id="forge-enemy-loot">${lootOptions}</select></label>
        <label>HP<input id="forge-enemy-hp" type="number" min="1" max="100000" step="1" value="${enemy.stats.hp}"></label>
        <label>Attack<input id="forge-enemy-attack" type="number" min="0" max="100000" step="1" value="${enemy.stats.attack}"></label>
        <label>Defense<input id="forge-enemy-defense" type="number" min="0" max="100000" step="1" value="${enemy.stats.defense}"></label>
        <label>Move cadence (s)<input id="forge-enemy-move" type="number" min="0.2" max="10" step="0.05" value="${enemy.stats.moveCadence}"></label>
        <label>Attack cadence (s)<input id="forge-enemy-attack-cadence" type="number" min="0.2" max="10" step="0.05" value="${enemy.stats.attackCadence}"></label>
      </div>
      <div class="forge-form-actions">
        <button class="forge-btn primary" id="forge-save-enemy">Save Enemy</button>
        <button class="forge-btn danger" id="forge-delete-enemy">Delete Enemy</button>
      </div>

      <div class="forge-painter" id="forge-painter">
        <div class="forge-painter-heading">
          <h3>Sprite Painter <span class="forge-hint">64×64 logical pixels</span></h3>
          <div class="forge-painter-tools">
            <button class="forge-tool active" data-tool="brush" title="Brush">✏️ Brush</button>
            <button class="forge-tool" data-tool="eraser" title="Eraser">🧽 Eraser</button>
            <button class="forge-tool" data-tool="fill" title="Fill">🪣 Fill</button>
            <button class="forge-tool" data-tool="undo" title="Undo">↶ Undo</button>
            <button class="forge-tool" data-tool="clear" title="Clear">🗑 Clear</button>
          </div>
        </div>
        <div class="forge-painter-layout">
          <canvas id="forge-painter-canvas" width="${PAINTER_DISPLAY_SIZE}" height="${PAINTER_DISPLAY_SIZE}" aria-label="Enemy sprite painter"></canvas>
          <div class="forge-painter-controls">
            <label>Color <input id="forge-painter-color" type="color" value="#ff5522"></label>
            <label>Brush size <input id="forge-painter-size" type="range" min="1" max="16" step="1" value="3"><span id="forge-painter-size-label">3 px</span></label>
            <label class="forge-upload">Upload PNG<input id="forge-painter-upload" type="file" accept="image/png,image/*"></label>
            <button class="forge-btn" id="forge-painter-procedural">Use procedural sprite</button>
            <p class="forge-hint">Painting updates this enemy in memory. Use “Save Pack” to persist.</p>
          </div>
        </div>
      </div>
    `;
  }

  bindEnemyEditor(enemy) {
    this.overlay.querySelector('#forge-save-enemy')?.addEventListener('click', () => {
      enemy.name = this.overlay.querySelector('#forge-enemy-name')?.value?.trim() || enemy.name;
      enemy.behavior = this.overlay.querySelector('#forge-enemy-behavior')?.value || enemy.behavior;
      enemy.lootTier = this.overlay.querySelector('#forge-enemy-loot')?.value || enemy.lootTier;
      enemy.stats.hp = clampInt(this.overlay.querySelector('#forge-enemy-hp')?.value, 1, 100000, enemy.stats.hp);
      enemy.stats.attack = clampInt(this.overlay.querySelector('#forge-enemy-attack')?.value, 0, 100000, enemy.stats.attack);
      enemy.stats.defense = clampInt(this.overlay.querySelector('#forge-enemy-defense')?.value, 0, 100000, enemy.stats.defense);
      enemy.stats.moveCadence = Math.max(0.2, Math.min(10, Number(this.overlay.querySelector('#forge-enemy-move')?.value) || enemy.stats.moveCadence));
      enemy.stats.attackCadence = Math.max(0.2, Math.min(10, Number(this.overlay.querySelector('#forge-enemy-attack-cadence')?.value) || enemy.stats.attackCadence));
      this.setStatus(`Updated ${enemy.name}.`, 'success');
      this.render();
    });

    this.overlay.querySelector('#forge-delete-enemy')?.addEventListener('click', () => {
      if (this.activePack.enemies.length <= 1) {
        this.setStatus('A pack must keep at least one enemy.', 'warning');
        return;
      }
      this.activePack.enemies = this.activePack.enemies.filter(item => item.id !== enemy.id);
      for (const level of this.activePack.levels) {
        level.placements = level.placements.filter(placement => placement.enemyId !== enemy.id);
      }
      this.selectedEnemyId = this.activePack.enemies[0]?.id || null;
      this.setStatus(`Deleted ${enemy.name}. Placements referencing it were removed.`, 'info');
      this.render();
    });

    this.initPainter(enemy);
  }

  addEnemy() {
    if (!this.activePack) return;
    const id = `enemy-user-${Date.now().toString(36)}`;
    this.activePack.enemies.push({
      id,
      name: 'New Enemy',
      behavior: 'melee',
      stats: { hp: 40, attack: 8, defense: 2, moveCadence: 0.9, attackCadence: 1.5 },
      sprite: { kind: 'procedural', dataUrl: null },
      lootTier: 'common',
    });
    this.selectedEnemyId = id;
    this.setStatus('Added a new enemy. Edit its fields and paint a sprite.', 'success');
    this.render();
  }

  initPainter(enemy) {
    const canvas = this.overlay.querySelector('#forge-painter-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const offscreen = document.createElement('canvas');
    offscreen.width = 64;
    offscreen.height = 64;
    const offCtx = offscreen.getContext('2d');
    const pc = new PixelCanvas(64, 64);
    this.painter = {
      pc,
      ctx,
      canvas,
      offscreen,
      offCtx,
      enemy,
      tool: 'brush',
      color: '#ff5522',
      size: 3,
      undo: [],
      drawing: false,
      last: null,
      loadToken: 0,
    };

    const paintDisplay = () => {
      const imageData = new ImageData(new Uint8ClampedArray(pc.data), 64, 64);
      offCtx.putImageData(imageData, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height);
    };
    this.painter.paintDisplay = paintDisplay;

    if (enemy.sprite?.dataUrl) {
      const token = ++this.painter.loadToken;
      this.loadSpriteIntoPainter(enemy.sprite.dataUrl).then(() => {
        if (this.painter && this.painter.loadToken === token) paintDisplay();
      }).catch(() => paintDisplay());
    } else {
      paintDisplay();
    }

    const commit = () => {
      try {
        enemy.sprite = { kind: 'painted', dataUrl: pc.toDataURL() };
        const thumb = this.overlay.querySelector(`[data-enemy-id="${CSS.escape(enemy.id)}"] .forge-sprite-thumb`);
        if (thumb) thumb.innerHTML = `<img alt="" src="${enemy.sprite.dataUrl}">`;
        const preview = this.overlay.querySelector('.forge-sprite-preview');
        if (preview) preview.src = enemy.sprite.dataUrl;
      } catch (error) {
        this.setStatus(`Sprite export failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    };
    this.painter.commit = commit;

    const pointFromEvent = event => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor(((event.clientX - rect.left) / rect.width) * 64);
      const y = Math.floor(((event.clientY - rect.top) / rect.height) * 64);
      return { x: Math.max(0, Math.min(63, x)), y: Math.max(0, Math.min(63, y)) };
    };
    const activeColor = () => {
      if (this.painter.tool === 'eraser') return [0, 0, 0, 0];
      return hexToRgba(this.painter.color, 255);
    };

    canvas.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (!this.painter) return;
      canvas.setPointerCapture?.(event.pointerId);
      const point = pointFromEvent(event);
      this.painter.undo.push(pc.snapshot());
      if (this.painter.undo.length > 24) this.painter.undo.shift();
      if (this.painter.tool === 'fill') {
        pc.floodFill(point.x, point.y, activeColor());
        paintDisplay();
        commit();
        return;
      }
      this.painter.drawing = true;
      this.painter.last = point;
      pc.paint(point.x, point.y, this.painter.size, activeColor());
      paintDisplay();
    });

    canvas.addEventListener('pointermove', event => {
      if (!this.painter?.drawing) return;
      const point = pointFromEvent(event);
      const last = this.painter.last || point;
      pc.line(last.x, last.y, point.x, point.y, this.painter.size, activeColor());
      this.painter.last = point;
      paintDisplay();
    });

    const endStroke = () => {
      if (!this.painter?.drawing) return;
      this.painter.drawing = false;
      this.painter.last = null;
      commit();
    };
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);
    canvas.addEventListener('pointerleave', endStroke);

    this.overlay.querySelectorAll('[data-tool]').forEach(button => {
      button.addEventListener('click', () => {
        if (!this.painter) return;
        const tool = button.getAttribute('data-tool');
        if (tool === 'undo') {
          const snapshot = this.painter.undo.pop();
          if (snapshot) {
            pc.restore(snapshot);
            paintDisplay();
            commit();
          }
          return;
        }
        if (tool === 'clear') {
          this.painter.undo.push(pc.snapshot());
          pc.clear();
          paintDisplay();
          commit();
          return;
        }
        this.painter.tool = tool;
        this.overlay.querySelectorAll('[data-tool]').forEach(item => item.classList.remove('active'));
        button.classList.add('active');
      });
    });

    this.overlay.querySelector('#forge-painter-color')?.addEventListener('input', event => {
      if (this.painter) this.painter.color = event.target.value;
    });
    this.overlay.querySelector('#forge-painter-size')?.addEventListener('input', event => {
      if (!this.painter) return;
      this.painter.size = clampInt(event.target.value, 1, 16, 3);
      const label = this.overlay.querySelector('#forge-painter-size-label');
      if (label) label.textContent = `${this.painter.size} px`;
    });
    this.overlay.querySelector('#forge-painter-upload')?.addEventListener('change', event => {
      const file = event.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          const temp = document.createElement('canvas');
          temp.width = image.naturalWidth || image.width;
          temp.height = image.naturalHeight || image.height;
          const tempCtx = temp.getContext('2d');
          tempCtx.clearRect(0, 0, temp.width, temp.height);
          tempCtx.drawImage(image, 0, 0);
          const data = tempCtx.getImageData(0, 0, temp.width, temp.height);
          pc.drawImageContain(data.data, temp.width, temp.height);
          paintDisplay();
          enemy.sprite = { kind: 'uploaded', dataUrl: pc.toDataURL() };
          this.setStatus(`Uploaded ${file.name}; transparent pixels preserved and fitted to 64×64.`, 'success');
          const thumb = this.overlay.querySelector(`[data-enemy-id="${CSS.escape(enemy.id)}"] .forge-sprite-thumb`);
          if (thumb) thumb.innerHTML = `<img alt="" src="${enemy.sprite.dataUrl}">`;
          const preview = this.overlay.querySelector('.forge-sprite-preview');
          if (preview) preview.src = enemy.sprite.dataUrl;
        };
        image.onerror = () => this.setStatus('That image could not be decoded.', 'error');
        image.src = String(reader.result || '');
      };
      reader.onerror = () => this.setStatus('Could not read the uploaded file.', 'error');
      reader.readAsDataURL(file);
    });
    this.overlay.querySelector('#forge-painter-procedural')?.addEventListener('click', () => {
      enemy.sprite = { kind: 'procedural', dataUrl: null };
      pc.clear();
      paintDisplay();
      const preview = this.overlay.querySelector('.forge-sprite-preview');
      if (preview) preview.remove();
      const thumb = this.overlay.querySelector(`[data-enemy-id="${CSS.escape(enemy.id)}"] .forge-sprite-thumb`);
      if (thumb) thumb.textContent = '◆';
      this.setStatus('Enemy now uses the procedural renderer fallback.', 'info');
    });
  }

  async loadSpriteIntoPainter(dataUrl) {
    await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        try {
          const temp = document.createElement('canvas');
          temp.width = image.naturalWidth || image.width;
          temp.height = image.naturalHeight || image.height;
          const tempCtx = temp.getContext('2d');
          tempCtx.clearRect(0, 0, temp.width, temp.height);
          tempCtx.drawImage(image, 0, 0);
          const data = tempCtx.getImageData(0, 0, temp.width, temp.height);
          this.painter?.pc.drawImageContain(data.data, temp.width, temp.height);
          resolve();
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => reject(new Error('Sprite image failed to load.'));
      image.src = dataUrl;
    });
  }

  // ==========================================================================
  // Levels
  // ==========================================================================

  renderLevels(body) {
    if (!this.activePack || this.activePack.levels.length === 0) {
      body.innerHTML = '<div class="forge-empty">No active pack or level. Generate a pack first.</div>';
      return;
    }
    const level = this.getActiveLevel();
    this.selectedLevelId = level.id;
    const levelOptions = this.activePack.levels.map(item => `
      <option value="${escapeHtml(item.id)}" ${item.id === level.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>
    `).join('');
    const enemyOptions = this.activePack.enemies.map(enemy => `
      <option value="${escapeHtml(enemy.id)}" ${enemy.id === this.placementEnemyId ? 'selected' : ''}>${escapeHtml(enemy.name)} (${enemy.behavior})</option>
    `).join('');
    const stats = levelTileStats(level);

    body.innerHTML = `
      <div class="forge-levels-layout">
        <section class="forge-panel forge-level-preview-panel">
          <div class="forge-panel-title-row">
            <h2>${escapeHtml(level.name)}</h2>
            <span class="forge-hint">${level.placements.length} placements · ${stats.floor} floor tiles</span>
          </div>
          <canvas id="forge-level-canvas" width="400" height="400" aria-label="40 by 40 level preview"></canvas>
          <div class="forge-legend">
            <span><i style="background:#2f7d4a"></i> Spawn</span>
            <span><i style="background:#38bdf8"></i> Exit</span>
            <span><i style="background:#f59e0b"></i> Melee</span>
            <span><i style="background:#a855f7"></i> Ranged</span>
            <span><i style="background:#ef4444"></i> Boss</span>
          </div>
        </section>
        <aside class="forge-panel forge-level-controls">
          <h2>Level Controls</h2>
          <label>Level<select id="forge-level-select">${levelOptions}</select></label>
          <div class="forge-field-row">
            <label>Floor #<input id="forge-level-floor" type="number" min="1" max="20" step="1" value="${level.floorNumber}"></label>
            <label>Seed<input id="forge-level-seed" type="number" step="1" value="${level.seed}"></label>
          </div>
          <label>Level name<input id="forge-level-name" type="text" value="${escapeHtml(level.name)}"></label>
          <div class="forge-form-actions">
            <button class="forge-btn" id="forge-level-regenerate">🔄 Regenerate layout</button>
            <button class="forge-btn" id="forge-level-add">+ New level</button>
          </div>
          <hr class="forge-rule">
          <h3>Click-to-place</h3>
          <div class="forge-mode-row">
            <button class="forge-mode ${this.levelMode === 'enemy' ? 'active' : ''}" data-mode="enemy">Place enemy</button>
            <button class="forge-mode ${this.levelMode === 'spawn' ? 'active' : ''}" data-mode="spawn">Set spawn</button>
            <button class="forge-mode ${this.levelMode === 'exit' ? 'active' : ''}" data-mode="exit">Set exit</button>
          </div>
          <label>Enemy to place<select id="forge-placement-enemy">${enemyOptions}</select></label>
          <div class="forge-form-actions">
            <button class="forge-btn" id="forge-level-clear-placements">Clear placements</button>
            <button class="forge-btn" id="forge-level-autoplace">Auto-place</button>
          </div>
          <hr class="forge-rule">
          <div class="forge-form-actions">
            <button class="forge-btn primary big" id="forge-level-launch">▶ Launch in Game</button>
          </div>
          <p class="forge-hint">Spawn and exit are kept walkable. Placement clicks on walls are rejected.</p>
        </aside>
      </div>
    `;

    this.drawLevelPreview(level);
    this.bindLevels(level);
  }

  drawLevelPreview(level) {
    const canvas = this.overlay.querySelector('#forge-level-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const cell = canvas.width / 40;
    const palette = this.activePack?.theme?.palette || [];
    const wallColor = palette[0] || '#1a1c23';
    const floorColor = '#161922';
    const accent = palette[2] || '#b4402c';

    ctx.fillStyle = '#050608';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const tile = level.tiles[y]?.[x] ?? 1;
        if (tile === 1) ctx.fillStyle = wallColor;
        else if (tile === 2) ctx.fillStyle = '#153247';
        else if (tile === 3) ctx.fillStyle = '#4a2f1b';
        else ctx.fillStyle = floorColor;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }

    // Subtle grid + boundary.
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 40; i++) {
      ctx.beginPath();
      ctx.moveTo(i * cell, 0);
      ctx.lineTo(i * cell, canvas.height);
      ctx.moveTo(0, i * cell);
      ctx.lineTo(canvas.width, i * cell);
      ctx.stroke();
    }

    // Exit then spawn markers.
    const drawMarker = (point, color, label) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc((point.x + 0.5) * cell, (point.y + 0.5) * cell, cell * 0.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#050608';
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, (point.x + 0.5) * cell, (point.y + 0.5) * cell);
    };
    drawMarker(level.exit, '#38bdf8', 'E');
    drawMarker(level.spawn, '#2f7d4a', 'S');

    const enemyById = new Map(this.activePack.enemies.map(enemy => [enemy.id, enemy]));
    for (const placement of level.placements) {
      const enemy = enemyById.get(placement.enemyId);
      const color = behaviorColor(enemy?.behavior);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc((placement.x + 0.5) * cell, (placement.y + 0.5) * cell, cell * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
  }

  bindLevels(level) {
    this.overlay.querySelector('#forge-level-select')?.addEventListener('change', event => {
      this.selectedLevelId = event.target.value;
      this.render();
    });
    this.overlay.querySelector('#forge-level-regenerate')?.addEventListener('click', () => {
      const floorNumber = clampInt(this.overlay.querySelector('#forge-level-floor')?.value, 1, 20, level.floorNumber);
      const seedInput = this.overlay.querySelector('#forge-level-seed')?.value;
      const seed = seedInput === '' ? randomSeed() : Math.trunc(Number(seedInput));
      const regenerated = generateLevelForPack({
        seed,
        floorNumber,
        enemies: this.activePack.enemies,
        name: level.name,
        id: level.id,
      });
      Object.assign(level, regenerated, { name: this.overlay.querySelector('#forge-level-name')?.value?.trim() || level.name });
      this.setStatus(`Regenerated layout from seed ${seed}.`, 'success');
      this.render();
    });
    this.overlay.querySelector('#forge-level-add')?.addEventListener('click', () => {
      const seed = randomSeed();
      const generated = generateLevelForPack({
        seed,
        floorNumber: clampInt(this.activePack.levels.length + 1, 1, 20, 1),
        enemies: this.activePack.enemies,
        name: `Forged Level ${this.activePack.levels.length + 1}`,
        id: `level-user-${Date.now().toString(36)}`,
      });
      this.activePack.levels.push(generated);
      this.selectedLevelId = generated.id;
      this.setStatus('Added a new level.', 'success');
      this.render();
    });
    this.overlay.querySelectorAll('[data-mode]').forEach(button => {
      button.addEventListener('click', () => {
        this.levelMode = button.getAttribute('data-mode');
        this.render();
      });
    });
    this.overlay.querySelector('#forge-placement-enemy')?.addEventListener('change', event => {
      this.placementEnemyId = event.target.value;
    });
    this.overlay.querySelector('#forge-level-clear-placements')?.addEventListener('click', () => {
      level.placements = [];
      this.setStatus('Cleared all enemy placements.', 'info');
      this.render();
    });
    this.overlay.querySelector('#forge-level-autoplace')?.addEventListener('click', () => {
      const generated = generateLevelForPack({
        seed: level.seed,
        floorNumber: level.floorNumber,
        enemies: this.activePack.enemies,
        name: level.name,
        id: level.id,
      });
      level.placements = generated.placements;
      this.setStatus(`Auto-placed ${level.placements.length} enemies.`, 'success');
      this.render();
    });
    this.overlay.querySelector('#forge-level-name')?.addEventListener('change', event => {
      const name = event.target.value.trim();
      if (name) level.name = name;
    });
    this.overlay.querySelector('#forge-level-launch')?.addEventListener('click', () => this.launchLevel(level));
    this.overlay.querySelector('#forge-level-canvas')?.addEventListener('click', event => {
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor(((event.clientX - rect.left) / rect.width) * 40);
      const y = Math.floor(((event.clientY - rect.top) / rect.height) * 40);
      this.handleLevelClick(level, x, y);
    });
  }

  handleLevelClick(level, x, y) {
    if (x < 0 || y < 0 || x >= 40 || y >= 40) return;
    const tile = level.tiles[y]?.[x];
    if (tile === 1) {
      this.setStatus(`Tile (${x},${y}) is a wall. Pick a walkable floor tile.`, 'warning');
      return;
    }
    if (this.levelMode === 'spawn') {
      if (level.exit.x === x && level.exit.y === y) {
        this.setStatus('Spawn cannot be placed on the exit.', 'warning');
        return;
      }
      level.spawn = { x, y };
      level.tiles[y][x] = 0;
      this.setStatus(`Spawn set to (${x},${y}).`, 'success');
    } else if (this.levelMode === 'exit') {
      if (level.spawn.x === x && level.spawn.y === y) {
        this.setStatus('Exit cannot be placed on the spawn.', 'warning');
        return;
      }
      level.exit = { x, y };
      level.tiles[y][x] = 2;
      this.setStatus(`Exit set to (${x},${y}).`, 'success');
    } else {
      if (level.spawn.x === x && level.spawn.y === y) {
        this.setStatus('Enemies cannot be placed on the spawn.', 'warning');
        return;
      }
      if (level.exit.x === x && level.exit.y === y) {
        this.setStatus('Enemies cannot be placed on the exit.', 'warning');
        return;
      }
      const existing = level.placements.find(placement => placement.x === x && placement.y === y);
      if (existing) existing.enemyId = this.placementEnemyId;
      else level.placements.push({ enemyId: this.placementEnemyId, x, y });
      this.setStatus(`Placed ${this.activePack.enemies.find(enemy => enemy.id === this.placementEnemyId)?.name || 'enemy'} at (${x},${y}).`, 'success');
    }
    this.render();
  }

  async launchLevel(level) {
    if (!this.activePack) return;
    this.activePack = normalizePack(this.activePack);
    const validation = validatePack(this.activePack);
    if (!validation.valid) {
      this.setStatus(`Cannot launch: ${validation.errors.slice(0, 3).join(' | ')}`, 'error');
      return;
    }
    const normalizedLevel = this.activePack.levels.find(item => item.id === level.id) || this.activePack.levels[0];
    let floor;
    try {
      floor = buildPlayableFloor(this.activePack, normalizedLevel);
    } catch (error) {
      this.setStatus(`Cannot launch: ${error instanceof Error ? error.message : String(error)}`, 'error');
      return;
    }
    const playable = validatePlayableFloor(floor);
    if (!playable.valid) {
      this.setStatus(`Cannot launch: ${playable.errors.join(' | ')}`, 'error');
      return;
    }
    try {
      if (typeof this.app.launchForgeLevel !== 'function') {
        throw new Error('This build cannot launch custom floors.');
      }
      this.setStatus('Launching custom level…', 'info');
      await this.app.launchForgeLevel(this.activePack, normalizedLevel, floor);
    } catch (error) {
      this.setStatus(`Launch failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
    }
  }

  // ==========================================================================
  // Packs
  // ==========================================================================

  renderPacks(body) {
    const cards = this.entries.map(entry => {
      const pack = entry.pack;
      const active = this.activePack?.id === pack.id;
      return `
        <article class="forge-pack-card ${active ? 'active' : ''}">
          <div class="forge-pack-card-header">
            <div>
              <h3>${escapeHtml(pack.name)}</h3>
              <div class="forge-hint">${escapeHtml(pack.id)} · ${entry.source}</div>
            </div>
            <span class="forge-badge">${pack.enemies.length} enemies · ${pack.levels.length} levels</span>
          </div>
          <p>${escapeHtml(pack.description || 'No description.')}</p>
          <div class="forge-chip-list">
            ${pack.enemies.slice(0, 5).map(enemy => `<span class="forge-chip"><span class="forge-chip-dot" style="background:${behaviorColor(enemy.behavior)}"></span>${escapeHtml(enemy.name)}</span>`).join('')}
          </div>
          <div class="forge-form-actions">
            <button class="forge-btn small primary" data-pack-load="${escapeHtml(pack.id)}">Load</button>
            <button class="forge-btn small" data-pack-duplicate="${escapeHtml(pack.id)}">Duplicate</button>
            <button class="forge-btn small" data-pack-rename="${escapeHtml(pack.id)}">Rename</button>
            <button class="forge-btn small" data-pack-export="${escapeHtml(pack.id)}">Export JSON</button>
            <button class="forge-btn small danger" data-pack-delete="${escapeHtml(pack.id)}" ${entry.source === 'shipped' ? 'disabled title="Load and save a local copy before deleting"' : ''}>Delete</button>
          </div>
        </article>
      `;
    }).join('');

    body.innerHTML = `
      <div class="forge-packs-layout">
        <section class="forge-panel forge-pack-list-panel">
          <div class="forge-panel-title-row">
            <h2>Packs (${this.entries.length})</h2>
            <div class="forge-form-actions">
              <button class="forge-btn small" id="forge-pack-new">+ Generate New</button>
              <label class="forge-btn small forge-upload-inline">Import JSON<input id="forge-pack-import" type="file" accept="application/json,.json"></label>
            </div>
          </div>
          <div class="forge-pack-grid">${cards || '<div class="forge-empty">No packs found.</div>'}</div>
        </section>
        <aside class="forge-panel forge-pack-help">
          <h2>Pack operations</h2>
          <p>Shipped packs are read-only until you save a local copy. User packs live in <code>localStorage["lokarta.forge.packs"]</code>.</p>
          <p>Import accepts a <code>lokarta.forge.pack/v1</code> JSON file. Invalid files are rejected with field-level errors.</p>
          <button class="forge-btn" id="forge-pack-export-active">Export active pack</button>
        </aside>
      </div>
    `;

    this.overlay.querySelector('#forge-pack-new')?.addEventListener('click', () => {
      this.activeTab = 'generate';
      this.render();
    });
    this.overlay.querySelector('#forge-pack-export-active')?.addEventListener('click', () => this.exportPack(this.activePack));
    this.overlay.querySelector('#forge-pack-import')?.addEventListener('change', event => this.importPack(event));

    this.overlay.querySelectorAll('[data-pack-load]').forEach(button => {
      button.addEventListener('click', () => {
        const entry = this.entries.find(item => item.pack.id === button.getAttribute('data-pack-load'));
        if (entry) {
          this.setActivePack(entry.pack, entry.source);
          this.setStatus(`Loaded "${entry.pack.name}".`, 'success');
          this.render();
        }
      });
    });
    this.overlay.querySelectorAll('[data-pack-duplicate]').forEach(button => {
      button.addEventListener('click', () => {
        const entry = this.entries.find(item => item.pack.id === button.getAttribute('data-pack-duplicate'));
        if (!entry) return;
        const copy = normalizePack({
          ...JSON.parse(JSON.stringify(entry.pack)),
          id: `${entry.pack.id}-copy-${Date.now().toString(36)}`,
          name: `${entry.pack.name} Copy`,
        });
        try {
          saveUserPack(copy);
          this.refreshEntries();
          this.setActivePack(copy, 'user');
          this.setStatus(`Duplicated as "${copy.name}".`, 'success');
          this.render();
        } catch (error) {
          this.setStatus(`Duplicate failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
        }
      });
    });
    this.overlay.querySelectorAll('[data-pack-rename]').forEach(button => {
      button.addEventListener('click', () => {
        const entry = this.entries.find(item => item.pack.id === button.getAttribute('data-pack-rename'));
        if (!entry) return;
        const name = window.prompt('Rename pack', entry.pack.name);
        if (!name || !name.trim()) return;
        const renamed = normalizePack({ ...JSON.parse(JSON.stringify(entry.pack)), name: name.trim() });
        try {
          saveUserPack(renamed);
          this.refreshEntries();
          if (this.activePack?.id === entry.pack.id) this.setActivePack(renamed, 'user', false);
          this.setStatus(`Renamed to "${renamed.name}".`, 'success');
          this.render();
        } catch (error) {
          this.setStatus(`Rename failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
        }
      });
    });
    this.overlay.querySelectorAll('[data-pack-export]').forEach(button => {
      button.addEventListener('click', () => {
        const entry = this.entries.find(item => item.pack.id === button.getAttribute('data-pack-export'));
        if (entry) this.exportPack(entry.pack);
      });
    });
    this.overlay.querySelectorAll('[data-pack-delete]').forEach(button => {
      button.addEventListener('click', () => {
        if (button.disabled) return;
        const id = button.getAttribute('data-pack-delete');
        if (!window.confirm('Delete this local pack?')) return;
        deleteUserPack(id);
        this.refreshEntries();
        if (this.activePack?.id === id) {
          const next = this.entries[0];
          if (next) this.setActivePack(next.pack, next.source, false);
          else this.activePack = null;
        }
        this.setStatus('Deleted local pack.', 'info');
        this.render();
      });
    });
  }

  exportPack(pack) {
    if (!pack) return;
    const validation = validatePack(normalizePack(pack));
    if (!validation.valid) {
      this.setStatus(`Export blocked: ${validation.errors.slice(0, 3).join(' | ')}`, 'error');
      return;
    }
    const json = JSON.stringify(normalizePack(pack), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${pack.id || 'lokarta-pack'}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    this.setStatus(`Exported ${anchor.download}.`, 'success');
  }

  importPack(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || ''));
        const pack = normalizePack(raw);
        const validation = validatePack(pack);
        if (!validation.valid) {
          this.setStatus(`Import rejected: ${validation.errors.slice(0, 5).join(' | ')}`, 'error');
          return;
        }
        const existing = this.entries.find(entry => entry.pack.id === pack.id);
        const imported = existing
          ? normalizePack({ ...pack, id: `${pack.id}-import-${Date.now().toString(36)}`, name: `${pack.name} Imported` })
          : pack;
        saveUserPack(imported);
        this.refreshEntries();
        this.setActivePack(imported, 'user', false);
        this.setStatus(`Imported "${imported.name}".`, 'success');
        this.render();
      } catch (error) {
        this.setStatus(`Import failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    };
    reader.onerror = () => this.setStatus('Could not read the selected file.', 'error');
    reader.readAsText(file);
  }
}

export async function openForge(app) {
  const ui = new ForgeUI(app);
  await ui.mount();
  return ui;
}

export default ForgeUI;
