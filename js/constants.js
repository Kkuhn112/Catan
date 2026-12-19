export const GAME_TITLE = 'Hexhaven';

export const RESOURCES = ['lumber', 'brick', 'wool', 'grain', 'ore'];

export const RESOURCE_INFO = {
  lumber: { label: 'Lumber', color: '#3d6b47', terrain: 'forest' },
  brick: { label: 'Brick', color: '#b45f3c', terrain: 'hills' },
  wool: { label: 'Wool', color: '#8bb35a', terrain: 'pasture' },
  grain: { label: 'Grain', color: '#d8ae3f', terrain: 'fields' },
  ore: { label: 'Ore', color: '#6f7480', terrain: 'mountains' },
};

export const TERRAIN_INFO = {
  forest: { label: 'Forest', resource: 'lumber' },
  hills: { label: 'Hills', resource: 'brick' },
  pasture: { label: 'Pasture', resource: 'wool' },
  fields: { label: 'Fields', resource: 'grain' },
  mountains: { label: 'Mountains', resource: 'ore' },
  desert: { label: 'Desert', resource: null },
  lake: { label: 'Lake', resource: null },
  gold: { label: 'Gold field', resource: null },
};

export const TERRAIN_COUNTS = {
  forest: 4,
  hills: 3,
  pasture: 4,
  fields: 4,
  mountains: 3,
  desert: 1,
};

export const NUMBER_TOKENS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

// Dots under each number: how many of the 36 dice outcomes produce it.
export const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

export const HARBOR_TYPES = ['any', 'any', 'any', 'any', 'lumber', 'brick', 'wool', 'grain', 'ore'];

export const COSTS = {
  road: { lumber: 1, brick: 1 },
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
  dev: { wool: 1, grain: 1, ore: 1 },
  ship: { lumber: 1, wool: 1 },
};

export const PIECES = { road: 15, settlement: 5, city: 4, ship: 15 };

export const BANK_SIZE = 19;

export const DEV_DECK = {
  knight: 14,
  victory: 5,
  roadBuilding: 2,
  yearOfPlenty: 2,
  monopoly: 2,
};

export const DEV_INFO = {
  knight: {
    label: 'Knight',
    text: 'Move the bandit and steal one resource from a player next to its new hex. Counts toward Largest Army.',
  },
  victory: {
    label: 'Victory Point',
    text: 'Worth 1 victory point. Kept hidden until it wins you the game.',
  },
  roadBuilding: {
    label: 'Road Building',
    text: 'Place 2 roads for free.',
  },
  yearOfPlenty: {
    label: 'Year of Plenty',
    text: 'Take any 2 resources from the bank.',
  },
  monopoly: {
    label: 'Monopoly',
    text: 'Name a resource. Every other player gives you all of theirs.',
  },
};

export const PLAYER_COLORS = [
  { id: 'vermilion', label: 'Vermilion', hex: '#d0483a', ink: '#ffffff' },
  { id: 'cobalt', label: 'Cobalt', hex: '#2d63b0', ink: '#ffffff' },
  { id: 'saffron', label: 'Saffron', hex: '#e7a524', ink: '#1d2125' },
  { id: 'ivory', label: 'Ivory', hex: '#efe8d8', ink: '#1d2125' },
  { id: 'plum', label: 'Plum', hex: '#7b4a93', ink: '#ffffff' },
  { id: 'teal', label: 'Teal', hex: '#1d8a85', ink: '#ffffff' },
];

export const DEFAULT_NAMES = ['Ada', 'Bram', 'Cleo', 'Dorian', 'Esme', 'Felix'];

// The large island seats five or six. It has more tiles, harbors, bank
// cards and development cards, and adds a special building phase between
// turns (see endTurn in game.js).
export const BOARD_SIZES = {
  standard: {
    label: 'Standard',
    tiles: 19,
    maxPlayers: 4,
    terrain: TERRAIN_COUNTS,
    numbers: NUMBER_TOKENS,
    harbors: HARBOR_TYPES,
    bank: BANK_SIZE,
    deck: DEV_DECK,
  },
  large: {
    label: 'Large',
    tiles: 30,
    maxPlayers: 6,
    terrain: { forest: 6, hills: 5, pasture: 6, fields: 6, mountains: 5, desert: 2 },
    numbers: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12],
    harbors: ['any', 'any', 'any', 'any', 'any', 'lumber', 'brick', 'wool', 'wool', 'grain', 'ore'],
    bank: 24,
    deck: { knight: 20, victory: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 },
  },
};

export const boardSpec = (size) => BOARD_SIZES[size] || BOARD_SIZES.standard;

// Island seas: a main island and a ring of small islands across open water,
// reached by ship. Gold fields pay any resource you choose. The first
// settlement each player builds on each small island earns 2 bonus points,
// and the game is played to 14 points.
export const SEA_SPEC = {
  label: 'Islands',
  maxPlayers: 4,
  target: 14,
  islandBonus: 2,
  mainIsland: { forest: 3, hills: 3, pasture: 3, fields: 3, mountains: 3, desert: 1 },
  smallIslands: [3, 3, 2, 2],
  smallTerrain: { forest: 2, hills: 1, pasture: 2, fields: 2, mountains: 1, gold: 2 },
  terrain: { forest: 5, hills: 4, pasture: 5, fields: 5, mountains: 4, gold: 2, desert: 1 },
  numbers: [2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 12],
  harbors: ['any', 'any', 'any', 'lumber', 'brick', 'wool', 'grain', 'ore'],
};
