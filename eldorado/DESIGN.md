# El Dorado — Design Decisions & Roadmap

## Source material
"The Quest for El Dorado" (Reiner Knizia, Ravensburger, 2017/2023).
- Deck-building race across terrain hexes to El Dorado.
- Jungle=machete/green, River=paddle/blue, Village=coin/yellow.
- Enter a space with a matching card whose power >= space cost; leftover power carries across adjacent same-terrain spaces.
- Cards cannot be combined to pay for one space.
- Rubble requires discarding a number of cards equal to its power; each card counts as one regardless of its printed strength. Base Camp removes its payment cards from the game (deck thinning).
- Turn: play any number of cards to move and/or buy **one** card; then choose individually which unused cards to keep or discard. Played cards are discarded, and the player draws until they have 4 cards.
- Coin cards = full coin value for buying; all other cards = ½ coin; no change.
- First to El Dorado triggers the final round; ties broken by blockades (deferred).

## Design decisions

### Networked multiplayer
- **Server-authoritative** Node.js + WebSocket game server (`server.js`).
- The same HTTP process serves the minigame hub, each game's static files, and the WebSocket endpoint. The El Dorado client connects to that same host and port.
- Start the server from the repository root with `make serve`, or open El Dorado directly with `make serve-eldorado`. Install the server dependency first with `cd eldorado && npm install`.
- For same-network multiplayer, share the host machine's LAN address and room code; see [LAN_PLAY.md](LAN_PLAY.md) for setup, firewall, and troubleshooting steps.
- Two players join the same room; the server validates every move and broadcasts full state to both clients. No game logic lives in the browser (prevents desync/cheating).
- A 2-player room stays in the waiting lobby until the host presses **Start Expedition** (game actions are rejected before then). The starting player is chosen **at random** at that moment — exactly once — and announced by name; the HUD then reads "Your turn" / "Opponent's turn" per device. `firstPlayerIndex` also anchors the final round.
- Names are optional: a blank name defaults to **Player 1** for the room creator (slot 0) and **Player 2** for the guest (slot 1). Joining with an unknown or empty room code fails loudly instead of silently creating a new room, and room IDs are generated without collisions.
- Solo mode plays against a simple server-side AI that takes its turns automatically (the human starts).

### Client model
- Thin client: renders the state it receives from the server; user clicks are sent as intent messages (`start`, `set_phase`, `play_card`, `buy_card`, `toggle_buy`, `enter_special`, `remove_cards`, `free_pick`, and `end_turn` with the indexes of cards to discard).
- Connection screens handle optional name entry, mode selection (AI / 2-player), map selection, per-browser card-art selection (v1 / v2 / v3), and room join.
- The draw deck uses `artwork/card-back.png`; the draw, discard, and removed-from-play piles match the hand-card height.
- The game uses a tabletop layout: the board gets the main viewport, and a single action deck directly above the hand tray holds every turn action in turn-sequence order — a read-only Move → Buy indicator, contextual controls (symbol choice, special-space payment, removals, keep/discard confirmation), then Market, the primary phase button, and End Turn in a fixed right-hand cluster. The market opens in a dismissible drawer with reserve supply arranged six cards across in two rows.
- The Midnight Canopy palette uses deep blue-green backgrounds, slate/teal surfaces, mint actions, and restrained gold while retaining distinct card-power colors.
- Purple and orange explorer pawns identify players (chosen to contrast with every terrain colour); movement animates one adjacent hex at a time with an 850 ms hop, respecting reduced-motion preferences.
- Cards shrink on small screens via `--card-w`/`--card-h` breakpoints (130×202 → 112×174 ≤1100px → 100×155 ≤900px → 94×145 ≤700px → 84×131 ≤560px → 72×112 ≤420px, capped at 92×143 on short landscape screens), with card text/badges scaled proportionally and hex sizes reduced in step, so an iPad mini fits hand + deck + piles without scrolling.
- Hovering a hex for ~2 seconds shows a tooltip with the terrain type, what enters it, and its power cost.
- The collapsible Display options on the landing page controls movement step duration (0–5000 ms), hop lift (0–80%), and desktop hex width (48–140 px; height follows the current 1.15:1 ratio). Changes save per browser; `config.js` provides defaults, and mobile hex sizes remain responsive.
- The board opens at a closer scale around the starting entrance, showing about 15 route spaces ahead on desktop while retaining compact hexes on small screens.
- Illustrated cards use symbol-based frame colors (green machete, blue paddle, yellow coin, white wild, purple action) and a gold symbol medallion. The v2 and v3 sets add a parchment mat, inset art, and a matching title plaque; card-art choice is local to each browser. The v3 set (`artwork/cards_v3/`) was split from the 7×3 `artwork/card_sheet_v3.jpeg` sheet in reading order — greens, blues, yellows, whites, then purples, by power — and uses the same filenames as v1/v2.
- The server checks that the requesting player owns the active turn before it accepts card play, purchase selection, buying, special-space entry, card removal, or turn-end intents.

