/* El Dorado — client (thin WebSocket renderer)
 * Connects to the server-authoritative game server. Renders state received
 * from the server; user clicks are sent as intent messages.
 */

const MAPS = {
  homeStretch: { name: 'Home Stretch', desc: 'Inspired by the 1-star setup' },
  windingPaths: { name: 'Winding Paths', desc: 'Inspired by the 2-star setup' },
  classic: { name: 'Over the River and Through the Woods', desc: 'Beginner — a winding starter inspired by the finalized layouts' },
  jungle:  { name: 'Short and Sweet', desc: 'Standard — a tight turn inspired by the finalized layouts' },
  river:   { name: 'Take Out the Trash', desc: 'Advanced — a longer bend inspired by the finalized layouts' },
  isthmus: { name: 'The Isthmus',       desc: 'Expert — narrow jungle neck with river detour' },
  delta:   { name: 'The River Delta',   desc: 'Expert — many villages, rubble, and base camps' },
};

const TERRAIN_INFO = {
  jungle:   { name: 'Jungle',   detail: 'Dense jungle foliage. Requires a machete card to enter.', symbol: '🌿' },
  river:    { name: 'River',    detail: 'Rushing water. Requires a paddle card to enter.', symbol: '🌊' },
  village:  { name: 'Village',  detail: 'Trading post. Requires a coin card to enter.', symbol: '🪙' },
  rubble:   { name: 'Rubble',   detail: 'Discard one card per power to enter; each card counts as one.', symbol: '⛰️' },
  camp:     { name: 'Base Camp',detail: 'Spend one card per power to enter; those cards are removed from play.', symbol: '⛺' },
  mountain: { name: 'Mountain', detail: 'Impassable barrier. Cannot be entered.', symbol: '⬛' },
};

const SYMBOL_CHAR = { machete: '🌿', paddle: '🌊', coin: '🪙', wild: '⚪' };
const CONFIG_STORAGE_KEY = 'eldorado.display-settings.v1';
const CONFIG_RANGES = Object.freeze({
  movementStepDurationMs: { min: 0, max: 5000 },
  movementHopLiftPercent: { min: 0, max: 80 },
  desktopHexWidth: { min: 48, max: 140 },
});
const configDefaults = window.ELDORADO_CONFIG;
const configWarnings = [];
if (!configDefaults || typeof configDefaults !== 'object') {
  throw new Error('Missing ELDORADO_CONFIG. Load config.js before game.js.');
}

function validateConfigNumber(name, value) {
  const range = CONFIG_RANGES[name];
  if (!range || !Number.isInteger(value) || value < range.min || value > range.max) {
    throw new RangeError(`Display option ${name} must be a number from ${range?.min} to ${range?.max}.`);
  }
  return value;
}

function loadDisplayConfig() {
  const loaded = {};
  Object.keys(CONFIG_RANGES).forEach((name) => {
    loaded[name] = validateConfigNumber(name, configDefaults[name]);
  });

  let serialized;
  try {
    serialized = window.localStorage.getItem(CONFIG_STORAGE_KEY);
  } catch (error) {
    console.error('Could not read saved display options; config.js defaults are active.', error);
    configWarnings.push('Saved display options could not be read; defaults are active.');
    return loaded;
  }
  if (!serialized) return loaded;

  let saved;
  try {
    saved = JSON.parse(serialized);
  } catch (error) {
    console.error('Saved display options are not valid JSON; config.js defaults are active.', error);
    configWarnings.push('Saved display options were invalid; defaults are active.');
    return loaded;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    const error = new TypeError('Expected saved display options to be an object.');
    console.error('Saved display options are invalid; config.js defaults are active.', error);
    configWarnings.push('Saved display options were invalid; defaults are active.');
    return loaded;
  }

  Object.keys(CONFIG_RANGES).forEach((name) => {
    if (!Object.prototype.hasOwnProperty.call(saved, name)) return;
    try {
      loaded[name] = validateConfigNumber(name, saved[name]);
    } catch (error) {
      console.error(`Ignoring invalid saved display option: ${name}.`, error);
      configWarnings.push(`Invalid saved ${name}; using its default.`);
    }
  });
  return loaded;
}

const config = loadDisplayConfig();

function applyDisplayConfig() {
  document.documentElement.style.setProperty('--movement-step-duration', `${config.movementStepDurationMs}ms`);
  document.documentElement.style.setProperty('--movement-hop-lift', `-${config.movementHopLiftPercent}%`);
  document.documentElement.style.setProperty('--desktop-map-hex-width', `${config.desktopHexWidth}px`);
  document.documentElement.style.setProperty('--desktop-map-hex-height', `${Math.round(config.desktopHexWidth * 1.15)}px`);
}

applyDisplayConfig();

const CARD_ARTWORK = {
  sailor: 'sailor',
  explorer: 'explorer',
  traveler: 'traveler',
  scout: 'scout',
  trailblazer: 'trailblazer',
  pioneer: 'pioneer',
  giantMachete: 'giant-machete',
  captain: 'captain',
  photographer: 'photographer',
  journalist: 'journalist',
  treasureChest: 'treasure-chest',
  millionaire: 'millionaire',
  jackOfAllTrades: 'jack-of-all-trades',
  adventurer: 'adventurer',
  propPlane: 'prop-plane',
  scientist: 'scientist',
  transmitter: 'transmitter',
  cartographer: 'cartographer',
  compass: 'compass',
  travelLog: 'travel-log',
  native: 'native',
};

const CARD_ART_SETS = [
  { id: 'v1', label: 'v1' },
  { id: 'v2', label: 'v2' },
  { id: 'v3', label: 'v3' },
];
let selectedCardArtSet = 'v1';

const CARD_RULES = {
  giantMachete: 'Move through jungle with strength 6. Remove this card from the game after using it.',
  propPlane: 'Choose jungle, river, or village and move with strength 4. Remove this card from the game after using it.',
  transmitter: 'Take any available marketplace card for free and put it in your discard pile. Remove this card from the game after use.',
  cartographer: 'Draw 2 cards. You may play the drawn cards this turn.',
  compass: 'Draw 3 cards, then remove this card from the game.',
  travelLog: 'Draw 2 cards, then you may remove up to 2 cards from your hand. Remove this card from the game after use.',
  scientist: 'Draw 1 card, then you may remove 1 card from your hand. Remove this card from the game after use.',
  native: 'Move to an adjacent non-mountain, unoccupied space without meeting its terrain requirement.',
};

let ws;
const pendingMessages = [];
let myId = null;
let myColor = null;
let state = null;
let mapCenters = null;
let selectedCardIndexes = new Set();
let endTurnDiscardIndexes = new Set();
let endTurnSelectionActive = false;
let endTurnSubmissionPending = false;
let selectedWildCardIndex = null;
let selectedMovementCardIndex = null;
let selectedMovementSymbol = null;
let pendingMovementDestination = null;
let pendingSpecialDestination = null;
let paymentMode = false;
let marketDrawerOpen = false;
let removalContext = '';
let paymentContext = '';
let cardPreviewAction = null;
let hoverZoomTimer = null;
let hoverZoomActive = false;
let terrainTooltipTimer = null;
let prevHandCount = 0;
let prevTurnIndex = null;
let pendingPlayedCard = null;
let visualPlayerPositions = null;
const movementAnimationQueue = [];
let movementAnimationRunning = false;
let movementStepTimer = null;

function movementStepDuration() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 0
    : config.movementStepDurationMs;
}

/* ---------- elements ---------- */

