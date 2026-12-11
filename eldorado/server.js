/* El Dorado — server-authoritative game server (Node.js + ws)
 *
 * Serves the static client files and runs the game logic over WebSocket.
 * Two players join the same room from different devices; the server validates
 * every move and broadcasts full state. Solo mode plays against a simple AI.
 *
 * Protocol (JSON over WebSocket):
 *   C->S {type:'join', name, mode ('ai'|'2p'), map, room?}
 *   S->C {type:'joined', playerId, color, roomId, state}
 *   C->S {type:'play_card', cardIndex, chosenSymbol?, destination?}
 *   C->S {type:'toggle_buy', cardIndex}
 *   C->S {type:'buy_card', marketIndex}
 *   C->S {type:'free_pick', cardId}         (after Transmitter)
 *   C->S {type:'enter_special', cardIndexes, destination}
 *   C->S {type:'remove_cards', cardIndexes}
 *   C->S {type:'end_turn', discardCardIndexes}
 *   S->C {type:'state', state}             (broadcast after every change)
 *   S->C {type:'error', message}
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8666;
const ROOT = path.resolve(__dirname, '..');

/* ---------- card library ---------- */

const TERRAIN = {
  jungle:   { color: '#3a7d44', symbol: '🌿', label: 'Jungle',   req: 'machete', any: false },
  river:    { color: '#2f6db5', symbol: '🌊', label: 'River',    req: 'paddle',  any: false },
  village:  { color: '#c9a227', symbol: '🏛️', label: 'Village',  req: 'coin',    any: false },
  rubble:   { color: '#8a7d68', symbol: '⛰️', label: 'Rubble',   req: 'any',     any: true },
  camp:     { color: '#b5484a', symbol: '⛺', label: 'Base Camp',req: 'any',     any: true },
  mountain: { color: '#353535', symbol: '⬛', label: 'Mountain', req: 'none',    any: false },
};

const CARD_LIBRARY = {
  sailor:    { id: 'sailor',    name: 'Sailor',    symbol: 'paddle',  power: 1, cost: 0 },
  explorer:  { id: 'explorer',  name: 'Explorer',  symbol: 'machete', power: 1, cost: 0 },
  traveler:  { id: 'traveler',  name: 'Traveler',  symbol: 'coin',    power: 1, cost: 0 },
  scout:     { id: 'scout',     name: 'Scout',     symbol: 'machete', power: 2, cost: 1 },
  trailblazer:{ id: 'trailblazer', name: 'Trailblazer', symbol: 'machete', power: 3, cost: 3 },
  pioneer:   { id: 'pioneer',   name: 'Pioneer',   symbol: 'machete', power: 5, cost: 5 },
  giantMachete: { id: 'giantMachete', name: 'Giant Machete', symbol: 'machete', power: 6, cost: 3, oneUse: true },
  captain:   { id: 'captain',   name: 'Captain',   symbol: 'paddle', power: 3, cost: 2 },
  photographer: { id: 'photographer', name: 'Photographer', symbol: 'coin', power: 2, cost: 2 },
  journalist: { id: 'journalist', name: 'Journalist', symbol: 'coin', power: 3, cost: 3 },
  treasureChest: { id: 'treasureChest', name: 'Treasure Chest', symbol: 'coin', power: 4, cost: 3 },
  millionaire: { id: 'millionaire', name: 'Millionaire', symbol: 'coin', power: 4, cost: 5 },
  jackOfAllTrades: { id: 'jackOfAllTrades', name: 'Jack of All Trades', symbol: 'wild', power: 1, cost: 2 },
  adventurer: { id: 'adventurer', name: 'Adventurer', symbol: 'wild', power: 2, cost: 4 },
  propPlane: { id: 'propPlane', name: 'Prop Plane', symbol: 'wild', power: 4, cost: 4, oneUse: true },
  transmitter: { id: 'transmitter', name: 'Transmitter', symbol: 'action', power: 0, cost: 4, action: true, oneUse: true },
  cartographer: { id: 'cartographer', name: 'Cartographer', symbol: 'action', power: 0, cost: 4, action: true },
  compass:   { id: 'compass',   name: 'Compass',   symbol: 'action', power: 0, cost: 2, action: true, oneUse: true },
  travelLog: { id: 'travelLog', name: 'Travel Log', symbol: 'action', power: 0, cost: 3, action: true, oneUse: true },
  scientist: { id: 'scientist', name: 'Scientist', symbol: 'action', power: 0, cost: 4, action: true, oneUse: true },
  native:    { id: 'native',    name: 'Native',    symbol: 'action', power: 0, cost: 5, action: true },
};

const MARKET_DECK_IDS = [
  'scout','scout','scout',
  'trailblazer','trailblazer','trailblazer',
  'pioneer','pioneer','pioneer',
  'giantMachete','giantMachete','giantMachete',
  'captain','captain','captain',
  'photographer','photographer','photographer',
  'journalist','journalist','journalist',
  'treasureChest','treasureChest','treasureChest',
  'millionaire','millionaire','millionaire',
  'jackOfAllTrades','jackOfAllTrades','jackOfAllTrades',
  'adventurer','adventurer','adventurer',
  'propPlane','propPlane','propPlane',
  'transmitter','transmitter','transmitter',
  'cartographer','cartographer','cartographer',
  'compass','compass','compass',
  'travelLog','travelLog','travelLog',
  'scientist','scientist','scientist',
  'native','native','native',
];

const STARTING_DECK_IDS = [
  'sailor', 'explorer', 'explorer', 'explorer',
  'traveler', 'traveler', 'traveler', 'traveler',
];

/* ---------- preset maps (mimic the game's suggested routes) ---------- */

