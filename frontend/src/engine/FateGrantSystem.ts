import { FateCard, DraftOffer } from '../types/fate';
import { VocationType } from '../types/api';
import { PlayerEntity } from '../types/entity';
import { GridMap } from './GridMap';
import { Item } from '../types/item';

export class FateGrantSystem {
  // Auto-granted on a fresh Level 1 run (not a draft choice): the vocation's
  // primary weapon plus one random additional weapon.
  public static readonly PRIMARY_WEAPON_BY_VOCATION: Record<VocationType, string> = {
    magician: 'card_apprentice_wand',
    archer: 'card_composite_bow',
    fighter: 'card_broadsword',
    paladin: 'card_radiant_warhammer',
  };

  private static CARD_DATABASE: FateCard[] = [
    // Magician Cards
    {
      id: 'card_wand_spark',
      name: 'Wand Spark',
      rarity: 'common',
      icon: '✨',
      description: 'Cast instant radiant bolt for 12–16 magic damage.',
      statBonusText: '12–16 Dmg (0 MP)',
      vocationAffinity: 'magician',
      item: {
        item_id: 'spell_wand_spark',
        name: 'Wand Spark',
        type: 'spell',
        quantity: 1,
        stat_bonus: 14,
        manaCost: 0,
        cooldown: 1.0,
        icon: '✨',
      },
    },
    {
      id: 'card_light_spell',
      name: 'Radiant Light Spell',
      rarity: 'common',
      icon: '💡',
      description: 'Expand illuminated line-of-sight to 7 tiles for 30 seconds.',
      statBonusText: '7-Tile Vision (15 MP)',
      vocationAffinity: 'magician',
      item: {
        item_id: 'spell_light',
        name: 'Light Spell',
        type: 'spell',
        quantity: 1,
        stat_bonus: 7,
        manaCost: 15,
        cooldown: 5.0,
        icon: '💡',
      },
    },
    {
      id: 'card_energy_beam',
      name: 'Arcane Energy Beam',
      rarity: 'rare',
      icon: '⚡',
      description: 'Unleash a piercing linear ray striking all enemies across 4 tiles for 30–40 damage.',
      statBonusText: '30–40 Linear Dmg (30 MP)',
      vocationAffinity: 'magician',
      item: {
        item_id: 'spell_energy_beam',
        name: 'Energy Beam',
        type: 'spell',
        quantity: 1,
        stat_bonus: 35,
        manaCost: 30,
        cooldown: 3.0,
        icon: '⚡',
      },
    },
    {
      id: 'card_apprentice_wand',
      name: 'Apprentice Wand',
      rarity: 'common',
      icon: '🪄',
      description: 'Carved hazel wand boosting magic projectile accuracy and spell focus.',
      statBonusText: '+3 Spell Power',
      vocationAffinity: 'magician',
      item: {
        item_id: 'apprentice_wand',
        name: 'Apprentice Wand',
        type: 'weapon',
        quantity: 1,
        stat_bonus: 3,
        icon: '🪄',
      },
    },
    {
      id: 'card_astral_scepter',
      name: 'Astral Scepter',
      rarity: 'epic',
      icon: '🔮',
      description: 'Ancient scepter pulsating with cosmic resonance, enhancing all elemental spell damage.',
      statBonusText: '+8 Spell Power',
      vocationAffinity: 'magician',
      item: {
        item_id: 'astral_scepter',
        name: 'Astral Scepter',
        type: 'weapon',
        quantity: 1,
        stat_bonus: 8,
        icon: '🔮',
      },
    },

    // Archer Cards
    {
      id: 'card_bow_shot',
      name: 'Hunting Bow & Shot',
      rarity: 'common',
      icon: '🏹',
      description: 'Fire a precision physical arrow at distant monsters within line-of-sight (14–18 damage).',
      statBonusText: '14–18 Dmg (1 Arrow)',
      vocationAffinity: 'archer',
      item: {
        item_id: 'spell_bow_shot',
        name: 'Bow Shot',
        type: 'spell',
        quantity: 1,
        stat_bonus: 16,
        cooldown: 1.0,
        icon: '🏹',
      },
    },
    {
      id: 'card_power_shot',
      name: 'Power Shot',
      rarity: 'rare',
      icon: '🎯',
      description: 'Draw bow to full tension for a devastating burst strike dealing 32–42 damage.',
      statBonusText: '32–42 Dmg (4s CD)',
      vocationAffinity: 'archer',
      item: {
        item_id: 'spell_power_shot',
        name: 'Power Shot',
        type: 'spell',
        quantity: 1,
        stat_bonus: 37,
        cooldown: 4.0,
        icon: '🎯',
      },
    },
    {
      id: 'card_quiver_arrows',
      name: 'Quiver of Arrows',
      rarity: 'common',
      icon: '📦',
      description: 'Bundle of 15 fletched iron-tipped dungeon arrows.',
      statBonusText: '15 Arrows',
      vocationAffinity: 'archer',
      item: {
        item_id: 'arrows',
        name: 'Arrows',
        type: 'ammo',
        quantity: 15,
        stat_bonus: 0,
        icon: '🏹',
      },
    },
    {
      id: 'card_composite_bow',
      name: 'Composite Longbow',
      rarity: 'epic',
      icon: '🏹',
      description: 'High-draw recurve bow extending attack range and piercing through armor.',
      statBonusText: '+6 Ranged Power',
      vocationAffinity: 'archer',
      item: {
        item_id: 'composite_bow',
        name: 'Composite Longbow',
        type: 'weapon',
        quantity: 1,
        stat_bonus: 6,
        icon: '🏹',
      },
    },

    // Fighter Cards
    {
      id: 'card_iron_shortsword',
      name: 'Iron Shortsword & Slash',
      rarity: 'common',
      icon: '⚔️',
      description: 'Swift melee blade strike dealing 16–22 physical damage to adjacent foes.',
      statBonusText: '16–22 Melee Dmg',
      vocationAffinity: 'fighter',
      item: {
        item_id: 'spell_slash',
        name: 'Sword Slash',
        type: 'spell',
        quantity: 1,
        stat_bonus: 18,
        cooldown: 0.8,
        icon: '⚔️',
      },
    },
    {
      id: 'card_fighter_cleave',
      name: 'Whirlwind Cleave',
      rarity: 'rare',
      icon: '🌪️',
      description: 'Sweeping wide arc slashing all adjacent monsters for 24–34 physical damage.',
      statBonusText: '24–34 Multi Dmg (10 MP)',
      vocationAffinity: 'fighter',
      item: {
        item_id: 'spell_cleave',
        name: 'Sweeping Cleave',
        type: 'spell',
        quantity: 1,
        stat_bonus: 28,
        manaCost: 10,
        cooldown: 2.5,
        icon: '🌪️',
      },
    },
    {
      id: 'card_fighter_fortify',
      name: 'Shield Wall / Fortify',
      rarity: 'common',
      icon: '🛡️',
      description: 'Assume an unyielding defensive stance reducing incoming damage by 50% for 10 seconds.',
      statBonusText: '-50% Dmg Taken (15 MP)',
      vocationAffinity: 'fighter',
      item: {
        item_id: 'spell_fortify',
        name: 'Fortify Stance',
        type: 'spell',
        quantity: 1,
        stat_bonus: 50,
        manaCost: 15,
        cooldown: 12.0,
        icon: '🛡️',
      },
    },
    {
      id: 'card_broadsword',
      name: 'Tempered Broadsword',
      rarity: 'epic',
      icon: '🗡️',
      description: 'Heavy double-edged steel broadsword delivering bone-crushing melee swings.',
      statBonusText: '+7 Melee Power',
      vocationAffinity: 'fighter',
      item: {
        item_id: 'tempered_broadsword',
        name: 'Tempered Broadsword',
        type: 'weapon',
        quantity: 1,
        stat_bonus: 7,
        icon: '🗡️',
      },
    },

    // Paladin Cards
    {
      id: 'card_holy_strike',
      name: 'Holy Warhammer Strike',
      rarity: 'common',
      icon: '🔨',
      description: 'Smite an adjacent monster with consecrated golden power for 18–26 holy damage.',
      statBonusText: '18–26 Holy Dmg (10 MP)',
      vocationAffinity: 'paladin',
      item: {
        item_id: 'spell_holy_strike',
        name: 'Holy Strike',
        type: 'spell',
        quantity: 1,
        stat_bonus: 22,
        manaCost: 10,
        cooldown: 1.2,
        icon: '🔨',
      },
    },
    {
      id: 'card_healing_prayer',
      name: 'Healing Prayer',
      rarity: 'common',
      icon: '✨',
      description: 'Channel sacred light to restore 35–50 Health points immediately.',
      statBonusText: 'Heal 35–50 HP (25 MP)',
      vocationAffinity: 'paladin',
      item: {
        item_id: 'spell_healing_prayer',
        name: 'Healing Prayer',
        type: 'spell',
        quantity: 1,
        stat_bonus: 42,
        manaCost: 25,
        cooldown: 6.0,
        icon: '💖',
      },
    },
    {
      id: 'card_holy_radiance',
      name: 'Holy Radiance',
      rarity: 'rare',
      icon: '☀️',
      description: 'Unleash a burst of sanctified radiance, damaging all surrounding undead monsters for 20–30 damage.',
      statBonusText: '20–30 Area Dmg (30 MP)',
      vocationAffinity: 'paladin',
      item: {
        item_id: 'spell_holy_radiance',
        name: 'Holy Radiance',
        type: 'spell',
        quantity: 1,
        stat_bonus: 25,
        manaCost: 30,
        cooldown: 8.0,
        icon: '☀️',
      },
    },
    {
      id: 'card_radiant_warhammer',
      name: 'Consecrated Warhammer',
      rarity: 'epic',
      icon: '⚒️',
      description: 'Heavy gilded maul blessed by the High Templars.',
      statBonusText: '+6 Holy Power, +3 Armor',
      vocationAffinity: 'paladin',
      item: {
        item_id: 'consecrated_warhammer',
        name: 'Consecrated Warhammer',
        type: 'weapon',
        quantity: 1,
        stat_bonus: 6,
        icon: '⚒️',
      },
    },

    // Universal Consumables, Armor, Relics & Tools
    {
      id: 'card_health_potion_x3',
      name: 'Health Potion Stash',
      rarity: 'common',
      icon: '🧪',
      description: 'A set of 3 crimson restorative draughts (restores +30 HP each).',
      statBonusText: '+30 HP x 3',
      item: {
        item_id: 'health_potion',
        name: 'Health Potion',
        type: 'consumable',
        quantity: 3,
        stat_bonus: 30,
        icon: '🧪',
      },
    },
    {
      id: 'card_mana_potion_x3',
      name: 'Mana Potion Stash',
      rarity: 'common',
      icon: '🔷',
      description: 'A set of 3 cobalt ether draughts (restores +40 Mana each).',
      statBonusText: '+40 MP x 3',
      item: {
        item_id: 'mana_potion',
        name: 'Mana Potion',
        type: 'consumable',
        quantity: 3,
        stat_bonus: 40,
        icon: '🔷',
      },
    },
    {
      id: 'card_wooden_torch_x3',
      name: 'Ever-Burning Torches',
      rarity: 'common',
      icon: '🔥',
      description: 'A bundle of 3 pitch-soaked dungeon torches illuminating 6 tiles when held in off-hand.',
      statBonusText: '+6 Light Radius x 3',
      item: {
        item_id: 'torch',
        name: 'Wooden Torch',
        type: 'offhand',
        quantity: 3,
        stat_bonus: 6,
        icon: '🔥',
      },
    },
    {
      id: 'card_iron_buckler',
      name: 'Reinforced Buckler',
      rarity: 'common',
      icon: '🛡️',
      description: 'A sturdy iron-rimmed off-hand buckler absorbing blows.',
      statBonusText: '+4 Armor',
      item: {
        item_id: 'buckler',
        name: 'Reinforced Buckler',
        type: 'offhand',
        quantity: 1,
        stat_bonus: 4,
        icon: '🛡️',
      },
    },
    {
      id: 'card_plate_armor',
      name: 'Knight Plate Body',
      rarity: 'rare',
      icon: '🦺',
      description: 'Heavy interlocking steel cuirass protecting vital organs from lethal damage.',
      statBonusText: '+8 Armor',
      item: {
        item_id: 'plate_armor',
        name: 'Knight Plate Armor',
        type: 'armor',
        quantity: 1,
        stat_bonus: 8,
        icon: '🦺',
      },
    },
    {
      id: 'card_relic_luminous_amulet',
      name: 'Luminous Relic Amulet',
      rarity: 'epic',
      icon: '📿',
      description: 'Sacred luminescent charm boosting max health, mana, and ambient glow.',
      statBonusText: '+20 Max HP/MP, +1 Glow',
      item: {
        item_id: 'relic_luminous_amulet',
        name: 'Luminous Amulet',
        type: 'relic',
        quantity: 1,
        stat_bonus: 20,
        icon: '📿',
      },
    },
    {
      id: 'card_relic_champions_crest',
      name: "Champion's Crest",
      rarity: 'legendary',
      icon: '👑',
      description: 'Ancient artifact of legend that enhances all combat damage by +20%.',
      statBonusText: '+20% Damage, +15 Max HP',
      item: {
        item_id: 'relic_champions_crest',
        name: "Champion's Crest",
        type: 'relic',
        quantity: 1,
        stat_bonus: 15,
        icon: '👑',
      },
    },
  ];