const el = {
  screenConnect: document.getElementById('screen-connect'),
  screenWaiting: document.getElementById('screen-waiting'),
  screenGame: document.getElementById('screen-game'),
  overlayGameOver: document.getElementById('overlay-gameover'),
  overlayCardPreview: document.getElementById('overlay-card-preview'),
  cardPreviewCard: document.getElementById('card-preview-card'),
  cardPreviewRule: document.getElementById('card-preview-rule'),
  btnCloseCardPreview: document.getElementById('btn-close-card-preview'),
  btnCardPreviewAction: document.getElementById('btn-card-preview-action'),
  terrainTooltip: document.getElementById('terrain-tooltip'),
  tooltipName: document.getElementById('tooltip-name'),
  tooltipDetail: document.getElementById('tooltip-detail'),
  tooltipCost: document.getElementById('tooltip-cost'),
  msgConnect: document.getElementById('msg-connect'),
  inputName: document.getElementById('input-name'),
  inputMap: document.getElementById('input-map'),
  inputCardSet: document.getElementById('input-card-set'),
  inputRoom: document.getElementById('input-room'),
  btnCreate: document.getElementById('btn-create'),
  btnJoin: document.getElementById('btn-join'),
  displaySettingsStatus: document.getElementById('display-settings-status'),
  movementDurationInput: document.getElementById('setting-movement-duration'),
  movementDurationValue: document.getElementById('setting-movement-duration-value'),
  hopLiftInput: document.getElementById('setting-hop-lift'),
  hopLiftValue: document.getElementById('setting-hop-lift-value'),
  desktopHexWidthInput: document.getElementById('setting-desktop-hex-width'),
  desktopHexWidthValue: document.getElementById('setting-desktop-hex-width-value'),
  modeBtns: document.querySelectorAll('.mode-btn'),
  waitRoom: document.getElementById('wait-room'),
  waitPlayers: document.getElementById('wait-players'),
  waitHint: document.getElementById('wait-hint'),
  btnStart: document.getElementById('btn-start'),
  btnLeaveWait: document.getElementById('btn-leave-wait'),
  turnLabel: document.getElementById('turn-label'),
  phaseLabel: document.getElementById('phase-label'),
  coins: document.getElementById('coins'),
  phaseBar: document.getElementById('phase-bar'),
  turnControls: document.getElementById('turn-controls'),
  phaseStepMove: document.getElementById('phase-step-move'),
  phaseStepBuy: document.getElementById('phase-step-buy'),
  phaseHint: document.getElementById('phase-hint'),
  btnPhaseNext: document.getElementById('btn-phase-next'),
  btnMarketToggle: document.getElementById('btn-market-toggle'),
  btnMarketClose: document.getElementById('btn-market-close'),
  marketBackdrop: document.getElementById('market-backdrop'),
  marketDrawer: document.getElementById('market-drawer'),
  map: document.getElementById('map'),
  hand: document.getElementById('hand'),
  cardControls: document.getElementById('card-controls'),
  marketRow: document.getElementById('market-row'),
  reserveSection: document.getElementById('reserve-section'),
  reserveHeader: document.getElementById('reserve-header'),
  reserveRow: document.getElementById('reserve-row'),
  message: document.getElementById('message'),
  btnEndTurn: document.getElementById('btn-end-turn'),
  goTitle: document.getElementById('go-title'),
  goDetail: document.getElementById('go-detail'),
};

/* ---------- connection ---------- */

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);

  ws.onopen = () => {
    while (pendingMessages.length > 0) {
      ws.send(JSON.stringify(pendingMessages.shift()));
    }
    setConnectMessage('');
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      switch (msg.type) {
        case 'hello':
          populateMaps(msg.maps || Object.keys(MAPS));
          break;
        case 'joined':
          myId = msg.playerId;
          myColor = msg.color;
          state = msg.state;
          marketDrawerOpen = false;
          endTurnDiscardIndexes.clear();
          endTurnSelectionActive = false;
          endTurnSubmissionPending = false;
          clearMovementSelection();
          resetVisualPositions(state);
          showScreen('waiting');
          renderWaiting();
          break;
        case 'state':
          const previousState = state;
          state = msg.state;
          myId = msg.you !== undefined ? msg.you : myId;
          if (!state.started) {
            showScreen('waiting');
            renderWaiting();
            break;
          }
          if (!previousState || previousState.roomId !== state.roomId) {
            marketDrawerOpen = false;
            endTurnDiscardIndexes.clear();
            endTurnSelectionActive = false;
            endTurnSubmissionPending = false;
            clearMovementSelection();
            resetVisualPositions(state);
          } else {
            const turnChanged = previousState.currentIndex !== state.currentIndex;
            const phaseChanged = previousState.phase !== state.phase;
            const enteredBuyPhase = state.currentIndex === myId && state.phase === 'buy' &&
              (turnChanged || phaseChanged);
            const enteredFreePick = state.freePick === myId && previousState.freePick !== myId;
            const leftBuyPhase = previousState.currentIndex === myId && previousState.phase === 'buy' &&
              (turnChanged || phaseChanged);
            const leftFreePick = previousState.freePick === myId && state.freePick !== myId;
            if (turnChanged || phaseChanged) {
              endTurnDiscardIndexes.clear();
              endTurnSelectionActive = false;
              endTurnSubmissionPending = false;
              clearMovementSelection();
              paymentMode = false;
              selectedCardIndexes.clear();
            }
            if (enteredBuyPhase || enteredFreePick) marketDrawerOpen = true;
            else if (leftBuyPhase || leftFreePick || state.gameOver) marketDrawerOpen = false;
            queuePlayerMovement(previousState, state);
          }
          if (pendingPlayedCard) {
            const played = pendingPlayedCard;
            pendingPlayedCard = null;
            animatePlayedCardSnapshot(played);
          }
          showScreen('game');
          render();
          startMovementAnimation();
          if (state.gameOver) {
            showGameOver();
          }
          break;
        case 'error':
          pendingPlayedCard = null;
          endTurnSubmissionPending = false;
          if (state) {
            renderCardControls();
            renderEndTurn();
            el.message.textContent = msg.error;
          } else {
            setConnectMessage(msg.error);
          }
          break;
      }
    } catch (e) {
      console.error('WS message error:', e);
    }
  };

  ws.onclose = () => {
    if (state && !state.gameOver) setConnectMessage('Disconnected from server.');
    ws = null;
  };

  ws.onerror = () => {
    setConnectMessage('Unable to connect to the game server.');
  };
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  } else if (ws && ws.readyState === WebSocket.CONNECTING) {
    pendingMessages.push(obj);
  } else {
    setConnectMessage('Not connected to the game server. Please reload and try again.');
  }
}

function populateMaps(mapKeys) {
  if (!el.inputMap) return;
  const selectedMap = el.inputMap.value;
  el.inputMap.innerHTML = '';
  mapKeys.forEach((k) => {
    const o = document.createElement('option');
    o.value = k;
    o.textContent = MAPS[k] ? MAPS[k].name : k;
    if (MAPS[k]) o.title = MAPS[k].desc;
    el.inputMap.appendChild(o);
  });
  if (mapKeys.includes(selectedMap)) el.inputMap.value = selectedMap;
}

function populateCardArtSets() {
  el.inputCardSet.innerHTML = '';
  CARD_ART_SETS.forEach(({ id, label }) => {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    el.inputCardSet.appendChild(option);
  });
  el.inputCardSet.value = selectedCardArtSet;
}

/* ---------- screens ---------- */

function showScreen(name) {
  document.body.classList.toggle('game-session-active', name === 'game');
  if (name !== 'game') marketDrawerOpen = false;
  ['connect', 'waiting', 'game'].forEach((n) => {
    const screen = document.getElementById(`screen-${n}`);
    screen.classList.toggle('active', n === name);
    screen.classList.toggle('hidden', n !== name);
  });
  el.overlayGameOver.classList.add('hidden');
}

function setConnectMessage(t) { el.msgConnect.textContent = t; }

/* ---------- waiting lobby ---------- */

function renderWaiting() {
  if (!state) return;
  el.waitRoom.textContent = state.roomId;
  el.waitPlayers.innerHTML = '';
  const connectedIds = state.connectedPlayerIds
    || state.players.slice(0, state.connectedPlayers).map(p => p.id);
  state.players.filter(p => connectedIds.includes(p.id)).forEach((p) => {
    const chip = document.createElement('div');
    chip.className = `player-chip${p.id === myId ? ' me' : ''}`;
    chip.textContent = `${p.isAI ? '🤖 ' : ''}${p.name}`;
    el.waitPlayers.appendChild(chip);
  });
  const bothJoined = connectedIds.includes(0) && connectedIds.includes(1);
  const showStart = state.mode === '2p' && myId === 0 && bothJoined && !state.started;
  el.btnStart.classList.toggle('hidden', !showStart);
  el.btnStart.hidden = !showStart;
  el.waitHint.textContent =
    state.mode === 'ai'
      ? 'Starting solo expedition vs AI…'
      : state.players.length >= 2
        ? bothJoined ? 'Both players joined — waiting for the host to start.' : 'Waiting for opponent…'
        : 'Waiting for opponent…';
}

/* ---------- game render ---------- */

function render() {
  if (!state) return;
  hideHoverZoom();
  renderHud();
  renderPhaseBar();
  renderMap();
  renderHand();
  renderDiscardPile();
  renderRemovedPile();
  renderMarket();
  renderMarketDrawer();
  renderCardControls();
  renderMessage();
  renderEndTurn();
  scrollToPlayer();
}

function resetVisualPositions(nextState) {
  clearTimeout(movementStepTimer);
  movementStepTimer = null;
  movementAnimationQueue.length = 0;
  movementAnimationRunning = false;
  visualPlayerPositions = nextState.players.map(player => player.pos);
}

function queuePlayerMovement(previousState, nextState) {
  if (!visualPlayerPositions) {
    visualPlayerPositions = previousState.players.map(player => player.pos);
  }
  nextState.players.forEach((player, playerIndex) => {
    const previous = previousState.players[playerIndex];
    if (!previous) {
      visualPlayerPositions[playerIndex] = player.pos;
      return;
    }
    if (player.pos === previous.pos) return;

    const recordedMovement = nextState.lastMovement;
    const path = recordedMovement?.playerIndex === playerIndex
      ? [...recordedMovement.path]
      : [player.pos];
    let fromIndex = previous.pos;
    for (const spaceIndex of path) {
      const from = nextState.boardSpaces[fromIndex];
      const to = nextState.boardSpaces[spaceIndex];
      if (!from || !to || Math.max(
        Math.abs(from.q - to.q),
        Math.abs(from.r - to.r),
        Math.abs(from.q + from.r - to.q - to.r),
      ) !== 1) {
        console.error(`Refusing to animate a non-adjacent move for player ${playerIndex}.`);
        path.length = 0;
        break;
      }
      fromIndex = spaceIndex;
    }
    if (path.length > 0 && fromIndex !== player.pos) {
      console.error(`Movement path for player ${playerIndex} does not match the new position.`);
      path.length = 0;
    }
    if (path.length === 0) {
      visualPlayerPositions[playerIndex] = player.pos;
      return;
    }
    movementAnimationQueue.push({ playerIndex, path });
  });
}

