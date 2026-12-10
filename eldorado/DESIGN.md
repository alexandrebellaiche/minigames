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
- Solo mode plays against a simple server-side AI that takes its turns automatically.

### Client model
- Thin client: renders the state it receives from the server; user clicks are sent as intent messages (`play_card`, `buy_card`, `toggle_buy`, `enter_special`, `remove_cards`, `free_pick`, and `end_turn` with the indexes of cards to discard).
- Connection screens handle name entry, mode selection (AI / 2-player), map selection, per-browser card-art selection (v1 / v2), and room join.
- The draw deck uses `artwork/card-back.png`; the draw, discard, and removed-from-play piles match the hand-card height.
- The game uses a tabletop layout: the board gets the main viewport, turn controls sit directly above the hand, and the market opens in a dismissible drawer with reserve supply arranged six cards across in two rows.
- The Midnight Canopy palette uses deep blue-green backgrounds, slate/teal surfaces, mint actions, and restrained gold while retaining distinct card-power colors.
- Color-coded explorer pawns identify players; movement animates one adjacent hex at a time with an 850 ms hop, respecting reduced-motion preferences.
- The collapsible Display options on the landing page controls movement step duration (0–5000 ms), hop lift (0–80%), and desktop hex width (48–140 px; height follows the current 1.15:1 ratio). Changes save per browser; `config.js` provides defaults, and mobile hex sizes remain responsive.
- The board opens at a closer scale around the starting entrance, showing about 15 route spaces ahead on desktop while retaining compact hexes on small screens.
- Illustrated cards use symbol-based frame colors (green machete, blue paddle, yellow coin, white wild, purple action) and a gold symbol medallion. The v2 set adds a parchment mat, inset art, and a matching title plaque; card-art choice is local to each browser.
- The server checks that the requesting player owns the active turn before it accepts card play, purchase selection, buying, special-space entry, card removal, or turn-end intents.

### Maps
- Seven preset boards: **Home Stretch** (default, inspired by the 1-star setup), **Winding Paths** (inspired by the 2-star setup), **Over the River and Through the Woods** (beginner), **Short and Sweet** (standard), **Take Out the Trash** (advanced), **The Isthmus** (expert), and **The River Delta** (expert).
- Each preset places its start on the outer edge of the first 37-space hex tile and renders that space as a centered, marked entrance with player tokens positioned inside the hex. Axial tile placements and a three-space finish tile define the playable board; movement uses adjacent hexes and may go sideways or backward.
- Every legal destination is highlighted with a bright gold outline and pulsing glow. The destination count and highlights refresh after movement completes. Each board ends at the gate to El Dorado at the far end of the horizontally scrollable map and is chosen when the room is created.

### Useful resources
- Rules: [The Quest for El Dorado rulebook (PDF)](https://bghub.org/r/thequestforeldorado.pdf)
- Setups: [Official setup sheet (PDF)](https://teseraru.com/images/items/1183371/Quest_for_El_Dorado_Official_Setup_Sheet.pdf)

### Card interaction
- Movement cards: clicking plays the card immediately (no preview needed).
- Action cards and wild cards: click opens a preview overlay with rule text and a play button.
- Market cards: click buys (or takes for free during Transmitter) directly.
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
- Networked 2-player (same room, alternating turns)
- Solo vs simple AI
- Action cards, market buying (½ coin for non-coin, no change), Base Camp deck thinning
- Final round + first-to-El-Dorado wins

### Deferred (roadmap)
- Blockades on tile connections
- Caves variant & cave tokens
- Two pieces per player (2-player advanced rules)
- Route editor / custom maps
- Animations, sound, mobile layout polish, reconnect handling

## Roadmap
1. MVP: networked 2-player + AI, action cards, preset maps, market, base camp, win condition
2. Polish: animations, mobile layout, reconnect handling
3. Blockades + caves variant
4. Route editor