  /**
   * Auto-grant the vocation's primary weapon and one random additional weapon.
   * Called once at the start of a fresh Level 1 run; no draft choice involved.
   */
  public static grantStarterWeapons(
    player: PlayerEntity,
    gridMap: GridMap | null = null,
    rng: () => number = Math.random
  ): {
    addedToHotbar: string[];
    addedToBackpack: string[];
    droppedOnFloor: string[];
    primary: FateCard | null;
    secondary: FateCard | null;
    skipped: boolean;
  } {
    const empty = {
      addedToHotbar: [] as string[],
      addedToBackpack: [] as string[],
      droppedOnFloor: [] as string[],
      primary: null as FateCard | null,
      secondary: null as FateCard | null,
      skipped: false,
    };
    if (!player) return { ...empty, skipped: true };

    const equippedWeapon = player.paperdoll?.main_hand?.type === 'weapon';
    const carriedWeapon = [...player.action_bar, ...player.backpack]
      .some(item => item?.type === 'weapon');
    if (equippedWeapon || carriedWeapon) {
      return { ...empty, skipped: true };
    }

    const primaryId = this.PRIMARY_WEAPON_BY_VOCATION[player.vocation];
    const primary = this.CARD_DATABASE.find(card =>
      card.id === primaryId && card.item?.type === 'weapon'
    ) || this.CARD_DATABASE.find(card =>
      card.vocationAffinity === player.vocation && card.item?.type === 'weapon'
    );
    if (!primary) return { ...empty, skipped: true };

    const otherWeapons = this.CARD_DATABASE.filter(card =>
      card.item?.type === 'weapon' && card.id !== primary.id
    );
    const roll = typeof rng === 'function' ? rng() : Math.random();
    const index = Math.min(otherWeapons.length - 1, Math.max(0, Math.floor(roll * otherWeapons.length)));
    const secondary = otherWeapons[index] || null;
    const granted = [primary, secondary].filter((card): card is FateCard => Boolean(card));

    // gridMap is optional for the common Level 1 path (action bar always has room),
    // but applyDraftedCards only needs it when inventory is full.
    const result = this.applyDraftedCards(player, granted, gridMap);

    return {
      ...result,
      primary,
      secondary,
      skipped: false,
    };
  }