function startMovementAnimation() {
  if (movementAnimationRunning || movementAnimationQueue.length === 0) return;
  movementAnimationRunning = true;
  animateNextMovementStep();
}

function animateNextMovementStep() {
  const movement = movementAnimationQueue[0];
  if (!movement) {
    movementAnimationRunning = false;
    movementStepTimer = null;
    renderMap();
    renderPhaseBar();
    scrollToPlayer();
    return;
  }
  if (movement.path.length === 0) {
    movementAnimationQueue.shift();
    animateNextMovementStep();
    return;
  }

  const nextPosition = movement.path.shift();
  const piece = el.map.querySelector(`.piece[data-player-index="${movement.playerIndex}"]`);
  const destination = el.map.querySelector(`.hex[data-space-index="${nextPosition}"] .pieces`);
  if (!piece || !destination) {
    console.error(`Could not animate player ${movement.playerIndex} to board position ${nextPosition}.`);
    visualPlayerPositions[movement.playerIndex] = nextPosition;
    renderMap();
    scrollToPlayer();
    movementStepTimer = setTimeout(animateNextMovementStep, movementStepDuration());
    return;
  }

  destination.appendChild(piece);
  piece.classList.add('piece-hop');
  visualPlayerPositions[movement.playerIndex] = nextPosition;
  scrollToPlayer();
  movementStepTimer = setTimeout(() => {
    piece.classList.remove('piece-hop');
    animateNextMovementStep();
  }, movementStepDuration());
}

function scrollToPlayer(playerIndex = movementAnimationQueue[0]?.playerIndex ?? state.currentIndex) {
  if (!mapCenters || !el.map) return;
  const pi = playerIndex;
  if (pi === undefined || pi >= mapCenters.length) return;
  const position = visualPlayerPositions?.[pi] ?? state.players[pi].pos;
  const center = mapCenters[position];
  if (!center) return;
  const mapEl = el.map;
  const hWidth = mapEl.clientWidth / 2;
  const hHeight = mapEl.clientHeight / 2;
  mapEl.scrollLeft = center.x - hWidth;
  mapEl.scrollTop = center.y - hHeight;
}

function renderHud() {
  const p = state.players[state.currentIndex];
  const turnText = p.isAI
    ? `${p.name} (AI)'s turn`
    : state.currentIndex === myId
      ? `Your turn (${p.name})`
      : `Opponent's turn (${p.name})`;
  el.turnLabel.textContent = state.finalRound ? `FINAL ROUND — ${turnText}` : turnText;
  const phaseTitle = state.phase === 'buy' ? 'Phase 2: Buy Card' : 'Phase 1: Play & Move';
  el.phaseLabel.textContent = phaseTitle;
  el.coins.textContent = `Coins: ${state.coins}`;
}

function handCoinValue(card) {
  return card.symbol === 'coin' ? card.power : 0.5;
}

function maxCoinsFromHand(hand) {
  return (hand || []).reduce((sum, card) => sum + handCoinValue(card), 0);
}

function cheapestBuyableCost() {
  const piles = [...(state.market || [])];
  // Reserve piles only become purchasable once a market slot is empty.
  if (state.hasEmptyMarketSlot) piles.push(...(state.reserve || []));
  const costs = piles
    .filter(pile => pile && pile.count > 0 && Number.isFinite(pile.cost))
    .map(pile => pile.cost);
  return costs.length ? Math.min(...costs) : Infinity;
}

/* Buying is only a real step when the player still holds cards worth at
   least the cheapest available market card. Otherwise the buy phase is
   skipped entirely: no "Go to Buy" affordance, step shown as skipped. */
function canStillBuy() {
  if (!state || state.buyUsed) return false;
  const hand = state.hands?.[myId] || [];
  if (hand.length === 0) return false;
  return maxCoinsFromHand(hand) >= cheapestBuyableCost() - 1e-9;
}

function buySkipReason() {
  const hand = state.hands?.[myId] || [];
  if (hand.length === 0) return 'no cards left in hand';
  const cheapest = cheapestBuyableCost();
  return Number.isFinite(cheapest)
    ? `can't afford the cheapest card (${cheapest} coins)`
    : 'market is empty';
}

function hasPlayableActionCard(hand) {
  // Native already appears in movementOptions; other actions can be played
  // from hand even when no hex is reachable (e.g. Scientist draws cards).
  return (hand || []).some(card => card.action && card.id !== 'native');
}

function renderPhaseBar() {
  const me = state.players[myId];
  const unresolvedEffect = state.pendingRemoval || state.freePick !== null;
  const myTurn = state.currentIndex === myId && !state.gameOver && !me?.isAI;
  const isBuy = state.phase === 'buy';
  const legalDestinations = new Set();
  if (paymentMode && pendingSpecialDestination !== null) {
    legalDestinations.add(pendingSpecialDestination);
  } else {
    (state.movementOptions || []).forEach((option) => {
      if (selectedMovementCardIndex !== null && option.cardIndex !== selectedMovementCardIndex) return;
      if (selectedMovementSymbol !== null && option.symbol !== selectedMovementSymbol) return;
      legalDestinations.add(option.destination);
    });
    (state.specialDestinations || []).forEach(destination => legalDestinations.add(destination));
  }
  const legalDestinationCount = legalDestinations.size;
  const legalDestinationText = `${legalDestinationCount} legal hex${legalDestinationCount === 1 ? '' : 'es'} highlighted`;

  el.phaseBar.classList.toggle('not-my-turn', !myTurn);
  el.turnControls.classList.toggle('not-my-turn', !myTurn);
  el.phaseStepMove.classList.toggle('active', !isBuy);
  el.phaseStepBuy.classList.toggle('active', isBuy);

  // The stepper is a read-only progress indicator now; the single
  // primary button in .phase-actions drives phase changes.
  const buyAvailable = canStillBuy();
  const buySkipped = !state.buyUsed && !buyAvailable && state.phase === 'movement';
  el.phaseStepBuy.classList.toggle('skipped', buySkipped);
  el.phaseStepBuy.textContent = buySkipped ? '2 · Buy — skipped' : '2 · Buy';

  if (!myTurn) {
    const activePlayer = state.players[state.currentIndex];
    el.phaseHint.textContent = `Waiting for ${activePlayer?.name || 'opponent'} (${isBuy ? 'Buy phase' : 'Play & Move'})…`;
    el.btnPhaseNext.classList.add('hidden');
  } else if (state.freePick === myId) {
    el.phaseHint.textContent = 'Transmitter active: pick any card from Market or Reserve for free!';
    el.btnPhaseNext.classList.add('hidden');
  } else if (state.pendingRemoval?.playerIndex === myId) {
    el.phaseHint.textContent = `Select up to ${state.pendingRemoval.max} card(s) to remove from your hand.`;
    el.btnPhaseNext.classList.add('hidden');
  } else if (movementAnimationRunning || movementAnimationQueue.length > 0) {
    el.phaseHint.textContent = 'Moving to your destination…';
    el.btnPhaseNext.classList.add('hidden');
  } else if (!isBuy) {
    const selectedCard = state.hands?.[myId]?.[selectedMovementCardIndex];
    const wildCard = state.hands?.[myId]?.[selectedWildCardIndex];
    const hand = state.hands?.[myId] || [];
    const noMovesOrActions = legalDestinationCount === 0 && !hasPlayableActionCard(hand);
    if (wildCard) {
      el.phaseHint.textContent = `Choose a terrain for ${wildCard.name}, then click a glowing hex.`;
    } else if (paymentMode) {
      el.phaseHint.textContent = 'Select cards to pay for the highlighted space.';
    } else if (noMovesOrActions) {
      el.phaseHint.textContent = buyAvailable
        ? 'No moves or actions available — go to the Buy phase, or end your turn.'
        : `No moves or actions available, and buying is skipped (${buySkipReason()}) — end your turn.`;
    } else if (selectedCard) {
      el.phaseHint.textContent = `${selectedCard.name} selected. ${legalDestinationText}. Click a destination.`;
    } else if (!buyAvailable) {
      el.phaseHint.textContent = `${legalDestinationText}. Click one to move, or select a card first. (Buy skipped: ${buySkipReason()}.)`;
    } else {
      el.phaseHint.textContent = `${legalDestinationText}. Click one to move, or select a card first.`;
    }
    if (buyAvailable) {
      el.btnPhaseNext.textContent = 'Go to Buy Phase →';
      el.btnPhaseNext.className = 'btn-primary btn-sm';
      el.btnPhaseNext.disabled = unresolvedEffect || paymentMode || selectedWildCardIndex !== null;
    } else {
      // No buy step to offer: End Turn (fixed spot, right end of the
      // action deck) is the only primary action left.
      el.btnPhaseNext.classList.add('hidden');
    }
  } else if (state.buyUsed) {
    el.phaseHint.textContent = 'Card purchased! Click End Turn to finish.';
    el.btnPhaseNext.classList.add('hidden');
  } else if (!buyAvailable) {
    el.phaseHint.textContent = `Nothing affordable (${buySkipReason()}) — end your turn.`;
    el.btnPhaseNext.classList.add('hidden');
  } else {
    el.phaseHint.textContent = `Coins: ${state.coins} — click hand cards to add coins (non-coins = ½), then click a market card to buy.`;
    el.btnPhaseNext.textContent = '← Back to Move';
    el.btnPhaseNext.className = 'btn-secondary btn-sm';
    el.btnPhaseNext.disabled = unresolvedEffect;
  }
}