### Maps
- Seven preset boards: **Home Stretch** (default, inspired by the 1-star setup), **Winding Paths** (inspired by the 2-star setup), **Over the River and Through the Woods** (beginner), **Short and Sweet** (standard), **Take Out the Trash** (advanced), **The Isthmus** (expert), and **The River Delta** (expert).
- Each preset places its start on the outer edge of the first 37-space hex tile and renders that space as a centered, marked entrance with player tokens positioned inside the hex. Axial tile placements and a three-space finish tile define the playable board; movement uses adjacent hexes and may go sideways or backward.
- Every legal destination is highlighted by gently scaling up and down ("breathing", no colour change) and refreshes after movement completes. Hex fills carry a per-terrain texture and darken with power cost (2/3/4), terrain icons overlay jungle/river/village/rubble/camp/mountain hexes, and the map area is height-capped and auto-scrolls to keep the current player centred. Each board ends at the gate to El Dorado and is chosen when the room is created.

### Useful resources
- Rules: [The Quest for El Dorado rulebook (PDF)](https://bghub.org/r/thequestforeldorado.pdf)
- Setups: [Official setup sheet (PDF)](https://teseraru.com/images/items/1183371/Quest_for_El_Dorado_Official_Setup_Sheet.pdf)

### Turn flow & card interaction
- The turn runs in two phases — **1. Play & Move**, then **2. Buy Card** (one purchase per turn) — switchable via the primary button in the action deck until a card is bought.
- Steps that cannot apply are skipped: the buy phase is not offered (step shown struck through as "skipped", and the server rejects entering it) when the hand is empty or even spending every card cannot afford the cheapest available card; an empty hand also skips the keep/discard selection at turn end. With no legal moves or playable actions, the hint points straight at Buy or End Turn.
- Movement cards: select the card, then click a highlighted ("breathing") hex — or click a highlighted destination first and then choose the card.
- Action cards and wild cards: click opens a preview overlay with rule text and a play button.
- Market cards: click buys (or takes for free during Transmitter) directly; the remaining-copies pill renders on top of the card.
- At turn end, choose individually which unused cards to keep or discard; played cards are discarded automatically, then draw until the hand contains four cards.
- One-use cards, Scientist removals, and Base Camp payment cards are tracked in the removed-from-play pile.

### Action cards (implemented in this release)
- **Scientist**: draw 1 card, then optionally remove 1 card from hand.
- **Transmitter**: take any available marketplace supply card for free (put on discard pile).
- **Cartographer**: draw 2 cards (playable this turn).
- **Compass**: draw 3 cards.
- **Travel Log**: draw 2 cards, then optionally remove up to 2 cards from hand.
- **Native**: move 1 space ignoring terrain requirements (not onto mountain or occupied space).
- One-use cards, cards removed by Scientists/Travel Logs, and Base Camp payments go to the removed-from-play pile. Cartographer and Native are discarded normally.

### Scope (this release)
- Networked 2-player (same room, alternating turns, random starting player) and LAN play
- Solo vs simple AI
- Action cards, market buying (½ coin for non-coin, no change), Base Camp deck thinning
- Final round + first-to-El-Dorado wins
- Responsive tablet/phone layout, terrain tooltips, discard/removed piles, movement/card animations

### Deferred (roadmap)
- Blockades on tile connections
- Caves variant & cave tokens
- Two pieces per player (2-player advanced rules)
- Route editor / custom maps
- Sound, reconnect handling

## Roadmap
1. MVP: networked 2-player + AI, action cards, preset maps, market, base camp, win condition — done
2. Polish: animations and responsive/mobile layout — done; reconnect handling — remaining
3. Blockades + caves variant
4. Route editor