  public static generateDraftOffer(vocation: VocationType, level = 1): DraftOffer {
    const pool = [...this.CARD_DATABASE];

    // Separate into aligned cards and generic/other cards
    const alignedCards = pool.filter(c => c.vocationAffinity === vocation);
    const otherCards = pool.filter(c => !c.vocationAffinity || c.vocationAffinity !== vocation);

    // Shuffle both sets
    this.shuffle(alignedCards);
    this.shuffle(otherCards);

    const chosenCards: FateCard[] = [];

    if (level === 1) {
      // Guaranteed at least 2 vocation-aligned core abilities/tools
      const alignedCount = Math.min(2, alignedCards.length);
      for (let i = 0; i < alignedCount; i++) {
        chosenCards.push(alignedCards[i]);
      }
      // Fill remaining 3 cards from available pool
      const remainingPool = [...alignedCards.slice(alignedCount), ...otherCards];
      this.shuffle(remainingPool);
      for (const card of remainingPool) {
        if (chosenCards.length >= 5) break;
        if (!chosenCards.some(c => c.id === card.id)) {
          chosenCards.push(card);
        }
      }
    } else {
      // Level 2+: Weighted draw incorporating higher rarities
      const allShuffled = [...pool];
      this.shuffle(allShuffled);
      for (const card of allShuffled) {
        if (chosenCards.length >= 5) break;
        if (!chosenCards.some(c => c.id === card.id)) {
          chosenCards.push(card);
        }
      }
    }

    // Ensure exactly 5 distinct cards
    return {
      cards: chosenCards.slice(0, 5),
      requiredSelections: { min: 1, max: 2 },
    };
  }