function initializeDisplaySettings() {
  const controls = [
    { key: 'movementStepDurationMs', input: el.movementDurationInput, output: el.movementDurationValue, unit: 'ms' },
    { key: 'movementHopLiftPercent', input: el.hopLiftInput, output: el.hopLiftValue, unit: '%' },
    { key: 'desktopHexWidth', input: el.desktopHexWidthInput, output: el.desktopHexWidthValue, unit: 'px' },
  ];

  controls.forEach(({ key, input, output, unit }) => {
    input.value = String(config[key]);
    output.value = `${config[key]} ${unit}`;
    input.addEventListener('input', () => {
      config[key] = validateConfigNumber(key, Number(input.value));
      output.value = `${config[key]} ${unit}`;
      applyDisplayConfig();
    });
    input.addEventListener('change', saveDisplayConfig);
  });

  if (configWarnings.length > 0) {
    el.displaySettingsStatus.textContent = configWarnings.join(' ');
  }
}

function saveDisplayConfig() {
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
    el.displaySettingsStatus.textContent = 'Options saved in this browser.';
  } catch (error) {
    console.error('Could not save display options.', error);
    el.displaySettingsStatus.textContent = 'Options apply now but could not be saved in this browser.';
  }
}

function renderMap() {
  el.map.innerHTML = '';
  const mapStyles = getComputedStyle(el.map);
  const hexWidth = parseFloat(mapStyles.getPropertyValue('--hex-width')) || 46;
  const hexHeight = parseFloat(mapStyles.getPropertyValue('--hex-height')) || 52;
  const hexStep = hexWidth;
  const hexRowStep = hexHeight * 0.75;
  const routeCoordinates = state.routeCoordinates;
  if (routeCoordinates.length !== state.route.length) {
    throw new Error('Route coordinates do not match the game route.');
  }
  const movementReachability = new Map();
  const specialDestinationSet = paymentMode && pendingSpecialDestination !== null
    ? new Set([pendingSpecialDestination])
    : new Set(state.specialDestinations || []);
  if (
    state.phase === 'movement' &&
    state.currentIndex === myId &&
    !paymentMode &&
    state.freePick === null &&
    !state.pendingRemoval &&
    !state.gameOver &&
    movementAnimationQueue.length === 0 &&
    !movementAnimationRunning
  ) {
    let options = state.movementOptions || [];
    if (selectedMovementCardIndex !== null) {
      options = options.filter(option =>
        option.cardIndex === selectedMovementCardIndex &&
        (selectedMovementSymbol === null || option.symbol === selectedMovementSymbol)
      );
    }
    options.forEach((option) => {
      let reachability = movementReachability.get(option.destination);
      if (!reachability) {
        reachability = { options: [] };
        movementReachability.set(option.destination, reachability);
      }
      reachability.options.push(option);
    });
  }
  const boardCells = new Map(state.boardSpaces.map((space, spaceIndex) => [
    `${space.q},${space.r}`,
    { ...space, spaceIndex },
  ]));

  const cellValues = [...boardCells.values()];
  const centersX = cellValues.map(({ q, r }) => (q + r / 2) * hexStep);
  const centersY = cellValues.map(({ r }) => r * hexRowStep);
  const padding = 22;
  const minX = Math.min(...centersX);
  const maxX = Math.max(...centersX);
  const minY = Math.min(...centersY);
  const maxY = Math.max(...centersY);
  const boardWidth = maxX - minX + hexWidth + padding * 2;
  const boardHeight = maxY - minY + hexHeight + padding * 2;
  const mapTrack = document.createElement('div');
  mapTrack.className = 'map-track';
  mapTrack.style.width = `${boardWidth}px`;
  mapTrack.style.height = `${boardHeight}px`;
  el.map.appendChild(mapTrack);

  const routeCenters = [];
  const centers = [];
  const terrainColors = {
    jungle: '#61a746', river: '#72c3d7', village: '#eed846',
    rubble: '#aeb6b9', camp: '#e96a31', mountain: '#34433e',
  };
  [...boardCells.values()].sort((a, b) => (a.r - b.r) || (a.q - b.q)).forEach((coord) => {
    const { spaceIndex, routeIndex } = coord;
    const space = state.boardSpaces[spaceIndex];
    const reachability = movementReachability.get(spaceIndex);
    const specialReachable = specialDestinationSet.has(spaceIndex);
    const terrain = space.terrain;
    const left = padding + (coord.q + coord.r / 2) * hexStep - minX;
    const top = padding + coord.r * hexRowStep - minY;
    const hex = document.createElement('div');
    const powerClass = space.power >= 2 ? ` power-${Math.min(space.power, 4)}` : '';
    const canMoveToHex = (reachability || specialReachable) && state.currentIndex === myId &&
      state.phase === 'movement' && selectedWildCardIndex === null &&
      !state.pendingRemoval && state.freePick === null;
    const highlightClass = reachability || specialReachable
      ? ` highlighted${canMoveToHex ? ' interactive' : ''}`
      : '';
    hex.className = `hex ${terrain}${space.gate ? ' dorado' : ''}${routeIndex !== undefined ? ' route-hex' : ''}${routeIndex === 0 ? ' start-space' : ''}${powerClass}${highlightClass}`;
    hex.style.left = `${left}px`;
    hex.style.top = `${top}px`;
    hex.style.setProperty('--tile-color', terrainColors[terrain] || '#777266');
    hex.dataset.terrain = terrain;
    hex.dataset.power = space.power;
    hex.dataset.spaceIndex = spaceIndex;
    if (routeIndex !== undefined) hex.dataset.routeIndex = routeIndex;
    if (reachability || specialReachable) {
      const cardNames = [...new Set((reachability?.options || []).map(option => option.cardName))];
      hex.title = reachability
        ? `Reachable with ${cardNames.join(', ')}. Click to move.`
        : `Pay ${space.power} card(s) to enter ${space.terrain === 'camp' ? 'Base Camp' : 'Rubble'}.`;
      if (canMoveToHex) {
        hex.tabIndex = 0;
        hex.setAttribute('role', 'button');
        hex.setAttribute('aria-label', reachability
          ? `Move to hex ${routeIndex === undefined ? spaceIndex + 1 : routeIndex + 1} with ${cardNames.join(' or ')}`
          : `Pay ${space.power} cards to enter ${space.terrain === 'camp' ? 'Base Camp' : 'Rubble'}`);
        const selectDestination = () => reachability
          ? onReachableHexClick(spaceIndex)
          : onSpecialHexClick(spaceIndex);
        hex.addEventListener('click', selectDestination);
        hex.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selectDestination();
          }
        });
      }
    } else {
      hex.title = '';
    }

    hex.addEventListener('mouseenter', (e) => showTerrainTooltip(e.currentTarget, terrain, space.power));
    hex.addEventListener('mouseleave', hideTerrainTooltip);
    hex.innerHTML = `
      ${routeIndex === 0 ? '<div class="label start-label">START</div>' : ''}
      ${space.gate ? '<div class="label">★</div>' : ''}
    `;

    const pieces = document.createElement('div');
    pieces.className = 'pieces';
    state.players.forEach((pl, playerIndex) => {
      const visualPosition = visualPlayerPositions?.[playerIndex] ?? pl.pos;
      if (visualPosition === spaceIndex) {
        const piece = document.createElement('div');
        piece.className = 'piece';
        piece.dataset.playerIndex = playerIndex;
        piece.style.setProperty('--player-color', pl.color);
        piece.title = `${pl.name}${pl.isAI ? ' (AI)' : ''}`;
        piece.setAttribute('role', 'img');
        piece.setAttribute('aria-label', piece.title);
        piece.innerHTML = `
          <span class="piece-base"></span>
          <span class="piece-backpack"></span>
          <span class="piece-body"></span>
          <span class="piece-head"></span>
          <span class="piece-hat-top"></span>
          <span class="piece-hat-brim"></span>
        `;
        pieces.appendChild(piece);
      }
    });
    hex.appendChild(pieces);
    centers[spaceIndex] = {
      x: left + hexWidth / 2,
      y: top + hexHeight / 2,
    };
    if (routeIndex !== undefined) {
      routeCenters[routeIndex] = centers[spaceIndex];
    }
    mapTrack.appendChild(hex);
  });

  if (state.route.length > 1) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const connectors = document.createElementNS(svgNS, 'svg');
    connectors.classList.add('map-connectors');
    connectors.setAttribute('viewBox', `0 0 ${parseFloat(mapTrack.style.width)} ${parseFloat(mapTrack.style.height)}`);
    connectors.setAttribute('aria-hidden', 'true');
    mapTrack.prepend(connectors);
    for (let routeIndex = 0; routeIndex < state.route.length - 1; routeIndex++) {
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', routeCenters[routeIndex].x);
      line.setAttribute('y1', routeCenters[routeIndex].y);
      line.setAttribute('x2', routeCenters[routeIndex + 1].x);
      line.setAttribute('y2', routeCenters[routeIndex + 1].y);
      connectors.appendChild(line);
    }
  }
  mapCenters = centers;
}

