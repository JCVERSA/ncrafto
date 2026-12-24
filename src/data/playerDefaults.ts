import type {
  PlayerAnnouncementTemplate,
  PlayerEffectId,
  PlayerKit,
  PlayerMacro,
  PlayerModerationPolicy,
  PlayerRecordsSnapshot,
  PlayerWaypoint,
} from '../types/panel.ts';

export const PRESET_PLAYER_TAGS: readonly string[] = [
  'Builder',
  'VIP',
  'New',
  'Moderator',
  'Watchlist',
];

export const KIT_ITEM_CATALOG: ReadonlyArray<{ id: string; label: string; category: string }> = [
  { id: 'cooked_beef', label: 'Steak', category: 'Food' },
  { id: 'bread', label: 'Bread', category: 'Food' },
  { id: 'golden_apple', label: 'Golden Apple', category: 'Food' },
  { id: 'golden_carrot', label: 'Golden Carrot', category: 'Food' },
  { id: 'torch', label: 'Torch', category: 'Blocks' },
  { id: 'oak_log', label: 'Oak Log', category: 'Blocks' },
  { id: 'oak_planks', label: 'Oak Planks', category: 'Blocks' },
  { id: 'cobblestone', label: 'Cobblestone', category: 'Blocks' },
  { id: 'stone_bricks', label: 'Stone Bricks', category: 'Blocks' },
  { id: 'glass', label: 'Glass', category: 'Blocks' },
  { id: 'wooden_pickaxe', label: 'Wooden Pickaxe', category: 'Tools' },
  { id: 'stone_pickaxe', label: 'Stone Pickaxe', category: 'Tools' },
  { id: 'iron_pickaxe', label: 'Iron Pickaxe', category: 'Tools' },
  { id: 'diamond_pickaxe', label: 'Diamond Pickaxe', category: 'Tools' },
  { id: 'iron_axe', label: 'Iron Axe', category: 'Tools' },
  { id: 'diamond_axe', label: 'Diamond Axe', category: 'Tools' },
  { id: 'iron_shovel', label: 'Iron Shovel', category: 'Tools' },
  { id: 'iron_sword', label: 'Iron Sword', category: 'Combat' },
  { id: 'diamond_sword', label: 'Diamond Sword', category: 'Combat' },
  { id: 'bow', label: 'Bow', category: 'Combat' },
  { id: 'arrow', label: 'Arrow', category: 'Combat' },
  { id: 'shield', label: 'Shield', category: 'Combat' },
  { id: 'iron_helmet', label: 'Iron Helmet', category: 'Armor' },
  { id: 'iron_chestplate', label: 'Iron Chestplate', category: 'Armor' },
  { id: 'iron_leggings', label: 'Iron Leggings', category: 'Armor' },
  { id: 'iron_boots', label: 'Iron Boots', category: 'Armor' },
  { id: 'diamond_helmet', label: 'Diamond Helmet', category: 'Armor' },
  { id: 'diamond_chestplate', label: 'Diamond Chestplate', category: 'Armor' },
  { id: 'diamond_leggings', label: 'Diamond Leggings', category: 'Armor' },
  { id: 'diamond_boots', label: 'Diamond Boots', category: 'Armor' },
  { id: 'bed', label: 'Bed', category: 'Utility' },
  { id: 'crafting_table', label: 'Crafting Table', category: 'Utility' },
  { id: 'furnace', label: 'Furnace', category: 'Utility' },
  { id: 'chest', label: 'Chest', category: 'Utility' },
  { id: 'water_bucket', label: 'Water Bucket', category: 'Utility' },
  { id: 'ender_pearl', label: 'Ender Pearl', category: 'Utility' },
  { id: 'elytra', label: 'Elytra', category: 'Utility' },
  { id: 'firework_rocket', label: 'Firework Rocket', category: 'Utility' },
  { id: 'spyglass', label: 'Spyglass', category: 'Utility' },
  { id: 'map', label: 'Map', category: 'Utility' },
];