  public static applyDraftedCards(
    player: PlayerEntity,
    cards: FateCard[],
    gridMap: GridMap | null = null
  ): { addedToHotbar: string[]; addedToBackpack: string[]; droppedOnFloor: string[] } {
    const result = {
      addedToHotbar: [] as string[],
      addedToBackpack: [] as string[],
      droppedOnFloor: [] as string[],
    };

    for (const card of cards) {
      const itemToPlace: Item = { ...card.item };

      // 1. Try placing into lowest empty Action Slot (0..9)
      let placedInHotbar = false;
      for (let i = 0; i < player.action_bar.length; i++) {
        if (player.action_bar[i] === null) {
          player.action_bar[i] = itemToPlace;
          result.addedToHotbar.push(`${itemToPlace.name} (Slot ${i + 1})`);
          placedInHotbar = true;
          break;
        }
      }

      // If drafting a bow weapon/spell, grant a starter quiver of 20 arrows if none exist
      if (itemToPlace.item_id.includes('bow')) {
        const hasArrows = player.action_bar.some(s => s?.item_id === 'arrows') || player.backpack.some(s => s?.item_id === 'arrows');
        if (!hasArrows) {
          const arrowItem: Item = {
            item_id: 'arrows',
            name: 'Arrows',
            type: 'ammo',
            quantity: 20,
            stat_bonus: 0,
            icon: '🏹',
          };
          const emptyBp = player.backpack.findIndex(s => s === null);
          if (emptyBp !== -1) {
            player.backpack[emptyBp] = arrowItem;
            result.addedToBackpack.push('Starter Arrows (x20)');
          }
        }
      }

      if (placedInHotbar) continue;

      // 2. Try placing into lowest empty Backpack Slot (0..5)
      let placedInBackpack = false;
      for (let i = 0; i < player.backpack.length; i++) {
        if (player.backpack[i] === null) {
          player.backpack[i] = itemToPlace;
          result.addedToBackpack.push(`${itemToPlace.name} (Backpack ${i + 1})`);
          placedInBackpack = true;
          break;
        }
      }

      if (placedInBackpack) continue;

      // 3. Drop onto floor
      if (gridMap) {
        gridMap.addItem(player.x, player.y, itemToPlace);
        result.droppedOnFloor.push(itemToPlace.name);
      }
    }

    return result;
  }

  private static shuffle<T>(array: T[]): void {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
  }
}