function showTerrainTooltip(hexEl, terrain, power) {
  clearTimeout(terrainTooltipTimer);
  const info = TERRAIN_INFO[terrain] || { name: 'Terrain', detail: 'Unknown terrain type.', symbol: '' };
  const costText = ['rubble', 'camp'].includes(terrain)
    ? `Cards to spend: ${power}`
    : power > 0
      ? `Power cost: ${power}`
      : 'Cannot be entered';

  el.tooltipName.textContent = `${info.symbol} ${info.name}`;
  el.tooltipDetail.textContent = info.detail;
  el.tooltipCost.innerHTML = power > 0
    ? `<span class="power-badge">${power}</span><span class="cost-text">${costText}</span>`
    : `<span class="power-badge">—</span><span class="cost-text">${costText}</span>`;

  terrainTooltipTimer = setTimeout(() => {
    const rect = hexEl.getBoundingClientRect();
    el.terrainTooltip.style.left = `${rect.left + rect.width / 2}px`;
    el.terrainTooltip.style.top = `${rect.top - 10}px`;
    el.terrainTooltip.classList.remove('hidden');
    el.terrainTooltip.classList.add('visible');
  }, 2000);
}

function hideTerrainTooltip() {
  clearTimeout(terrainTooltipTimer);
  el.terrainTooltip.classList.remove('visible');
  el.terrainTooltip.classList.add('hidden');
}

function renderHand() {
  el.hand.innerHTML = '';
  const me = state.players[myId];
  const hand = state.hands && state.hands[myId];
  if (!hand) return;

  const isBuyPhase = state.phase === 'buy' && state.currentIndex === myId;
  const shouldDealAnim = prevTurnIndex !== state.currentIndex || hand.length > prevHandCount;

  hand.forEach((card, i) => {
    const elCard = document.createElement('div');
    const earmarked = state.buyCandidates && state.buyCandidates.includes(i);
    elCard.className = `card symbol-${card.symbol || 'action'}${earmarked ? ' earmarked' : ''}`;
    if (CARD_ARTWORK[card.id]) elCard.classList.add('has-art', `art-set-${selectedCardArtSet}`);
    const markedForDiscard = endTurnDiscardIndexes.has(i);
    if (endTurnSelectionActive) {
      elCard.classList.add('end-turn-selectable');
      elCard.classList.toggle('marked-for-discard', markedForDiscard);
      elCard.setAttribute('aria-pressed', String(markedForDiscard));
    }
    if (shouldDealAnim && (prevTurnIndex !== state.currentIndex || i >= prevHandCount)) {
      elCard.classList.add('card-deal');
      elCard.style.animationDelay = `${Math.min(i, 5) * 45}ms`;
    }
    elCard.classList.toggle(
      'selected',
      selectedCardIndexes.has(i) || selectedWildCardIndex === i || selectedMovementCardIndex === i
    );
    elCard.title = `${card.name} — ${card.symbol || 'action'} ${card.power}${card.cost ? ` · cost ${card.cost}` : ''}`;

    elCard.addEventListener('click', () => onHandCardClick(i, elCard));
    attachCardHoverZoom(elCard, card);

    const coinVal = card.symbol === 'coin' ? card.power : 0.5;
    const coinBadge = isBuyPhase
      ? `<div class="coin-value-badge${earmarked ? ' active' : ''}">🪙 ${coinVal === 0.5 ? '½' : coinVal}</div>`
      : '';
    const dispositionBadge = endTurnSelectionActive
      ? `<div class="hand-disposition-badge${markedForDiscard ? ' discard' : ''}">${markedForDiscard ? 'Discard' : 'Keep'}</div>`
      : '';
    elCard.innerHTML = `${cardFaceMarkup(card, false)}${coinBadge}${dispositionBadge}`;
    el.hand.appendChild(elCard);
  });

  prevHandCount = hand.length;
  prevTurnIndex = state.currentIndex;

  const deck = document.createElement('div');
  const deckSize = me?.deckSize || 0;
  deck.className = 'draw-deck';
  deck.style.setProperty('--deck-depth', `${deckSize * 2}px`);
  deck.title = `${deckSize} card${deckSize === 1 ? '' : 's'} remaining in your draw deck`;
  deck.setAttribute('role', 'img');
  deck.setAttribute('aria-label', deck.title);
  deck.innerHTML = `<div class="draw-deck-face"><span>Draw deck</span><strong>${deckSize}</strong></div>`;
  el.hand.appendChild(deck);
}

function renderDiscardPile() {
  renderCardPile('discard-pile', state?.players[myId]?.discards || [], 'Discard', 'discard');
}

function renderRemovedPile() {
  renderCardPile('removed-pile', state?.players[myId]?.removed || [], 'Removed', 'removed');
}

function renderCardPile(elementId, cards, label, pileType) {
  const container = document.getElementById(elementId);
  if (!container) return;
  container.innerHTML = '';

  if (cards.length === 0) {
    const empty = document.createElement('div');
    empty.className = `${pileType}-pile-empty`;
    empty.textContent = label;
    container.appendChild(empty);
    return;
  }

  cards.forEach((card, i) => {
    const elCard = document.createElement('div');
    elCard.className = `${pileType}-card card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)}`;
    const depth = Math.min(cards.length - i - 1, 6);
    elCard.style.left = `${depth * 2}px`;
    elCard.style.top = `${depth * 2}px`;
    elCard.style.transform = `rotate(${depth % 2 === 0 ? -1 : 1}deg)`;
    elCard.style.zIndex = i + 1;
    elCard.title = `${card.name} — ${card.symbol || 'action'} ${card.power}`;
    elCard.innerHTML = cardFaceMarkup(card, false);
    container.appendChild(elCard);
  });

  const countOverlay = document.createElement('div');
  countOverlay.className = `pile-count ${pileType}-count`;
  countOverlay.innerHTML = `<span>${label}</span><strong>${cards.length}</strong>`;
  container.appendChild(countOverlay);
}

function cardArtworkClasses(card) {
  return CARD_ARTWORK[card.id] ? ` has-art art-set-${selectedCardArtSet}` : '';
}

function cardFaceMarkup(card, showCost) {
  const artwork = CARD_ARTWORK[card.id];
  const symbol = card.symbol ? SYMBOL_CHAR[card.symbol] || '⚪' : '🪄';
  const stats = `
    <div class="stats">
      <div class="power">${card.power}</div>
      ${showCost || card.cost > 0 ? `<div class="cost buyable">${card.cost}</div>` : ''}
    </div>
  `;
  if (!artwork) {
    return `
      <div class="symbol">${card.symbol ? SYMBOL_CHAR[card.symbol] || '⚪' : '🪄'}</div>
      <div class="name">${card.name}</div>
      ${stats}
    `;
  }
  return `
    <img class="card-art" src="artwork/cards_${selectedCardArtSet}/${artwork}.png" alt="">
    ${selectedCardArtSet === 'v2' || selectedCardArtSet === 'v3' ? `<div class="card-title-banner">${card.name}</div>` : ''}
    <div class="card-symbol-badge" aria-hidden="true">${symbol}</div>
    <div class="card-info">${stats}</div>
  `;
}