export const PLAYER_EFFECT_PRESETS: ReadonlyArray<{
  id: PlayerEffectId;
  label: string;
  defaultDuration: number;
  defaultAmplifier: number;
}> = [
  { id: 'speed', label: 'Speed', defaultDuration: 120, defaultAmplifier: 1 },
  { id: 'night_vision', label: 'Night Vision', defaultDuration: 300, defaultAmplifier: 0 },
  { id: 'haste', label: 'Haste', defaultDuration: 180, defaultAmplifier: 1 },
  { id: 'resistance', label: 'Resistance', defaultDuration: 120, defaultAmplifier: 0 },
  { id: 'water_breathing', label: 'Water Breathing', defaultDuration: 300, defaultAmplifier: 0 },
  { id: 'fire_resistance', label: 'Fire Resistance', defaultDuration: 180, defaultAmplifier: 0 },
  { id: 'regeneration', label: 'Regeneration', defaultDuration: 60, defaultAmplifier: 1 },
  { id: 'jump_boost', label: 'Jump Boost', defaultDuration: 120, defaultAmplifier: 1 },
  { id: 'strength', label: 'Strength', defaultDuration: 120, defaultAmplifier: 0 },
  { id: 'slow_falling', label: 'Slow Falling', defaultDuration: 60, defaultAmplifier: 0 },
  { id: 'invisibility', label: 'Invisibility', defaultDuration: 120, defaultAmplifier: 0 },
  { id: 'slowness', label: 'Slowness', defaultDuration: 60, defaultAmplifier: 2 },
  { id: 'mining_fatigue', label: 'Mining Fatigue', defaultDuration: 60, defaultAmplifier: 2 },
];

export function createDefaultWaypoints(): PlayerWaypoint[] {
  return [
    { id: 'wp-spawn', name: 'World Spawn', x: 0, y: 72, z: 0, dimension: 'overworld', isJail: false },
    { id: 'wp-shop', name: 'Shop District', x: 120, y: 68, z: -48, dimension: 'overworld', isJail: false },
    { id: 'wp-nether', name: 'Nether Hub', x: 0, y: 120, z: 0, dimension: 'nether', isJail: false },
    { id: 'wp-arena', name: 'Event Arena', x: -240, y: 70, z: 180, dimension: 'overworld', isJail: false },
    { id: 'wp-jail', name: 'Holding Cell', x: 0, y: 140, z: 0, dimension: 'overworld', isJail: true },
  ];
}

export function createDefaultAnnouncements(): PlayerAnnouncementTemplate[] {
  return [
    {
      id: 'ann-restart',
      label: 'Restart Warning',
      mode: 'title',
      title: 'Server Restarting',
      subtitle: 'Please finish trades and find a safe spot',
    },
    {
      id: 'ann-event',
      label: 'Event Starting',
      mode: 'title',
      title: 'Event Starting Soon',
      subtitle: 'Head to the Event Arena or ask staff for a TP',
    },
    {
      id: 'ann-rules',
      label: 'Rules Reminder',
      mode: 'actionbar',
      title: 'Friendly reminder: respect builds, no griefing, and keep lag clocks minimal.',
      subtitle: '',
    },
  ];
}

export function createDefaultKits(): PlayerKit[] {
  return [
    {
      id: 'kit-starter',
      name: 'Starter Kit',
      description: 'Iron tools, torches, bed, and food for new arrivals.',
      items: [
        { item: 'stone_pickaxe', amount: 1 },
        { item: 'iron_sword', amount: 1 },
        { item: 'cooked_beef', amount: 16 },
        { item: 'torch', amount: 32 },
        { item: 'bed', amount: 1 },
      ],
    },
    {
      id: 'kit-builder',
      name: 'Builder Kit',
      description: 'Building blocks, glass, and lighting supply bundle.',
      items: [
        { item: 'oak_planks', amount: 64 },
        { item: 'stone_bricks', amount: 64 },
        { item: 'glass', amount: 32 },
        { item: 'torch', amount: 64 },
        { item: 'crafting_table', amount: 1 },
      ],
    },
    {
      id: 'kit-arena',
      name: 'Arena Gear',
      description: 'Iron armor set, shield, sword, and golden apples.',
      items: [
        { item: 'iron_helmet', amount: 1 },
        { item: 'iron_chestplate', amount: 1 },
        { item: 'iron_leggings', amount: 1 },
        { item: 'iron_boots', amount: 1 },
        { item: 'iron_sword', amount: 1 },
        { item: 'shield', amount: 1 },
        { item: 'golden_apple', amount: 4 },
      ],
    },
    {
      id: 'kit-food',
      name: 'Food Pack',
      description: 'Quick sustenance drop for survival players.',
      items: [
        { item: 'cooked_beef', amount: 32 },
        { item: 'golden_carrot', amount: 16 },
        { item: 'bread', amount: 16 },
      ],
    },
  ];
}