const MAPS = {
  homeStretch: {
    name: 'Home Stretch',
    desc: 'Inspired by the 1-star setup',
    tiles: ['B', 'J', 'O', 'R', 'M', 'C', 'Jungle'],
    difficulty: 'Beginner',
    tilePositions: [
      {q:0,r:0},{q:7,r:-5},{q:12,r:-3},{q:18,r:-3},{q:23,r:-2},{q:27,r:1},
    ],
    finishTileIndex: 5,
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'home-start',terrain:'jungle',power:0,label:'Start',gate:false},
      {id:'home-1',terrain:'jungle',power:1,label:'Jungle',gate:false},
      {id:'home-2',terrain:'river',power:1,label:'River',gate:false},
      {id:'home-3',terrain:'village',power:1,label:'Village',gate:false},
      {id:'home-4',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'home-5',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'home-6',terrain:'river',power:2,label:'River',gate:false},
      {id:'home-7',terrain:'village',power:2,label:'Village',gate:false},
      {id:'home-8',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'home-9',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'home-10',terrain:'river',power:3,label:'River',gate:false},
      {id:'home-11',terrain:'village',power:3,label:'Village',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  windingPaths: {
    name: 'Winding Paths',
    desc: 'Inspired by the 2-star setup',
    tiles: ['B', 'I', 'F', 'G', 'C', 'Z', 'Jungle'],
    difficulty: 'Standard',
    tilePositions: [
      {q:0,r:0},{q:7,r:-5},{q:12,r:-6},{q:12,r:0},{q:19,r:-6},{q:24,r:-6},
    ],
    finishTileIndex: 5,
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'winding-start',terrain:'jungle',power:0,label:'Start',gate:false},
      {id:'winding-1',terrain:'jungle',power:1,label:'Jungle',gate:false},
      {id:'winding-2',terrain:'river',power:1,label:'River',gate:false},
      {id:'winding-3',terrain:'village',power:1,label:'Village',gate:false},
      {id:'winding-4',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'winding-5',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'winding-6',terrain:'river',power:2,label:'River',gate:false},
      {id:'winding-7',terrain:'village',power:2,label:'Village',gate:false},
      {id:'winding-8',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'winding-9',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'winding-10',terrain:'river',power:3,label:'River',gate:false},
      {id:'winding-11',terrain:'village',power:3,label:'Village',gate:false},
      {id:'winding-12',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  classic: {
    name: 'Over the River and Through the Woods',
    desc: 'Beginner — a winding starter inspired by the finalized layouts',
    tiles: ['B', 'R', 'C', 'K', 'F', 'P', 'N', 'H', 'J', 'Jungle'],
    difficulty: 'Beginner',
    tilePositions: [
      {q:0,r:0},{q:4,r:3},{q:11,r:-1},{q:18,r:-5},{q:22,r:-2},
      {q:26,r:1},{q:19,r:5},{q:12,r:9},{q:8,r:6},
    ],
    finishTileIndex: 5,
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'start',terrain:'jungle',power:0,label:'Start',gate:false},
      {id:'a1',terrain:'jungle',power:1,label:'Jungle',gate:false},
      {id:'a2',terrain:'river',power:1,label:'River',gate:false},
      {id:'a3',terrain:'village',power:1,label:'Village',gate:false},
      {id:'a4',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'a5',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'a6',terrain:'river',power:2,label:'River',gate:false},
      {id:'a7',terrain:'village',power:2,label:'Village',gate:false},
      {id:'a8',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'a9',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'a10',terrain:'river',power:3,label:'River',gate:false},
      {id:'a11',terrain:'village',power:3,label:'Village',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  jungle: {
    name: 'Short and Sweet',
    desc: 'Standard — a tight turn inspired by the finalized layouts',
    tiles: ['A', 'O', 'H', 'R', 'F', 'D', 'Jungle'],
    difficulty: 'Standard',
    tilePositions: [{q:0,r:0},{q:4,r:3},{q:11,r:-1},{q:18,r:-5},{q:22,r:-2},{q:29,r:-6}],
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'start',terrain:'jungle',power:0,label:'Start',gate:false},
      {id:'b1',terrain:'jungle',power:1,label:'Jungle',gate:false},
      {id:'b2',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'b3',terrain:'river',power:1,label:'River',gate:false},
      {id:'b4',terrain:'village',power:1,label:'Village',gate:false},
      {id:'b5',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'b6',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'b7',terrain:'river',power:2,label:'River',gate:false},
      {id:'b8',terrain:'village',power:2,label:'Village',gate:false},
      {id:'b9',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'b10',terrain:'river',power:3,label:'River',gate:false},
      {id:'b11',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'b12',terrain:'village',power:3,label:'Village',gate:false},
      {id:'b13',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  river: {
    name: 'Take Out the Trash',
    desc: 'Advanced — a longer bend inspired by the finalized layouts',
    tiles: ['A', 'L', 'F', 'I', 'H', 'D', 'R', 'Jungle'],
    difficulty: 'Advanced',
    tilePositions: [{q:0,r:0},{q:7,r:-4},{q:14,r:-8},{q:18,r:-5},{q:25,r:-9},{q:22,r:-2},{q:15,r:2}],
    finishTileIndex: 4,
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'start',terrain:'village',power:0,label:'Start',gate:false},
      {id:'c1',terrain:'river',power:1,label:'River',gate:false},
      {id:'c2',terrain:'village',power:1,label:'Village',gate:false},
      {id:'c3',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'c4',terrain:'river',power:2,label:'River',gate:false},
      {id:'c5',terrain:'village',power:2,label:'Village',gate:false},
      {id:'c6',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'c7',terrain:'river',power:3,label:'River',gate:false},
      {id:'c8',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'c9',terrain:'village',power:3,label:'Village',gate:false},
      {id:'c10',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'c11',terrain:'river',power:4,label:'River',gate:false},
      {id:'c12',terrain:'village',power:4,label:'Village',gate:false},
      {id:'c13',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  isthmus: {
    name: 'The Isthmus',
    desc: 'Expert — narrow jungle neck with river detour',
    tiles: ['A', 'I', 'M', 'Jungle'],
    difficulty: 'Expert',
    tilePositions: [{q:0,r:0},{q:7,r:-4},{q:11,r:-1}],
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'start',terrain:'jungle',power:0,label:'Start',gate:false},
      {id:'d1',terrain:'jungle',power:1,label:'Jungle',gate:false},
      {id:'d2',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'d3',terrain:'river',power:1,label:'River',gate:false},
      {id:'d4',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'d5',terrain:'river',power:2,label:'River',gate:false},
      {id:'d6',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'d7',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'d8',terrain:'jungle',power:2,label:'Jungle',gate:false},
      {id:'d9',terrain:'river',power:3,label:'River',gate:false},
      {id:'d10',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'d11',terrain:'village',power:3,label:'Village',gate:false},
      {id:'d12',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
  delta: {
    name: 'The River Delta',
    desc: 'Expert — many villages, rubble, and base camps',
    tiles: ['A', 'C', 'F', 'N', 'P', 'Water'],
    difficulty: 'Expert',
    tilePositions: [{q:0,r:0},{q:4,r:3},{q:11,r:-1},{q:18,r:-5},{q:-3,r:7}],
    finishTileIndex: 3,
    startPosition: {q:-3,r:0},
    spaces: [
      {id:'start',terrain:'village',power:0,label:'Start',gate:false},
      {id:'e1',terrain:'river',power:1,label:'River',gate:false},
      {id:'e2',terrain:'village',power:1,label:'Village',gate:false},
      {id:'e3',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'e4',terrain:'village',power:2,label:'Village',gate:false},
      {id:'e5',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'e6',terrain:'river',power:2,label:'River',gate:false},
      {id:'e7',terrain:'village',power:3,label:'Village',gate:false},
      {id:'e8',terrain:'rubble',power:2,label:'Rubble',gate:false},
      {id:'e9',terrain:'jungle',power:3,label:'Jungle',gate:false},
      {id:'e10',terrain:'village',power:3,label:'Village',gate:false},
      {id:'e11',terrain:'camp',power:1,label:'Base Camp',gate:false},
      {id:'e12',terrain:'river',power:3,label:'River',gate:false},
      {id:'e13',terrain:'village',power:4,label:'Village',gate:false},
      {id:'e14',terrain:'jungle',power:4,label:'Jungle',gate:false},
      {id:'e15',terrain:'river',power:4,label:'River',gate:false},
      {id:'dorado',terrain:'village',power:0,label:'EL DORADO',gate:true},
    ],
  },
};

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newCard(id) {
  const t = CARD_LIBRARY[id];
  return { ...t };
}

function cardCoinValue(card) {
  if (!card) return 0;
  if (card.symbol === 'coin') return card.power;
  return 0.5;
}

function terrainFor(space) {
  return TERRAIN[space.terrain];
}

function routeForMap(map) {
  const tilePositions = map.tilePositions || [];
  const cells = new Map();
  tilePositions.forEach((center, tileIndex) => {
    for (let q = -3; q <= 3; q++) {
      for (let r = -3; r <= 3; r++) {
        if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 3) {
          const coordinate = { q: center.q + q, r: center.r + r, tileIndex };
          cells.set(`${coordinate.q},${coordinate.r}`, coordinate);
        }
      }
    }
  });
  const finishTileIndex = Number.isInteger(map.finishTileIndex)
    ? map.finishTileIndex
    : tilePositions.length - 1;
  const finishTile = tilePositions[finishTileIndex] || tilePositions[0] || { q: 0, r: 0 };
  for (const rOffset of [-2, -1, 0]) {
    const qOffset = 1 - rOffset;
    const coordinate = {
      q: finishTile.q + qOffset,
      r: finishTile.r + 3 + rOffset,
      tileIndex: tilePositions.length,
      endTile: true,
    };
    cells.set(`${coordinate.q},${coordinate.r}`, coordinate);
  }

  const firstTile = tilePositions[0] || { q: 0, r: 0 };
  const startPosition = map.startPosition || { q: -3, r: 0 };
  const start = { q: firstTile.q + startPosition.q, r: firstTile.r + startPosition.r };
  const goal = { q: finishTile.q + 2, r: finishTile.r + 2 };
  const startKey = `${start.q},${start.r}`;
  const goalKey = `${goal.q},${goal.r}`;
  const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  const previous = new Map([[startKey, null]]);
  const queue = [start];
  for (let head = 0; head < queue.length && !previous.has(goalKey); head++) {
    const current = queue[head];
    for (const [dq, dr] of directions) {
      const next = { q: current.q + dq, r: current.r + dr };
      const key = `${next.q},${next.r}`;
      if (cells.has(key) && !previous.has(key)) {
        previous.set(key, `${current.q},${current.r}`);
        queue.push(next);
      }
    }
  }
  if (!previous.has(goalKey)) throw new Error(`Could not connect the route for ${map.name}.`);

  const coordinates = [];
  for (let key = goalKey; key; key = previous.get(key)) {
    const [q, r] = key.split(',').map(Number);
    coordinates.push({ q, r });
  }
  coordinates.reverse();

  if (coordinates.length < map.spaces.length) {
    throw new Error(`The route for ${map.name} has fewer hexes than route spaces.`);
  }

  const routeSpacesByIndex = new Map();
  map.spaces.forEach((space, routeIndex) => {
    const pathIndex = map.spaces.length <= 1
      ? 0
      : Math.round(routeIndex * (coordinates.length - 1) / (map.spaces.length - 1));
    routeSpacesByIndex.set(pathIndex, space);
  });
  const spaces = coordinates.map((coordinate, pathIndex) => routeSpacesByIndex.get(pathIndex) || ({
    id: `trail-${pathIndex}`,
    terrain: 'jungle',
    power: 1,
    label: 'Jungle',
    gate: false,
  }));

  const routeSpacesByCoordinate = new Map(coordinates.map((coordinate, index) => [
    `${coordinate.q},${coordinate.r}`,
    { ...spaces[index], routeIndex: index },
  ]));
  const boardSpaces = [...cells.values()].map((coordinate) => {
    const key = `${coordinate.q},${coordinate.r}`;
    const routeSpace = routeSpacesByCoordinate.get(key);
    if (routeSpace) return { ...coordinate, ...routeSpace };

    const terrainSeed = Math.abs(
      coordinate.q * 37 + coordinate.r * 19 + coordinate.tileIndex * 13,
    ) % 100;
    const terrain = coordinate.endTile
      ? map.tiles.at(-1)?.toLowerCase() === 'water' ? 'river' : 'jungle'
      : terrainSeed < 61 ? 'jungle'
      : terrainSeed < 76 ? 'river'
        : terrainSeed < 91 ? 'village'
          : terrainSeed < 96 ? 'rubble'
            : terrainSeed < 99 ? 'mountain' : 'camp';
    return {
      ...coordinate,
      id: `off-route-${coordinate.q}-${coordinate.r}`,
      terrain,
      power: terrain === 'mountain' ? 0 : 1,
      label: terrain === 'camp' ? 'Base Camp' : terrain[0].toUpperCase() + terrain.slice(1),
      gate: false,
    };
  });
  const spaceIndexByCoordinate = new Map(boardSpaces.map((space, index) => [
    `${space.q},${space.r}`,
    index,
  ]));
  const routeSpaceIndices = coordinates.map(coordinate =>
    spaceIndexByCoordinate.get(`${coordinate.q},${coordinate.r}`),
  );
  boardSpaces.forEach((space, index) => {
    space.neighbors = directions
      .map(([dq, dr]) => spaceIndexByCoordinate.get(`${space.q + dq},${space.r + dr}`))
      .filter(neighbor => neighbor !== undefined);
  });

  return { coordinates, spaces, boardSpaces, routeSpaceIndices };
}

function symbolChar(sym) {
  return { machete: '🌿', paddle: '🌊', coin: '🪙' }[sym] || '🪄';
}

/* ---------- game engine ---------- */

class Game {
  constructor({ roomId, mode, mapKey, players }) {
    this.roomId = roomId;
    this.mode = mode; // 'ai' | '2p'
    this.mapKey = mapKey;
    const mapRoute = routeForMap(MAPS[mapKey]);
    this.route = mapRoute.spaces;
    this.routeCoordinates = mapRoute.coordinates;
    this.boardSpaces = mapRoute.boardSpaces;
    this.routeSpaceIndices = mapRoute.routeSpaceIndices;
    this.players = players.map((p, i) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isAI: p.isAI,
      pos: this.routeSpaceIndices[0],
      deck: shuffle(STARTING_DECK_IDS.map(id => newCard(id))),
      hand: [],
      discard: [],
      played: [],
      removed: [],
      blockades: 0,
    }));
    this.started = mode !== '2p';
    this.firstPlayerIndex = 0; // placeholder in the lobby; randomised on start for 2-player rooms
    this.currentIndex = 0;
    this.phase = 'movement';
    this.coins = 0;
    this.buyCandidates = []; // hand indices earmarked for purchase
    this.buyUsed = false;
    this.market = [];
    this.reserve = [];
    this.gameOver = false;
    this.finalRound = false;
    this.finishedOrder = [];
    this.freePick = null; // {playerIndex} when Transmitter awaits a pick
    this.pendingRemoval = null;
    this.message = 'Expedition begins.';
    this.lastMovement = null;

    this.initMarket();
    this.players.forEach(p => this.drawCards(p, 4));
  }

  /* ---------- market ---------- */

  initMarket() {
    const uniqueIds = [...new Set(MARKET_DECK_IDS)];
    const initialBoardIds = [
      'scout',
      'jackOfAllTrades',
      'photographer',
      'treasureChest',
      'transmitter',
      'trailblazer',
    ];
    this.market = initialBoardIds.map(id => ({ ...newCard(id), count: 3 }));
    this.reserve = uniqueIds
      .filter(id => !initialBoardIds.includes(id))
      .map(id => ({ ...newCard(id), count: 3 }))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }

  hasEmptyMarketSlot() {
    return this.market.some(slot => !slot);
  }

  availableMarketPiles() {
    const piles = [
      ...this.market.filter(Boolean),
      ...this.reserve.filter(p => p.count > 0),
    ];
    return piles
      .map(p => ({ ...p }))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }

  /* ---------- deck / draw ---------- */

  drawCards(p, n) {
    for (let i = 0; i < n; i++) {
      if (p.deck.length === 0) {
        p.deck = shuffle(p.discard);
        p.discard = [];
      }
      if (p.deck.length === 0) break;
      p.hand.push(p.deck.pop());
    }
  }

  recomputeCoins() {
    const p = this.players[this.currentIndex];
    this.coins = this.buyCandidates.reduce((sum, i) => sum + cardCoinValue(p.hand[i]), 0);
  }

  /* ---------- movement ---------- */

  occupied(pos) {
    return this.players.some(other => other.pos === pos);
  }

  adjacentSpaces(pos) {
    return this.boardSpaces[pos]?.neighbors || [];
  }

  movementPaths(p, card, chosenSymbol = card.symbol) {
    const destinations = new Map();
    const bestRemaining = new Map([[p.pos, card.power]]);
    const queue = [{ pos: p.pos, remaining: card.power, path: [] }];
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head];
      for (const destination of this.adjacentSpaces(current.pos)) {
        const next = this.boardSpaces[destination];
        if (
          this.occupied(destination) ||
          next.terrain === 'mountain' ||
          next.terrain === 'rubble' ||
          next.terrain === 'camp'
        ) continue;

        const cost = next.gate ? 0 : next.power;
        if (current.remaining < cost) continue;
        if (cost > 0 && terrainFor(next).req !== chosenSymbol) continue;

        const path = [...current.path, destination];
        const previousPath = destinations.get(destination);
        if (!previousPath || path.length < previousPath.length) {
          destinations.set(destination, path);
        }
        if (next.gate) continue;

        const remaining = current.remaining - cost;
        if ((bestRemaining.get(destination) ?? -1) >= remaining) continue;
        bestRemaining.set(destination, remaining);
        queue.push({ pos: destination, remaining, path });
      }
    }
    return [...destinations].map(([destination, path]) => ({ destination, path }));
  }

  nativeDestinations(p) {
    return this.adjacentSpaces(p.pos).filter(index =>
      !this.occupied(index) && this.boardSpaces[index].terrain !== 'mountain'
    );
  }

  specialDestinations(p) {
    return this.adjacentSpaces(p.pos).filter(index =>
      !this.occupied(index) &&
      ['rubble', 'camp'].includes(this.boardSpaces[index].terrain) &&
      p.hand.length >= this.boardSpaces[index].power
    );
  }

  nativeDestination(p) {
    const destinations = this.nativeDestinations(p);
    return destinations[0] ?? null;
  }

  distancesToGate() {
    const distances = new Map();
    const queue = [];
    this.boardSpaces.forEach((space, index) => {
      if (space.gate) {
        distances.set(index, 0);
        queue.push(index);
      }
    });
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head];
      for (const neighbor of this.adjacentSpaces(current)) {
        if (
          this.boardSpaces[neighbor].terrain === 'mountain' ||
          distances.has(neighbor)
        ) continue;
        distances.set(neighbor, distances.get(current) + 1);
        queue.push(neighbor);
      }
    }
    return distances;
  }

  movementOptionsFor(p) {
    const options = [];
    p.hand.forEach((card, cardIndex) => {
      if (card.id === 'native') {
        this.nativeDestinations(p).forEach(destination => {
          options.push({
            cardIndex,
            cardName: card.name,
            destination,
            path: [destination],
          });
        });
        return;
      }
      if (card.action) return;

      const symbols = card.symbol === 'wild' ? ['machete', 'paddle', 'coin'] : [card.symbol];
      symbols.forEach(symbol => {
        this.movementPaths(p, card, symbol).forEach(({ destination, path }) => {
          options.push({
            cardIndex,
            cardName: card.name,
            symbol,
            destination,
            path,
          });
        });
      });
    });
    return options;
  }

  playMovementCard(p, cardIndex, chosenSymbol, destination) {
    const card = p.hand[cardIndex];
    if (!card || card.action) return null;
    if (card.symbol === 'wild' && !['machete', 'paddle', 'coin'].includes(chosenSymbol)) return null;
    const movementSymbol = card.symbol === 'wild' ? chosenSymbol : card.symbol;
    const paths = this.movementPaths(p, card, movementSymbol);
    const movement = destination === undefined
      ? paths.sort((a, b) => b.path.length - a.path.length)[0]
      : paths.find(option => option.destination === destination);
    if (!movement) return null;
    const pos = movement.destination;
    const steps = movement.path.length;
    this.lastMovement = {
      playerIndex: this.players.indexOf(p),
      path: movement.path,
    };

    p.hand.splice(cardIndex, 1);
    const space = this.boardSpaces[pos];
    if (card.oneUse) {
      p.removed.push(card);
      this.message = `${card.name} removed from the game after moving ${steps} space(s).`;
    } else {
      p.played.push(card);
      this.message = `Moved ${steps} space(s).`;
    }
    p.pos = pos;
    if (space.gate) this.reachElDorado(p);
    return { pos, steps };
  }

  enterSpecialSpace(playerIndex, cardIndexes, destination) {
    const p = this.players[playerIndex];
    if (playerIndex !== this.currentIndex || this.gameOver || this.freePick !== null || this.pendingRemoval) {
      return { ok: false, error: 'Cannot enter that space now.' };
    }
    if (this.phase !== 'movement') {
      return { ok: false, error: 'Switch to Play & Move phase to move.' };
    }
    if (!Array.isArray(cardIndexes)) return { ok: false, error: 'Select cards to spend.' };
    const targetIndex = destination;
    const target = Number.isInteger(targetIndex) ? this.boardSpaces[targetIndex] : null;
    if (!target || !this.adjacentSpaces(p.pos).includes(targetIndex)) {
      return { ok: false, error: 'That space is not adjacent.' };
    }
    if (!target || !['rubble', 'camp'].includes(target.terrain)) {
      return { ok: false, error: 'The next space does not require cards.' };
    }
    if (this.occupied(targetIndex)) return { ok: false, error: 'That space is occupied.' };
    const needed = target.power;
    const indexes = [...new Set(cardIndexes)];
    if (indexes.length !== cardIndexes.length || indexes.length !== needed || indexes.some(index => !Number.isInteger(index) || index < 0 || index >= p.hand.length)) {
      return { ok: false, error: `Select exactly ${needed} card(s).` };
    }
    const spent = indexes.sort((a, b) => b - a).map(index => p.hand.splice(index, 1)[0]);
    if (target.terrain === 'rubble') p.discard.push(...spent);
    else p.removed.push(...spent);
    p.pos = targetIndex;
    this.lastMovement = { playerIndex, path: [targetIndex] };
    this.message = target.terrain === 'camp'
      ? 'Entered Base Camp — cards spent were removed from the game.'
      : 'Entered Rubble — cards spent were discarded.';
    this.broadcast();
    return { ok: true };
  }

  removeCards(playerIndex, cardIndexes) {
    const pending = this.pendingRemoval;
    const p = this.players[playerIndex];
    if (!pending || pending.playerIndex !== playerIndex || playerIndex !== this.currentIndex) {
      return { ok: false, error: 'There is no card removal pending.' };
    }
    if (!Array.isArray(cardIndexes)) return { ok: false, error: 'Select cards to remove.' };
    const indexes = [...new Set(cardIndexes)];
    if (indexes.length !== cardIndexes.length || indexes.length > pending.max || indexes.some(index => !Number.isInteger(index) || index < 0 || index >= p.hand.length)) {
      return { ok: false, error: `Remove up to ${pending.max} card(s).` };
    }
    indexes.sort((a, b) => b - a).forEach(index => p.removed.push(p.hand.splice(index, 1)[0]));
    this.pendingRemoval = null;
    this.message = indexes.length
      ? `Removed ${indexes.length} card(s) from the game.`
      : 'Kept all remaining cards.';
    this.broadcast();
    return { ok: true };
  }

  /* ---------- actions ---------- */

  playActionCard(p, cardIndex, destination) {
    const card = p.hand[cardIndex];
    if (!card || !card.action) return false;
    p.hand.splice(cardIndex, 1);
    if (card.oneUse) p.removed.push(card);
    else p.played.push(card);

    switch (card.id) {
      case 'scientist':
        this.drawCards(p, 1);
        this.pendingRemoval = { playerIndex: this.currentIndex, max: 1 };
        this.message = `${card.name}: drew 1 card.`;
        break;
      case 'transmitter':
        this.freePick = this.currentIndex;
        this.message = `${card.name}: pick any market card to take for free.`;
        break;
      case 'cartographer':
        this.drawCards(p, 2);
        this.message = `${card.name}: drew 2 cards.`;
        break;
      case 'compass':
        this.drawCards(p, 3);
        this.message = `${card.name}: drew 3 cards.`;
        break;
      case 'travelLog':
        this.drawCards(p, 2);
        this.pendingRemoval = { playerIndex: this.currentIndex, max: 2 };
        this.message = `${card.name}: drew 2 cards.`;
        break;
      case 'native': {
        const p2 = this.players[this.currentIndex];
        const target = destination === undefined ? this.nativeDestination(p2) : destination;
        if (target !== null) {
          p2.pos = target;
          this.lastMovement = { playerIndex: this.currentIndex, path: [target] };
          if (this.boardSpaces[target].gate) this.reachElDorado(p2);
          else this.message = `${card.name}: moved 1 space.`;
        } else {
          this.message = `${card.name}: nowhere to move.`;
        }
        break;
      }
    }
    return true;
  }

  /* ---------- public play entry ---------- */

  playCard(playerIndex, cardIndex, chosenSymbol, destination) {
    const p = this.players[playerIndex];
    if (playerIndex !== this.currentIndex) return { ok: false, error: 'Not your turn.' };
    if (this.gameOver || this.freePick !== null || this.pendingRemoval) return { ok: false, error: 'Cannot play now.' };
    if (this.phase !== 'movement') return { ok: false, error: 'Switch to Play & Move phase to play cards.' };
    const card = p.hand[cardIndex];
    if (!card) return { ok: false, error: 'No card.' };

    let ok = true;
    let error = null;
    if (card.action) {
      if (card.id === 'native' && destination !== undefined && !this.nativeDestinations(p).includes(destination)) {
        ok = false;
        error = 'That destination is not reachable with Native.';
      } else {
        this.playActionCard(p, cardIndex, destination);
      }
    } else {
      const res = this.playMovementCard(p, cardIndex, chosenSymbol, destination);
      if (!res) { ok = false; error = 'Cannot move with that card.'; }
    }
    this.broadcast(); // always sync state so clients stay in lockstep
    return { ok, error };
  }

  setPhase(playerIndex, phase) {
    if (playerIndex !== this.currentIndex) return { ok: false, error: 'Not your turn.' };
    if (this.gameOver || this.freePick !== null || this.pendingRemoval) return { ok: false, error: 'Resolve the current card effect first.' };
    if (phase !== 'movement' && phase !== 'buy') return { ok: false, error: 'Invalid phase.' };
    if (phase === 'movement' && this.buyUsed) return { ok: false, error: 'Already bought a card this turn.' };
    if (phase === 'buy') {
      // Skip the buy phase entirely when it cannot possibly apply: no
      // cards left in hand, or the whole hand is worth less than the
      // cheapest card that can actually be bought right now.
      const p = this.players[this.currentIndex];
      if (p.hand.length === 0) return { ok: false, error: 'No cards left in hand to buy with.' };
      const maxCoins = p.hand.reduce((sum, card) => sum + cardCoinValue(card), 0);
      const buyable = [
        ...this.market.filter(pile => pile && pile.count > 0),
        ...(this.hasEmptyMarketSlot() ? this.reserve.filter(pile => pile.count > 0) : []),
      ];
      if (buyable.length === 0) return { ok: false, error: 'No market cards available to buy.' };
      const cheapest = Math.min(...buyable.map(pile => pile.cost));
      if (maxCoins < cheapest - 1e-9) {
        return { ok: false, error: `Cannot afford any market card (cheapest costs ${cheapest}).` };
      }
    }
    if (this.phase === phase) return { ok: true };

    this.phase = phase;
    if (phase === 'movement') {
      this.buyCandidates = [];
      this.recomputeCoins();
      this.message = 'Play & Move phase: play cards to move or trigger actions.';
    } else {
      this.message = 'Buy phase: select cards for coins, then buy up to 1 market card.';
    }
    this.broadcast();
    return { ok: true };
  }

  toggleBuy(playerIndex, cardIndex) {
    if (playerIndex !== this.currentIndex) return { ok: false, error: 'Not your turn.' };
    const p = this.players[this.currentIndex];
    if (!p || this.gameOver || this.freePick !== null || this.pendingRemoval) return { ok: false, error: 'Cannot choose cards for purchase now.' };
    if (this.phase !== 'buy') return { ok: false, error: 'Switch to Buy phase to select coins.' };
    const card = p.hand[cardIndex];
    if (!card) return { ok: false, error: 'No card.' };
    const i = this.buyCandidates.indexOf(cardIndex);
    if (i >= 0) this.buyCandidates.splice(i, 1);
    else this.buyCandidates.push(cardIndex);
    this.recomputeCoins();
    this.broadcast();
    return { ok: true };
  }

  /* free pick from Transmitter */
  freePickCard(playerIndex, cardId) {
    if (this.freePick !== playerIndex) return { ok: false, error: 'No free pick pending.' };
    if (!CARD_LIBRARY[cardId] || !MARKET_DECK_IDS.includes(cardId)) {
      return { ok: false, error: 'That card is not in the marketplace.' };
    }
    const marketIndex = this.market.findIndex(pile => pile && pile.id === cardId && pile.count > 0);
    let pickedCard;
    if (marketIndex >= 0) {
      const pile = this.market[marketIndex];
      pickedCard = newCard(pile.id);
      pile.count--;
      if (pile.count <= 0) this.market[marketIndex] = null;
    } else {
      const reserveIndex = this.reserve.findIndex(pile => pile.id === cardId && pile.count > 0);
      if (reserveIndex < 0) return { ok: false, error: 'That supply pile is empty.' };
      const pile = this.reserve[reserveIndex];
      pickedCard = newCard(pile.id);
      pile.count--;
      if (pile.count <= 0) this.reserve.splice(reserveIndex, 1);
    }
    const p = this.players[playerIndex];
    p.discard.push(pickedCard);
    this.freePick = null;
    this.message = `Took ${pickedCard.name} for free via Transmitter.`;
    this.broadcast();
    return { ok: true };
  }

  buyCard(playerIndex, { marketIndex, cardId } = {}) {
    const p = this.players[playerIndex];
    if (playerIndex !== this.currentIndex) return { ok: false, error: 'Not your turn.' };
    if (this.gameOver || this.buyUsed || this.freePick !== null || this.pendingRemoval) return { ok: false, error: 'Cannot buy now.' };
    if (this.phase !== 'buy') return { ok: false, error: 'Switch to Buy phase to purchase a card.' };

    let pile = null;
    let fromReserveIndex = -1;
    let emptySlotIndex = -1;

    if (Number.isInteger(marketIndex) && marketIndex >= 0 && marketIndex < this.market.length) {
      pile = this.market[marketIndex];
      if (!pile || pile.count <= 0) return { ok: false, error: 'No card in that market slot.' };
    } else if (cardId) {
      emptySlotIndex = this.market.findIndex(slot => !slot);
      if (emptySlotIndex < 0) return { ok: false, error: 'Reserve cards can only be bought when a market slot is empty.' };
      fromReserveIndex = this.reserve.findIndex(item => item.id === cardId && item.count > 0);
      if (fromReserveIndex < 0) return { ok: false, error: 'That reserve pile is empty.' };
      pile = this.reserve[fromReserveIndex];
    } else {
      return { ok: false, error: 'Invalid market selection.' };
    }

    if (this.coins < pile.cost - 1e-9) return { ok: false, error: 'Not enough coins.' };

    // spend earmarked cards
    [...this.buyCandidates].sort((a, b) => b - a).forEach(i => {
      const spent = p.hand.splice(i, 1)[0];
      p.discard.push(spent);
    });
    this.buyCandidates = [];
    this.coins = 0;
    this.buyUsed = true;

    const boughtCard = newCard(pile.id);
    p.discard.push(boughtCard);
    pile.count--;

    if (fromReserveIndex >= 0) {
      this.reserve.splice(fromReserveIndex, 1);
      if (pile.count > 0) {
        this.market[emptySlotIndex] = pile;
      }
    } else if (pile.count <= 0) {
      this.market[marketIndex] = null;
    }

    this.message = `Bought ${boughtCard.name}.`;
    this.broadcast();
    return { ok: true };
  }

  /* ---------- turn flow ---------- */

  endTurn(playerIndex, discardCardIndexes) {
    if (playerIndex !== this.currentIndex) return { ok: false, error: 'Not your turn.' };
    if (this.gameOver || this.freePick !== null || this.pendingRemoval) return { ok: false, error: 'Resolve the current card effect first.' };
    const p = this.players[this.currentIndex];
    if (
      !Array.isArray(discardCardIndexes) ||
      new Set(discardCardIndexes).size !== discardCardIndexes.length ||
      discardCardIndexes.some(index => !Number.isInteger(index) || index < 0 || index >= p.hand.length)
    ) return { ok: false, error: 'Choose valid cards to discard.' };
    const discardIndexes = new Set(discardCardIndexes);
    const discardedCards = p.hand.filter((_, index) => discardIndexes.has(index));
    p.hand = p.hand.filter((_, index) => !discardIndexes.has(index));
    p.discard.push(...p.played, ...discardedCards);
    p.played = [];
    const keptCount = p.hand.length;
    this.coins = 0;
    this.buyCandidates = [];
    this.buyUsed = false;
    this.freePick = null;

    this.drawCards(p, Math.max(0, 4 - p.hand.length));
    const discardedLabel = `unused card${discardedCards.length === 1 ? '' : 's'}`;
    const endedTurnMessage = `${p.name} kept ${keptCount} and discarded ${discardedCards.length} ${discardedLabel}.`;
    this.currentIndex = (this.currentIndex + 1) % this.players.length;

    if (this.finalRound && this.currentIndex === this.firstPlayerIndex) {
      this.finishGame();
      return { ok: true };
    }

    this.phase = 'movement';
    this.message = `${endedTurnMessage} Player ${this.currentIndex + 1} (${this.players[this.currentIndex].name})'s turn.`;
    this.broadcast();

    if (this.players[this.currentIndex].isAI && !this.gameOver) {
      setTimeout(() => this.aiTurn(), 700);
    }
    return { ok: true };
  }

  reachElDorado(p) {
    this.finishedOrder.push(p.id);
    if (!this.finalRound) {
      this.finalRound = true;
      this.message = `${p.name} reached El Dorado! Final round — others get one more turn.`;
    } else {
      this.message = `${p.name} also reached El Dorado.`;
    }
    this.broadcast();
    if (this.finishedOrder.length === this.players.length) {
      this.finishGame();
    }
  }

  finishGame() {
    this.gameOver = true;
    let winner = null;
    if (this.finishedOrder.length === 1) {
      winner = this.players.find(pl => pl.id === this.finishedOrder[0]);
    } else if (this.finishedOrder.length > 1) {
      const mostBlockades = Math.max(...this.players.map(pl => pl.blockades));
      const tied = this.players
        .filter(pl => pl.blockades === mostBlockades && this.finishedOrder.includes(pl.id))
        .sort((a, b) => this.finishedOrder.indexOf(a.id) - this.finishedOrder.indexOf(b.id));
      winner = tied[0] || this.players[this.finishedOrder[0]];
    }
    this.message = winner ? `${winner.name} found El Dorado first!` : 'Game over.';
    this.broadcast();
  }

  /* ---------- AI ---------- */

  aiTurn() {
    if (this.gameOver) return;
    if (!rooms.get(this.roomId)) return; // room closed while a turn was pending
    const p = this.players[this.currentIndex];
    if (!p.isAI) return;

    let safety = 0;
    while (safety++ < 50) {
      const actionIndex = p.hand.findIndex(card => card.action);
      if (actionIndex >= 0) {
        const actionCard = p.hand[actionIndex];
        const distances = this.distancesToGate();
        const nativeTarget = actionCard.id === 'native'
          ? this.nativeDestinations(p).sort((a, b) =>
            (distances.get(a) ?? Infinity) - (distances.get(b) ?? Infinity)
          )[0]
          : undefined;
        this.playActionCard(p, actionIndex, nativeTarget);
        if (this.pendingRemoval) this.removeCards(this.currentIndex, []);
        if (this.freePick === this.currentIndex) {
          const pick = this.availableMarketPiles()
            .sort((a, b) => b.power - a.power || a.cost - b.cost)[0];
          if (pick) this.freePickCard(this.currentIndex, pick.id);
          else {
            this.freePick = null;
            this.message = 'No marketplace cards remain.';
            this.broadcast();
          }
        } else {
          this.broadcast();
        }
        if (this.gameOver) return;
        continue;
      }

      const distances = this.distancesToGate();
      const currentDistance = distances.get(p.pos) ?? Infinity;
      const movementOptions = this.movementOptionsFor(p)
        .filter(option => p.hand[option.cardIndex]?.id !== 'native')
        .filter(option => (distances.get(option.destination) ?? Infinity) < currentDistance)
        .sort((a, b) =>
          (distances.get(a.destination) ?? Infinity) - (distances.get(b.destination) ?? Infinity) ||
          b.path.length - a.path.length
        );
      if (movementOptions.length > 0) {
        const option = movementOptions[0];
        this.playMovementCard(p, option.cardIndex, option.symbol, option.destination);
        this.broadcast();
        if (this.gameOver) return;
        continue;
      }

      const specialDestination = this.specialDestinations(p)
        .filter(destination => p.hand.length >= this.boardSpaces[destination].power)
        .filter(destination => (distances.get(destination) ?? Infinity) < currentDistance)
        .sort((a, b) => (distances.get(a) ?? Infinity) - (distances.get(b) ?? Infinity))[0];
      if (specialDestination !== undefined) {
        const cost = this.boardSpaces[specialDestination].power;
        this.enterSpecialSpace(
          this.currentIndex,
          Array.from({ length: cost }, (_, index) => index),
          specialDestination,
        );
        continue;
      }
      break;
    }

    // try to buy best affordable card
    const totalCoins = p.hand.reduce((sum, card) => sum + cardCoinValue(card), 0);
    const buyablePool = [
      ...this.market.filter(Boolean).map((c, idx) => ({ card: c, marketIndex: idx })),
      ...(this.hasEmptyMarketSlot() ? this.reserve.filter(c => c.count > 0).map(c => ({ card: c, cardId: c.id })) : []),
    ];
    const affordable = buyablePool.filter(entry => !this.buyUsed && totalCoins >= entry.card.cost - 1e-9);
    if (affordable.length > 0) {
      this.phase = 'buy';
      affordable.sort((a, b) => b.card.power - a.card.power || b.card.cost - a.card.cost);
      const pick = affordable[0];
      // earmark cards greedily to afford it
      const handVals = p.hand.map((c, i) => ({ i, v: cardCoinValue(c) })).sort((a, b) => b.v - a.v);
      let sum = 0;
      for (const h of handVals) {
        if (sum >= pick.card.cost - 1e-9) break;
        this.buyCandidates.push(h.i);
        sum += h.v;
      }
      this.recomputeCoins();
      this.broadcast();
      if (sum >= pick.card.cost - 1e-9) {
        this.buyCard(this.currentIndex, pick.marketIndex !== undefined ? { marketIndex: pick.marketIndex } : { cardId: pick.cardId });
        if (this.gameOver) return;
      }
    }

    this.endTurn(this.currentIndex, p.hand.map((_, index) => index));
  }

  /* ---------- state for client ---------- */

  clientState() {
    const room = rooms.get(this.roomId);
    return {
      roomId: this.roomId,
      mode: this.mode,
      started: this.started,
      firstPlayerIndex: this.started ? this.firstPlayerIndex : null,
      connectedPlayerIds: room ? [...new Set(room.playerByWs.values())].sort((a, b) => a - b) : [],
      connectedPlayers: room ? new Set(room.playerByWs.values()).size : 0,
      mapName: MAPS[this.mapKey].name,
      mapDifficulty: MAPS[this.mapKey].difficulty,
      tileIds: MAPS[this.mapKey].tiles,
      tilePositions: MAPS[this.mapKey].tilePositions,
      finishTileIndex: MAPS[this.mapKey].finishTileIndex,
      startPosition: MAPS[this.mapKey].startPosition,
      routeCoordinates: this.routeCoordinates,
      boardSpaces: this.boardSpaces,
      movementOptions: this.movementOptionsFor(this.players[this.currentIndex]),
      specialDestinations: this.specialDestinations(this.players[this.currentIndex]),
      lastMovement: this.lastMovement && {
        playerIndex: this.lastMovement.playerIndex,
        path: [...this.lastMovement.path],
      },
      players: this.players.map(pl => ({
        id: pl.id, name: pl.name, color: pl.color, isAI: pl.isAI,
        pos: pl.pos, handSize: pl.hand.length, deckSize: pl.deck.length, discardSize: pl.discard.length,
        discards: pl.discard.map(c => ({ id: c.id, name: c.name, symbol: c.symbol, power: c.power, cost: c.cost })),
        removed: pl.removed.map(c => ({ id: c.id, name: c.name, symbol: c.symbol, power: c.power, cost: c.cost })),
        blockades: pl.blockades,
      })),
      currentIndex: this.currentIndex,
      phase: this.phase,
      coins: this.coins,
      buyCandidates: this.buyCandidates,
      buyUsed: this.buyUsed,
      freePick: this.freePick,
      pendingRemoval: this.pendingRemoval,
      market: this.market.map(c => c || null),
      reserve: this.reserve.map(c => ({ ...c })),
      hasEmptyMarketSlot: this.hasEmptyMarketSlot(),
      marketSupply: this.availableMarketPiles(),
      route: this.route,
      gameOver: this.gameOver,
      finalRound: this.finalRound,
      finishedOrder: this.finishedOrder,
      message: this.message,
      // full hand only sent to the owning player (hand is public in this design, so send all)
      hands: this.players.map(pl => pl.hand.map(c => ({
        id: c.id, name: c.name, symbol: c.symbol, power: c.power, cost: c.cost, action: c.action, oneUse: !!c.oneUse,
      }))),
    };
  }

  broadcast() {
    const r = rooms.get(this.roomId);
    if (!r) {
      this.lastMovement = null;
      return;
    }
    const state = this.clientState();
    r.clients.forEach(ws => {
      const me = r.playerByWs.get(ws);
      const personal = { ...state, you: me };
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'state', state: personal }));
    });
    this.lastMovement = null;
  }
}