function renderMarket() {
  el.marketRow.innerHTML = '';
  el.reserveRow.innerHTML = '';

  const isFreePick = state.freePick === myId;
  const isMyBuyPhase = state.currentIndex === myId && state.phase === 'buy' && !state.buyUsed && !isFreePick;

  if (isFreePick) {
    el.reserveSection.classList.remove('hidden');
    el.reserveHeader.textContent = 'Reserve Supply — Transmitter active: pick any card for free!';
    state.marketSupply.forEach((card) => {
      const elCard = document.createElement('div');
      elCard.className = `market-card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)} free-pick-target`;
      elCard.innerHTML = `${cardFaceMarkup(card, true)}<div class="stock-count">${card.count} left</div>`;
      elCard.title = `Take ${card.name} for free — ${card.count} available`;
      elCard.addEventListener('click', () => onMarketCardClick(null, card.id));
      attachCardHoverZoom(elCard, card);
      el.marketRow.appendChild(elCard);
    });
    el.reserveSection.classList.add('hidden');
    return;
  }

  el.reserveSection.classList.remove('hidden');

  state.market.forEach((card, i) => {
    const elCard = document.createElement('div');
    if (!card) {
      elCard.className = 'market-card symbol-empty empty';
      elCard.innerHTML = '<div class="symbol">—</div><div class="name">Open Slot</div>';
      el.marketRow.appendChild(elCard);
      return;
    }
    const affordable = isMyBuyPhase && state.coins >= card.cost - 1e-9;
    elCard.className = `market-card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)} ${
      isMyBuyPhase ? (affordable ? 'affordable' : 'unaffordable') : 'inactive-phase'
    }`;
    elCard.addEventListener('click', () => onMarketCardClick(i, card.id));
    attachCardHoverZoom(elCard, card);
    const stockBadge = card.count != null ? `<div class="stock-count">${card.count} left</div>` : '';
    elCard.innerHTML = `${cardFaceMarkup(card, true)}${stockBadge}`;
    elCard.title = `${card.name} — cost ${card.cost}${card.count != null ? ` (${card.count} left)` : ''}`;
    el.marketRow.appendChild(elCard);
  });

  const reserve = state.reserve || [];
  if (reserve.length === 0) {
    el.reserveSection.classList.add('hidden');
    return;
  }

  el.reserveHeader.textContent = state.hasEmptyMarketSlot
    ? `Reserve Supply (${reserve.length} piles) — Open slot available! Click to buy into market`
    : `Reserve Supply (${reserve.length} piles — buyable when a market slot opens)`;

  reserve.forEach((card) => {
    const elCard = document.createElement('div');
    const canBuyFromReserve = isMyBuyPhase && state.hasEmptyMarketSlot;
    const affordable = canBuyFromReserve && state.coins >= card.cost - 1e-9;
    elCard.className = `market-card reserve-card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)} ${
      canBuyFromReserve ? (affordable ? 'affordable' : 'unaffordable') : 'reserve-locked'
    }`;
    elCard.addEventListener('click', () => onMarketCardClick(null, card.id));
    attachCardHoverZoom(elCard, card);
    const stockBadge = card.count != null ? `<div class="stock-count">${card.count} left</div>` : '';
    elCard.innerHTML = `${cardFaceMarkup(card, true)}${stockBadge}`;
    elCard.title = `${card.name} — cost ${card.cost}${card.count != null ? ` (${card.count} left)` : ''}${state.hasEmptyMarketSlot ? '' : ' · Reserve'}`;
    el.reserveRow.appendChild(elCard);
  });
}

function renderMarketDrawer() {
  const isOpen = marketDrawerOpen;
  el.marketDrawer.classList.toggle('open', isOpen);
  el.marketDrawer.setAttribute('aria-hidden', String(!isOpen));
  el.marketDrawer.inert = !isOpen;
  el.marketBackdrop.classList.toggle('hidden', !isOpen);
  el.marketBackdrop.setAttribute('aria-hidden', String(!isOpen));
  el.btnMarketToggle.setAttribute('aria-expanded', String(isOpen));
  el.btnMarketToggle.textContent = isOpen ? 'Close Market' : 'Market';
}

function setMarketDrawerOpen(isOpen, restoreFocus = false) {
  marketDrawerOpen = isOpen;
  renderMarketDrawer();
  if (!isOpen && restoreFocus) el.btnMarketToggle.focus();
}

function renderCardControls() {
  if (!state) return;
  const pending = state.pendingRemoval?.playerIndex === myId ? state.pendingRemoval : null;
  const removalKey = pending ? `${pending.playerIndex}:${pending.max}` : '';
  if (removalKey !== removalContext) {
    selectedCardIndexes.clear();
    removalContext = removalKey;
  }

  const player = state.players[myId];
  const special = pendingSpecialDestination !== null &&
    (state.specialDestinations || []).includes(pendingSpecialDestination)
    ? state.boardSpaces[pendingSpecialDestination]
    : null;
  const nextKey = special
    ? `${player.pos}:${pendingSpecialDestination}:${special.terrain}:${special.power}`
    : '';
  if (paymentMode && (!special || nextKey !== paymentContext)) {
    paymentMode = false;
    pendingSpecialDestination = null;
    selectedCardIndexes.clear();
  }

  const myTurn = state.currentIndex === myId && !state.gameOver && state.freePick === null;
  if (!myTurn) {
    el.cardControls.classList.add('hidden');
    el.cardControls.innerHTML = '';
    renderEndTurn();
    return;
  }

  if (
    pendingMovementDestination !== null &&
    !(state.movementOptions || []).some(option => option.destination === pendingMovementDestination)
  ) {
    pendingMovementDestination = null;
  }

  if (endTurnSelectionActive) {
    const handSize = state.hands?.[myId]?.length || 0;
    const discardCount = endTurnDiscardIndexes.size;
    el.cardControls.innerHTML = `
      <div>Choose separately for each card. Click a card to toggle Keep or Discard.</div>
      <div>Keep ${handSize - discardCount}; discard ${discardCount} unused card${discardCount === 1 ? '' : 's'}.</div>
      <button id="btn-finish-end-turn" class="btn-primary btn-sm">Finish Turn</button>
      <button id="btn-cancel-end-turn" class="btn-secondary btn-sm">Cancel</button>
    `;
    el.cardControls.querySelector('#btn-finish-end-turn').disabled = endTurnSubmissionPending;
    el.cardControls.querySelector('#btn-cancel-end-turn').disabled = endTurnSubmissionPending;
    el.cardControls.querySelector('#btn-finish-end-turn').addEventListener('click', () => {
      if (endTurnSubmissionPending) return;
      endTurnSubmissionPending = true;
      renderCardControls();
      send({ type: 'end_turn', discardCardIndexes: [...endTurnDiscardIndexes] });
    });
    el.cardControls.querySelector('#btn-cancel-end-turn').addEventListener('click', () => {
      endTurnSelectionActive = false;
      endTurnDiscardIndexes.clear();
      renderHand();
      renderMap();
      renderCardControls();
    });
  } else if (pending) {
    el.cardControls.innerHTML = `
      <div>Select up to ${pending.max} card(s) to remove from the game.</div>
      <button id="btn-remove-selected" class="btn-primary btn-sm">Remove selected (${selectedCardIndexes.size})</button>
      <button id="btn-skip-removal" class="btn-secondary btn-sm">Keep remaining cards</button>
    `;
    el.cardControls.querySelector('#btn-remove-selected').disabled = selectedCardIndexes.size === 0;
    el.cardControls.querySelector('#btn-remove-selected').addEventListener('click', () => {
      send({ type: 'remove_cards', cardIndexes: [...selectedCardIndexes] });
    });
    el.cardControls.querySelector('#btn-skip-removal').addEventListener('click', () => {
      send({ type: 'remove_cards', cardIndexes: [] });
    });
  } else if (selectedWildCardIndex !== null) {
    const symbols = [...new Set((state.movementOptions || [])
      .filter(option => option.cardIndex === selectedWildCardIndex)
      .map(option => option.symbol))];
    el.cardControls.innerHTML = '<div>Choose a movement symbol, then click a glowing hex.</div>';
    symbols.forEach((symbol) => {
      const button = document.createElement('button');
      button.className = 'btn-secondary btn-sm';
      button.dataset.symbol = symbol;
      button.textContent = `${SYMBOL_CHAR[symbol] || ''} ${symbol === 'machete' ? 'Jungle' : symbol === 'paddle' ? 'River' : 'Village'}`;
      el.cardControls.appendChild(button);
    });
    const cancelButton = document.createElement('button');
    cancelButton.id = 'btn-cancel-symbol';
    cancelButton.className = 'btn-secondary btn-sm';
    cancelButton.textContent = 'Cancel';
    el.cardControls.appendChild(cancelButton);
    el.cardControls.querySelectorAll('[data-symbol]').forEach(button => {
      button.addEventListener('click', () => {
        const cardIndex = selectedWildCardIndex;
        selectedMovementCardIndex = cardIndex;
        selectedMovementSymbol = button.dataset.symbol;
        selectedWildCardIndex = null;
        renderHand();
        renderMap();
        renderPhaseBar();
        renderCardControls();
      });
    });
    el.cardControls.querySelector('#btn-cancel-symbol').addEventListener('click', () => {
      clearMovementSelection();
      renderHand();
      renderMap();
      renderPhaseBar();
      renderCardControls();
    });
  } else if (pendingMovementDestination !== null) {
    const options = uniqueMovementOptions((state.movementOptions || [])
      .filter(option => option.destination === pendingMovementDestination));
    el.cardControls.innerHTML = '<div>Choose a card for this destination:</div>';
    options.forEach((option) => {
      const button = document.createElement('button');
      button.className = 'btn-secondary btn-sm';
      button.textContent = movementOptionLabel(option);
      button.addEventListener('click', () => playMovementOption(option));
      el.cardControls.appendChild(button);
    });
    const cancelButton = document.createElement('button');
    cancelButton.className = 'btn-secondary btn-sm';
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => {
      pendingMovementDestination = null;
      renderCardControls();
    });
    el.cardControls.appendChild(cancelButton);
  } else if (paymentMode && special) {
    const label = special.terrain === 'camp' ? 'Base Camp' : 'Rubble';
    el.cardControls.innerHTML = `
      <div>Select exactly ${special.power} card(s) to enter ${label}. Each card counts as one.</div>
      <button id="btn-pay-cards" class="btn-primary btn-sm">Enter ${label} (${selectedCardIndexes.size}/${special.power})</button>
      <button id="btn-cancel-payment" class="btn-secondary btn-sm">Cancel</button>
    `;
    el.cardControls.querySelector('#btn-pay-cards').disabled = selectedCardIndexes.size !== special.power;
    el.cardControls.querySelector('#btn-pay-cards').addEventListener('click', () => {
      send({
        type: 'enter_special',
        cardIndexes: [...selectedCardIndexes],
        destination: pendingSpecialDestination,
      });
    });
    el.cardControls.querySelector('#btn-cancel-payment').addEventListener('click', () => {
      paymentMode = false;
      pendingSpecialDestination = null;
      paymentContext = '';
      selectedCardIndexes.clear();
      renderHand();
      renderMap();
      renderCardControls();
    });
  } else if (selectedMovementCardIndex !== null) {
    const selectedCard = state.hands?.[myId]?.[selectedMovementCardIndex];
    el.cardControls.innerHTML = `<div>Click a glowing hex to move with ${selectedCard?.name || 'this card'}.</div>`;
    const cancelButton = document.createElement('button');
    cancelButton.className = 'btn-secondary btn-sm';
    cancelButton.textContent = 'Cancel selection';
    cancelButton.addEventListener('click', () => {
      clearMovementSelection();
      renderHand();
      renderMap();
      renderPhaseBar();
      renderCardControls();
    });
    el.cardControls.appendChild(cancelButton);
  } else if ((state.specialDestinations || []).length > 0 && state.phase === 'movement') {
    el.cardControls.textContent = 'Click a glowing rubble or Base Camp hex to pay its card cost.';
  } else {
    el.cardControls.classList.add('hidden');
    el.cardControls.innerHTML = '';
    renderEndTurn();
    return;
  }

  el.cardControls.classList.remove('hidden');
  renderEndTurn();
}