export function createDefaultMacros(): PlayerMacro[] {
  return [
    {
      id: 'macro-event-prep',
      name: 'Event Prep',
      description: 'Heal, clear buffs, Adventure mode, Night Vision, and teleport to Event Arena.',
      steps: [
        { kind: 'clear-effects' },
        { kind: 'heal' },
        { kind: 'gamemode', value: 'adventure' },
        { kind: 'effect', value: 'night_vision', durationSeconds: 600, amplifier: 0 },
        { kind: 'tp-waypoint', value: 'wp-arena' },
        { kind: 'title', value: 'Event Ready', subtitle: 'Good luck and have fun' },
      ],
    },
    {
      id: 'macro-builder-setup',
      name: 'Builder Setup',
      description: 'Creative mode, Night Vision, Haste, and Builder Kit.',
      steps: [
        { kind: 'gamemode', value: 'creative' },
        { kind: 'effect', value: 'night_vision', durationSeconds: 1800, amplifier: 0 },
        { kind: 'effect', value: 'haste', durationSeconds: 600, amplifier: 1 },
        { kind: 'kit', value: 'kit-builder' },
      ],
    },
  ];
}

export function createDefaultModerationPolicy(): PlayerModerationPolicy {
  return {
    strikeThreshold: 3,
    strikeExpiryDays: 30,
    escalationAction: 'suggest-ban',
    webhookEnabled: false,
    webhookUrl: '',
    webhookEvents: {
      onJoinFlagged: true,
      onStrikeThreshold: true,
      onKick: false,
      onBan: true,
      onFreeze: true,
    },
  };
}

export function createEmptyPlayerRecords(): PlayerRecordsSnapshot {
  return {
    warnings: [],
    notes: [],
    events: [],
    sessions: [],
    tags: {},
    frozen: [],
    waypoints: createDefaultWaypoints(),
    announcements: createDefaultAnnouncements(),
    kits: createDefaultKits(),
    macros: createDefaultMacros(),
    appeals: {},
    policy: createDefaultModerationPolicy(),
    nextCaseNumber: 1001,
  };
}

export function hydratePlayerRecords(raw: Partial<PlayerRecordsSnapshot> | null | undefined): PlayerRecordsSnapshot {
  const defaults = createEmptyPlayerRecords();
  if (!raw || typeof raw !== 'object') return defaults;
  const rawPolicy = raw.policy && typeof raw.policy === 'object' ? raw.policy : undefined;
  return {
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    events: Array.isArray(raw.events) ? raw.events : [],
    sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
    tags: raw.tags && typeof raw.tags === 'object' ? raw.tags : {},
    frozen: Array.isArray(raw.frozen) ? raw.frozen : [],
    waypoints: Array.isArray(raw.waypoints) && raw.waypoints.length > 0 ? raw.waypoints : defaults.waypoints,
    announcements: Array.isArray(raw.announcements) && raw.announcements.length > 0 ? raw.announcements : defaults.announcements,
    kits: Array.isArray(raw.kits) && raw.kits.length > 0 ? raw.kits : defaults.kits,
    macros: Array.isArray(raw.macros) && raw.macros.length > 0 ? raw.macros : defaults.macros,
    appeals: raw.appeals && typeof raw.appeals === 'object' ? raw.appeals : {},
    policy: {
      ...defaults.policy,
      ...(rawPolicy ?? {}),
      webhookEvents: {
        ...defaults.policy.webhookEvents,
        ...(rawPolicy?.webhookEvents ?? {}),
      },
    },
    nextCaseNumber: typeof raw.nextCaseNumber === 'number' && Number.isFinite(raw.nextCaseNumber)
      ? Math.max(1001, Math.floor(raw.nextCaseNumber))
      : 1001,
  };
}

export function escapeCsvCellClient(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^\s+/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildRecordsCsvClient(snapshot: PlayerRecordsSnapshot): string {
  const header = ['RecordType', 'CaseNumber', 'Player', 'SeverityOrStatus', 'SummaryOrReason', 'Actor', 'ActiveOrPinned', 'CreatedAt'];
  const rows: string[][] = [header];
  for (const w of snapshot.warnings) {
    rows.push(['warning', w.caseNumber ? `#${w.caseNumber}` : '', w.playerName, w.severity, w.reason, w.createdBy, w.active ? 'active' : 'resolved', w.createdAt]);
  }
  for (const n of snapshot.notes) {
    rows.push(['note', '', n.playerName, 'note', n.content, n.author, n.pinned ? 'pinned' : 'standard', n.createdAt]);
  }
  for (const ev of snapshot.events) {
    rows.push(['event', '', ev.playerName, ev.type, ev.summary, ev.actor, '', ev.timestamp]);
  }
  for (const appeal of Object.values(snapshot.appeals)) {
    rows.push(['appeal', '', appeal.playerName, appeal.status, appeal.note, appeal.updatedBy, '', appeal.updatedAt]);
  }
  return `${rows.map((r) => r.map(escapeCsvCellClient).join(',')).join('\n')}\n`;
}

export function sanitizeTagClient(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
}