/* ---------- rooms / connections ---------- */

const rooms = new Map(); // roomId -> { game, clients: Set<ws>, playerByWs: Map<ws, playerIndex> }

function makeRoomId() {
  let roomId;
  do {
    roomId = Math.random().toString(36).slice(2, 6).toUpperCase();
  } while (rooms.has(roomId));
  return roomId;
}

function bothPlayersPresent(room) {
  const occupied = new Set(room.playerByWs.values());
  return occupied.has(0) && occupied.has(1);
}

function createGame({ name, mode, mapKey }) {
  const roomId = makeRoomId();
  const color1 = '#8e44ad';   // purple — distinct from all terrain colors
  const color2 = '#f39c12';   // orange — distinct from all terrain colors
  const players = [
    { id: 0, name, color: color1, isAI: false },
    { id: 1, name: mode === 'ai' ? 'El Dorado AI' : 'Player 2', color: color2, isAI: mode === 'ai' },
  ];
  const game = new Game({ roomId, mode, mapKey, players });
  rooms.set(roomId, { game, clients: new Set(), playerByWs: new Map() });
  return { roomId, game };
}

function getRoom(roomId) {
  return rooms.get(roomId);
}

/* ---------- HTTP + WebSocket ---------- */

function serveStatic(res, file) {
  const filePath = path.join(ROOT, file);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(file);
    const ct = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.md': 'text/markdown', '.png': 'image/png', '.jpg': 'image/jpeg' }[ext] || 'text/plain';
    res.writeHead(200, { 'Content-Type': ct });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const files = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/mastermind/': 'mastermind/index.html',
    '/mastermind/index.html': 'mastermind/index.html',
    '/mastermind/style.css': 'mastermind/style.css',
    '/mastermind/game.js': 'mastermind/game.js',
    '/darkroom/': 'darkroom/index.html',
    '/darkroom/index.html': 'darkroom/index.html',
    '/darkroom/style.css': 'darkroom/style.css',
    '/darkroom/game.js': 'darkroom/game.js',
    '/eldorado/': 'eldorado/index.html',
    '/eldorado/index.html': 'eldorado/index.html',
    '/eldorado/style.css': 'eldorado/style.css',
    '/eldorado/config.js': 'eldorado/config.js',
    '/eldorado/game.js': 'eldorado/game.js',
    '/eldorado/DESIGN.md': 'eldorado/DESIGN.md',
    '/eldorado/artwork/card-back.png': 'eldorado/artwork/card-back.png',
    '/eldorado/artwork/jungle-bg.jpg': 'eldorado/artwork/jungle-bg.jpg',
    '/eldorado/artwork/terrains/coin.png': 'eldorado/artwork/terrains/coin.png',
    '/eldorado/artwork/terrains/machete.png': 'eldorado/artwork/terrains/machete.png',
    '/eldorado/artwork/terrains/paddle.png': 'eldorado/artwork/terrains/paddle.png',
    '/eldorado/artwork/terrains/rubble.png': 'eldorado/artwork/terrains/rubble.png',
    '/eldorado/artwork/terrains/camp.png': 'eldorado/artwork/terrains/camp.png',
    '/eldorado/artwork/terrains/mountain.png': 'eldorado/artwork/terrains/mountain.png',
    '/eldorado/artwork/cards_v1/sailor.png': 'eldorado/artwork/cards_v1/sailor.png',
    '/eldorado/artwork/cards_v1/explorer.png': 'eldorado/artwork/cards_v1/explorer.png',
    '/eldorado/artwork/cards_v1/traveler.png': 'eldorado/artwork/cards_v1/traveler.png',
    '/eldorado/artwork/cards_v1/scout.png': 'eldorado/artwork/cards_v1/scout.png',
    '/eldorado/artwork/cards_v1/trailblazer.png': 'eldorado/artwork/cards_v1/trailblazer.png',
    '/eldorado/artwork/cards_v1/pioneer.png': 'eldorado/artwork/cards_v1/pioneer.png',
    '/eldorado/artwork/cards_v1/giant-machete.png': 'eldorado/artwork/cards_v1/giant-machete.png',
    '/eldorado/artwork/cards_v1/photographer.png': 'eldorado/artwork/cards_v1/photographer.png',
    '/eldorado/artwork/cards_v1/journalist.png': 'eldorado/artwork/cards_v1/journalist.png',
    '/eldorado/artwork/cards_v1/millionaire.png': 'eldorado/artwork/cards_v1/millionaire.png',
    '/eldorado/artwork/cards_v1/treasure-chest.png': 'eldorado/artwork/cards_v1/treasure-chest.png',
    '/eldorado/artwork/cards_v1/captain.png': 'eldorado/artwork/cards_v1/captain.png',
    '/eldorado/artwork/cards_v1/jack-of-all-trades.png': 'eldorado/artwork/cards_v1/jack-of-all-trades.png',
    '/eldorado/artwork/cards_v1/adventurer.png': 'eldorado/artwork/cards_v1/adventurer.png',
    '/eldorado/artwork/cards_v1/prop-plane.png': 'eldorado/artwork/cards_v1/prop-plane.png',
    '/eldorado/artwork/cards_v1/transmitter.png': 'eldorado/artwork/cards_v1/transmitter.png',
    '/eldorado/artwork/cards_v1/cartographer.png': 'eldorado/artwork/cards_v1/cartographer.png',
    '/eldorado/artwork/cards_v1/compass.png': 'eldorado/artwork/cards_v1/compass.png',
    '/eldorado/artwork/cards_v1/travel-log.png': 'eldorado/artwork/cards_v1/travel-log.png',
    '/eldorado/artwork/cards_v1/scientist.png': 'eldorado/artwork/cards_v1/scientist.png',
    '/eldorado/artwork/cards_v1/native.png': 'eldorado/artwork/cards_v1/native.png',
    '/style.css': 'eldorado/style.css',
    '/game.js': 'eldorado/game.js',
    '/DESIGN.md': 'eldorado/DESIGN.md',
  };
  if (files[url.pathname]) return serveStatic(res, files[url.pathname]);
  const cardArtworkPath = url.pathname.match(/^\/eldorado\/artwork\/cards_[a-z0-9-]+\/[a-z0-9-]+\.png$/);
  if (cardArtworkPath) return serveStatic(res, path.join('eldorado', cardArtworkPath[0].slice('/eldorado/'.length)));
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let currentRoom = null;
  let currentPlayerIndex = null;

  ws.send(JSON.stringify({ type: 'hello', maps: Object.keys(MAPS) }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) {
      ws.send(JSON.stringify({ type: 'error', error: 'Bad JSON' }));
      return;
    }

    const { type } = msg;

    if (type === 'join') {
      const { name, mode, mapKey, room } = msg;
      if (!mode || !mapKey) {
        ws.send(JSON.stringify({ type: 'error', error: 'Missing join fields' }));
        return;
      }
      // A blank name is fine: the player is named after their slot below.
      const providedName = typeof name === 'string' ? name.trim().slice(0, 16) : '';

      if (!MAPS[mapKey]) {
        ws.send(JSON.stringify({ type: 'error', error: 'Unknown map.' }));
        return;
      }

      let roomId;
      let game;
      // A join request carries a `room` field (even when empty); a create request does not.
      // Joining a code that does not exist must fail loudly instead of silently
      // creating a different room where the guest would wait alone forever.
      const joinRequested = Object.prototype.hasOwnProperty.call(msg, 'room');
      const requestedRoomId = typeof room === 'string' ? room.trim().toUpperCase() : '';
      if (joinRequested || requestedRoomId) {
        if (!requestedRoomId) {
          ws.send(JSON.stringify({ type: 'error', error: 'Enter a room code to join.' }));
          return;
        }
        if (!rooms.has(requestedRoomId)) {
          ws.send(JSON.stringify({ type: 'error', error: `Room ${requestedRoomId} not found. Check the code and try again.` }));
          return;
        }
        const existing = rooms.get(requestedRoomId);
        game = existing.game;
        roomId = game.roomId;
        const occupiedSlots = new Set(existing.playerByWs.values());
        if (game.mode === 'ai' && occupiedSlots.size >= 1) {
          ws.send(JSON.stringify({ type: 'error', error: 'That room is a solo game against the AI.' }));
          return;
        }
        if (occupiedSlots.size >= 2) {
          ws.send(JSON.stringify({ type: 'error', error: 'Room full' }));
          return;
        }
      } else {
        const created = createGame({ name: providedName || 'Player 1', mode, mapKey });
        roomId = created.roomId;
        game = created.game;
      }

      // Assign the first free player slot (0 = host, 1 = guest). Using the
      // connection count here would duplicate a slot after a disconnect.
      const r = rooms.get(roomId);
      const occupied = new Set(r.playerByWs.values());
      const playerIndex = [0, 1].find(index => !occupied.has(index));
      if (playerIndex === undefined) {
        ws.send(JSON.stringify({ type: 'error', error: 'Room full' }));
        return;
      }

      currentRoom = roomId;
      currentPlayerIndex = playerIndex;
      // Store the joining player's name; with no name provided, fall back to
      // the slot number so the room creator is "Player 1" and the guest is
      // "Player 2" (slot 0 is always the creator).
      game.players[playerIndex].name = providedName || (playerIndex === 0 ? 'Player 1' : 'Player 2');
      r.clients.add(ws);
      r.playerByWs.set(ws, playerIndex);

      // Keep 2-player rooms in the lobby until the host starts the game.
      if (game.mode === '2p' && !game.started && bothPlayersPresent(r)) {
        game.message = 'Both players joined. Waiting for the host to start.';
      }

      ws.send(JSON.stringify({
        type: 'joined',
        playerId: playerIndex,
        color: game.players[playerIndex].color,
        roomId,
        state: game.clientState(),
      }));
      game.broadcast();

      if (game.mode === 'ai' && playerIndex === 0 && !game.gameOver) {
        setTimeout(() => game.aiTurn(), 500);
      }
      return;
    }

    // from here on, require a joined room
    if (!currentRoom) {
      ws.send(JSON.stringify({ type: 'error', error: 'Join a room first' }));
      return;
    }

    const r = rooms.get(currentRoom);
    if (!r) return;
    const game = r.game;
    const pi = currentPlayerIndex;

    if (!game.started && type !== 'start') {
      ws.send(JSON.stringify({ type: 'error', error: 'Waiting for the host to start the expedition.' }));
      return;
    }

    if (type === 'play_card') {
      const res = game.playCard(pi, msg.cardIndex, msg.chosenSymbol, msg.destination);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'set_phase') {
      const res = game.setPhase(pi, msg.phase);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'toggle_buy') {
      const res = game.toggleBuy(pi, msg.cardIndex);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'buy_card') {
      const res = game.buyCard(pi, { marketIndex: msg.marketIndex, cardId: msg.cardId });
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'free_pick') {
      const res = game.freePickCard(pi, msg.cardId);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'enter_special') {
      const res = game.enterSpecialSpace(pi, msg.cardIndexes, msg.destination);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'remove_cards') {
      const res = game.removeCards(pi, msg.cardIndexes);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    } else if (type === 'start') {
      if (game.mode !== '2p' || game.started) return;
      if (pi !== 0) {
        ws.send(JSON.stringify({ type: 'error', error: 'Only the host can start the expedition.' }));
        return;
      }
      if (!bothPlayersPresent(r)) {
        ws.send(JSON.stringify({ type: 'error', error: 'Waiting for the second player to join.' }));
        return;
      }
      // Choose the starting player at random exactly once, when the host
      // starts a full lobby. firstPlayerIndex also anchors the final round.
      game.firstPlayerIndex = Math.floor(Math.random() * game.players.length);
      game.currentIndex = game.firstPlayerIndex;
      game.started = true;
      game.message = `${game.players[game.currentIndex].name} was randomly chosen to go first.`;
      game.broadcast();
    } else if (type === 'end_turn') {
      const res = game.endTurn(pi, msg.discardCardIndexes);
      if (!res.ok) ws.send(JSON.stringify({ type: 'error', error: res.error }));
    }
  });

  ws.on('close', () => {
    if (currentRoom) {
      const r = rooms.get(currentRoom);
      if (r) {
        r.clients.delete(ws);
        r.playerByWs.delete(ws);
        if (r.clients.size === 0) rooms.delete(currentRoom);
        else {
          const game = r.game;
          const pi = currentPlayerIndex;
          if (pi !== null && pi !== undefined) {
            game.message = `Player ${pi + 1} disconnected.`;
            game.broadcast();
          }
        }
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`El Dorado server listening on http://localhost:${PORT}`);
});
