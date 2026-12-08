# El Dorado — Design Decisions & Roadmap

## Source material
"The Quest for El Dorado" (Reiner Knizia, Ravensburger, 2017/2023).
- Deck-building race across terrain hexes to El Dorado.
- Jungle=machete/green, River=paddle/blue, Village=coin/yellow.
- Enter a space with a matching card whose power >= space cost; leftover power carries across adjacent same-terrain spaces.
- Cards cannot be combined to pay for one space.
- Rubble takes any cards and sends them to the discard pile; Base Camp removes its payment cards from the game (deck thinning).
- Turn: play any number of cards to move and/or buy **one** card; discard played cards; draw back to 4.
- Coin cards = full coin value for buying; all other cards = ½ coin; no change.
- First to El Dorado triggers the final round; ties broken by blockades (deferred).

## Design decisions

### Networked multiplayer
- **Server-authoritative** Node.js + WebSocket game server (`server.js`).
- The same HTTP process serves the minigame hub, each game's static files, and the WebSocket endpoint. The El Dorado client connects to that same host and port.
- Start the server from the repository root with `make serve`, or open El Dorado directly with `make serve-eldorado`. Install the server dependency first with `cd eldorado && npm install`.
- Two players join the same room; the server validates every move and broadcasts full state to both clients. No game logic lives in the browser (prevents desync/cheating).
- Solo mode plays against a simple server-side AI that takes its turns automatically.

### Client model
- Thin client: renders the state it receives from the server; user clicks are sent as intent messages (`play_card`, `buy_card`, `toggle_buy`, `enter_special`, `remove_cards`, `free_pick`, `end_turn`).
- Connection screens handle name entry, mode selection (AI / 2-player), map selection, and room join.
- A draw-deck stack sits at the end of the local player’s hand. Its visible stack depth grows with the number of cards remaining in the draw deck, and its face displays that count.
- The server checks that the requesting player owns the active turn before it accepts card play, purchase selection, buying, special-space entry, card removal, or turn-end intents.

### Maps
- Five preset linear routes inspired by layouts in `map_design`: **Over the River and Through the Woods** (beginner), **Short and Sweet** (standard), **Take Out the Trash** (advanced), **The Isthmus** (expert), and **The River Delta** (expert).
- Each preset places its start on the outer edge of the first 37-space hex tile and renders that space as a marked entrance. The client joins side-aligned tile clusters into a continuous board, with explicit axial placements for winding layouts and a three-space finish tile; server-side movement remains linear.
- Each route ends at the gate to El Dorado. Route is chosen when the room is created.

### Card interaction
- Movement cards: clicking plays the card immediately (no preview needed).
- Action cards and wild cards: click opens a preview overlay with rule text and a play button.
- Market cards: click buys (or takes for free during Transmitter) directly.
- A draw-deck stack sits at the end of the local player’s hand. Its visible stack depth grows with the number of cards remaining in the draw deck, and its face displays that count.

### Action cards (implemented in this release)
- **Scientist**: draw 1 card, then optionally remove 1 card from hand.
- **Transmitter**: take any available marketplace supply card for free (put on discard pile).
- **Cartographer**: draw 2 cards (playable this turn).
- **Compass**: draw 3 cards.
- **Travel Log**: draw 2 cards, then optionally remove up to 2 cards from hand.
- **Native**: move 1 space ignoring terrain requirements (not onto mountain or occupied space).
- Only cards with a one-use effect are removed from the game after use; Cartographer and Native are discarded normally.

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