function renderMessage() {
  el.message.textContent = state.message;
}

function renderEndTurn() {
  const me = state.players[myId];
  const unresolvedEffect = state.pendingRemoval || state.freePick !== null;
  const myTurn = state.currentIndex === myId && !state.gameOver && !unresolvedEffect;
  el.btnEndTurn.classList.toggle('hidden', !myTurn || endTurnSelectionActive);
  el.btnEndTurn.disabled = !me || me.isAI || unresolvedEffect;
}

/* Begin ending the turn. With no cards left in hand there is nothing to
   keep or discard, so skip the selection step and end the turn at once. */
function startEndTurn() {
  const hand = state?.hands?.[myId] || [];
  selectedCardIndexes.clear();
  clearMovementSelection();
  pendingMovementDestination = null;
  paymentMode = false;
  pendingSpecialDestination = null;
  paymentContext = '';
  if (hand.length === 0) {
    endTurnSelectionActive = false;
    endTurnSubmissionPending = false;
    endTurnDiscardIndexes.clear();
    pendingPlayedCard = null;
    send({ type: 'end_turn', discardCardIndexes: [] });
    return;
  }
  endTurnSelectionActive = true;
  endTurnSubmissionPending = false;
  endTurnDiscardIndexes.clear();
  renderHand();
  renderMap();
  renderCardControls();
  renderPhaseBar();
}

/* ---------- animations & hover zoom ---------- */

function captureCardPlaySnapshot(cardEl, card) {
  if (!cardEl || !card) return null;
  const rect = cardEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const clone = cardEl.cloneNode(true);
  clone.classList.remove('selected', 'earmarked', 'card-deal');
  clone.classList.add('card-fly-clone');
  return { clone, rect, card };
}

function animatePlayedCardSnapshot(snapshot) {
  if (!snapshot) return;
  const { clone, rect, card } = snapshot;
  clone.style.left = `${rect.left}px`;
  clone.style.top = `${rect.top}px`;
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.margin = '0';
  document.body.appendChild(clone);

  const isOneUse = !!card?.oneUse || !!CARD_RULES[card?.id]?.includes('Remove this card');
  const discardEl = document.getElementById('discard-pile');
  const discardRect = discardEl ? discardEl.getBoundingClientRect() : null;

  let anim;
  if (isOneUse) {
    anim = clone.animate([
      { transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)', opacity: 1, filter: 'brightness(1)' },
      { transform: 'translate3d(0, -34px, 0) scale(1.12) rotate(-3deg)', opacity: 1, filter: 'brightness(1.35)', offset: 0.35 },
      { transform: 'translate3d(0, -76px, 0) scale(0.55) rotate(6deg)', opacity: 0, filter: 'brightness(1.6)' },
    ], {
      duration: 460,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    });
  } else {
    const targetX = discardRect
      ? discardRect.left + discardRect.width / 2 - (rect.left + rect.width / 2)
      : 140;
    const targetY = discardRect
      ? discardRect.top + discardRect.height / 2 - (rect.top + rect.height / 2)
      : -120;

    anim = clone.animate([
      { transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)', opacity: 1 },
      { transform: `translate3d(${targetX * 0.22}px, ${Math.min(-32, targetY * 0.25)}px, 0) scale(1.08) rotate(4deg)`, opacity: 1, offset: 0.32 },
      { transform: `translate3d(${targetX}px, ${targetY}px, 0) scale(0.42) rotate(14deg)`, opacity: 0 },
    ], {
      duration: 420,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    });
  }

  anim.onfinish = () => {
    clone.remove();
    if (!isOneUse && discardEl) {
      discardEl.classList.remove('discard-pulse');
      void discardEl.offsetWidth;
      discardEl.classList.add('discard-pulse');
    }
  };
}

function attachCardHoverZoom(elCard, card) {
  elCard.addEventListener('mouseenter', () => {
    if (endTurnSelectionActive) return;
    clearTimeout(hoverZoomTimer);
    hoverZoomTimer = setTimeout(() => showHoverZoom(card), 140);
  });
  elCard.addEventListener('mouseleave', () => {
    clearTimeout(hoverZoomTimer);
    hideHoverZoom();
  });
}

function showHoverZoom(card) {
  hoverZoomActive = true;
  cardPreviewAction = null;
  el.overlayCardPreview.classList.add('hover-zoom');
  el.btnCloseCardPreview.classList.add('hidden');
  el.btnCardPreviewAction.classList.add('hidden');
  el.cardPreviewCard.className = `card-preview-card card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)}`;
  el.cardPreviewCard.innerHTML = cardFaceMarkup(card, true);
  el.cardPreviewRule.textContent = cardRuleText(card);
  el.overlayCardPreview.classList.remove('hidden');
}

function hideHoverZoom() {
  clearTimeout(hoverZoomTimer);
  if (!hoverZoomActive) return;
  hoverZoomActive = false;
  el.overlayCardPreview.classList.add('hidden');
  el.overlayCardPreview.classList.remove('hover-zoom');
}

/* ---------- interaction ---------- */

function clearMovementSelection() {
  selectedWildCardIndex = null;
  selectedMovementCardIndex = null;
  selectedMovementSymbol = null;
  pendingMovementDestination = null;
  pendingSpecialDestination = null;
}

function uniqueMovementOptions(options) {
  const unique = new Map();
  options.forEach((option) => {
    const card = state.hands?.[myId]?.[option.cardIndex];
    const key = `${card?.id || option.cardIndex}:${option.symbol || ''}`;
    if (!unique.has(key)) unique.set(key, option);
  });
  return [...unique.values()];
}

function movementOptionLabel(option) {
  const card = state.hands?.[myId]?.[option.cardIndex];
  if (!card || !option.symbol) return card?.name || option.cardName;
  const terrain = option.symbol === 'machete'
    ? 'Jungle'
    : option.symbol === 'paddle'
      ? 'River'
      : 'Village';
  return `${card.name} — ${terrain} ${card.power}`;
}

function playMovementOption(option) {
  if (state.currentIndex !== myId) return;
  const card = state.hands?.[myId]?.[option.cardIndex];
  if (!card) return;

  const cardEl = el.hand.querySelectorAll('.card')[option.cardIndex];
  pendingPlayedCard = captureCardPlaySnapshot(cardEl, card);
  clearMovementSelection();
  renderHand();
  renderMap();
  renderPhaseBar();
  renderCardControls();
  send({
    type: 'play_card',
    cardIndex: option.cardIndex,
    chosenSymbol: option.symbol,
    destination: option.destination,
  });
}

function onReachableHexClick(destination) {
  const options = (state.movementOptions || [])
    .filter(option => option.destination === destination);
  if (options.length === 0) return;

  let choices = options;
  if (selectedMovementCardIndex !== null) {
    choices = options.filter(option =>
      option.cardIndex === selectedMovementCardIndex &&
      (selectedMovementSymbol === null || option.symbol === selectedMovementSymbol)
    );
    if (choices.length === 0) {
      const card = state.hands?.[myId]?.[selectedMovementCardIndex];
      el.phaseHint.textContent = `${card?.name || 'That card'} cannot reach this hex.`;
      return;
    }
  } else {
    choices = uniqueMovementOptions(choices);
  }

  choices = uniqueMovementOptions(choices);
  if (choices.length === 1) {
    playMovementOption(choices[0]);
    return;
  }

  pendingMovementDestination = destination;
  renderCardControls();
}

function onSpecialHexClick(destination) {
  const specialDestinations = state.specialDestinations || [];
  if (!specialDestinations.includes(destination)) return;
  clearMovementSelection();
  selectedCardIndexes.clear();
  pendingSpecialDestination = destination;
  paymentMode = true;
  const space = state.boardSpaces[destination];
  paymentContext = `${state.players[myId].pos}:${destination}:${space.terrain}:${space.power}`;
  renderHand();
  renderMap();
  renderCardControls();
}

function onHandCardClick(i, cardEl) {
  if (state.freePick !== null || state.gameOver || state.currentIndex !== myId) return;
  const card = state.hands[myId][i];
  if (!card) return;
  if (endTurnSelectionActive) {
    if (endTurnSubmissionPending) return;
    if (endTurnDiscardIndexes.has(i)) endTurnDiscardIndexes.delete(i);
    else endTurnDiscardIndexes.add(i);
    renderHand();
    renderCardControls();
    return;
  }

  const pending = state.pendingRemoval?.playerIndex === myId ? state.pendingRemoval : null;
  if (pending) {
    toggleSelectedCard(i, pending.max);
  } else if (paymentMode) {
    const target = state.boardSpaces[pendingSpecialDestination];
    if (target) toggleSelectedCard(i, target.power);
  } else if (state.phase === 'buy') {
    send({ type: 'toggle_buy', cardIndex: i });
  } else if (state.phase === 'movement' && (!card.action || card.id === 'native')) {
    const options = (state.movementOptions || []).filter(option => option.cardIndex === i);
    if (options.length === 0) {
      el.phaseHint.textContent = `No reachable hex for ${card.name}.`;
      return;
    }
    pendingMovementDestination = null;
    if (card.symbol === 'wild') {
      if (selectedWildCardIndex === i) {
        clearMovementSelection();
      } else {
        clearMovementSelection();
        selectedWildCardIndex = i;
      }
    } else if (selectedMovementCardIndex === i) {
      clearMovementSelection();
    } else {
      selectedWildCardIndex = null;
      selectedMovementCardIndex = i;
      selectedMovementSymbol = null;
    }
    renderHand();
    renderMap();
    renderPhaseBar();
    renderCardControls();
  } else {
    clearMovementSelection();
    pendingPlayedCard = captureCardPlaySnapshot(cardEl, card);
    send({ type: 'play_card', cardIndex: i });
  }
}

function toggleSelectedCard(i, limit) {
  if (selectedCardIndexes.has(i)) selectedCardIndexes.delete(i);
  else if (selectedCardIndexes.size < limit) selectedCardIndexes.add(i);
  renderHand();
  renderCardControls();
}

function onMarketCardClick(marketIndex, cardId) {
  if (state.gameOver || state.currentIndex !== myId) return;
  if (state.freePick === myId) {
    send({ type: 'free_pick', cardId });
  } else if (marketIndex !== null) {
    send({ type: 'buy_card', marketIndex });
  } else {
    send({ type: 'buy_card', cardId });
  }
}

function cardRuleText(card) {
  if (CARD_RULES[card.id]) return CARD_RULES[card.id];
  const symbol = { machete: 'jungle', paddle: 'river', coin: 'village' }[card.symbol];
  if (card.symbol === 'wild') return `Choose jungle, river, or village and move with strength ${card.power}.`;
  if (card.symbol === 'coin') return `Move through village with strength ${card.power}, or spend for ${card.power} coin${card.power === 1 ? '' : 's'} when buying.`;
  if (symbol) return `Move through ${symbol} with strength ${card.power}.`;
  return 'No special rule.';
}

function showCardPreview(card, { label, action }) {
  hoverZoomActive = false;
  cardPreviewAction = action;
  el.overlayCardPreview.classList.remove('hover-zoom');
  el.btnCloseCardPreview.classList.remove('hidden');
  el.cardPreviewCard.className = `card-preview-card card symbol-${card.symbol || 'action'}${cardArtworkClasses(card)}`;
  el.cardPreviewCard.innerHTML = cardFaceMarkup(card, true);
  el.cardPreviewRule.textContent = cardRuleText(card);
  el.btnCardPreviewAction.textContent = label;
  el.btnCardPreviewAction.classList.remove('hidden');
  el.overlayCardPreview.classList.remove('hidden');
  el.btnCardPreviewAction.focus();
}

function closeCardPreview() {
  hoverZoomActive = false;
  cardPreviewAction = null;
  el.overlayCardPreview.classList.add('hidden');
  el.overlayCardPreview.classList.remove('hover-zoom');
}

/* ---------- game over ---------- */

function showGameOver() {
  const me = state.players[myId];
  const winnerId = state.finishedOrder[0];
  const winner = state.players.find((p) => p.id === winnerId);
  const youWon = winnerId === myId;
  el.goTitle.textContent = youWon ? 'You found El Dorado!' : `${winner ? winner.name : 'Someone'} found El Dorado first!`;
  el.goDetail.textContent = youWon
    ? 'The golden city is yours.'
    : `The expedition is over. ${state.message}`;
  el.overlayGameOver.classList.remove('hidden');
}

/* ---------- init ---------- */

window.addEventListener('error', (e) => {
  console.error('Global JS error:', e.error?.message || e.message);
  setConnectMessage('JavaScript error: ' + (e.error?.message || e.message));
});

function init() {
  console.log('init() called');
  initializeDisplaySettings();
  populateCardArtSets();
  try {
    populateMaps(Object.keys(MAPS));
    console.log('populateMaps done, options:', el.inputMap?.options.length);
  } catch (e) {
    console.error('populateMaps failed:', e);
    setConnectMessage('Error loading maps. Please reload.');
  }
  connect();

  el.btnCreate.addEventListener('click', () => {
    const mode = document.querySelector('.mode-btn.active')?.dataset.mode || 'ai';
    const mapKey = el.inputMap.value;
    send({ type: 'join', name: el.inputName.value.trim(), mode, mapKey });
  });

  el.btnJoin.addEventListener('click', () => {
    const mode = document.querySelector('.mode-btn.active')?.dataset.mode || 'ai';
    send({
      type: 'join',
      name: el.inputName.value.trim(),
      mode,
      mapKey: el.inputMap.value,
      room: el.inputRoom.value.trim().toUpperCase(),
    });
  });

  el.btnStart.addEventListener('click', () => send({ type: 'start' }));
  el.inputCardSet.addEventListener('change', () => {
    selectedCardArtSet = el.inputCardSet.value;
  });

  el.btnLeaveWait.addEventListener('click', () => { showScreen('connect'); });

  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach((m) => m.classList.remove('active'));
      b.classList.add('active');
    });
  });

  el.btnMarketToggle.addEventListener('click', () => {
    setMarketDrawerOpen(!marketDrawerOpen);
  });
  el.btnMarketClose.addEventListener('click', () => setMarketDrawerOpen(false, true));
  el.marketBackdrop.addEventListener('click', () => setMarketDrawerOpen(false, true));

  el.btnPhaseNext.addEventListener('click', () => {
    const nextPhase = state?.phase === 'buy' ? 'movement' : 'buy';
    selectedCardIndexes.clear();
    clearMovementSelection();
    paymentMode = false;
    send({ type: 'set_phase', phase: nextPhase });
  });

  el.btnEndTurn.addEventListener('click', startEndTurn);

  el.btnCloseCardPreview.addEventListener('click', closeCardPreview);
  el.overlayCardPreview.addEventListener('click', (event) => {
    if (event.target === el.overlayCardPreview) closeCardPreview();
  });

  el.btnCardPreviewAction.addEventListener('click', () => {
    const action = cardPreviewAction;
    closeCardPreview();
    if (action) action();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!el.overlayCardPreview.classList.contains('hidden')) closeCardPreview();
    else if (marketDrawerOpen) setMarketDrawerOpen(false, true);
  });

  document.getElementById('btn-go-menu').addEventListener('click', () => {
    showScreen('connect');
    state = null;
  });
  document.getElementById('btn-go-again').addEventListener('click', () => location.reload());
}

init();
