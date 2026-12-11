# Minigames

A collection of browser-based minigames.

## Games

| Game | Description |
|------|-------------|
| [Mastermind](mastermind/) | Classic code-breaking board game |
| [Darkroom](darkroom/) | Lights-out grid puzzle |
| [El Dorado](eldorado/) | Deck-building race through the jungle to the golden city |

El Dorado uses adjacent hex movement, with legal destinations gently scaling up and down (a "breathe" highlight, no colour change) and refreshed after each move. Its tabletop layout keeps the board central and the hand and card piles in a bottom tray; all turn actions — phase advance, Market, contextual confirms, and End Turn — live in one action deck directly above the tray, and the market and Reserve open in a drawer. The buy phase is skipped entirely when the hand cannot afford any available card, and an empty hand ends the turn without a keep/discard step; otherwise players choose individually which unused cards to keep or discard, then draw back to four. Hovering a hex for two seconds explains its terrain and power cost, and cards shrink on tablet/phone-sized screens. The draw deck uses the supplied card-back artwork.

In a 2-player room the game starts in a lobby: the host presses **Start Expedition** once both players have joined, and the starting player is chosen at random — the HUD then reads "Your turn" or "Opponent's turn" on each device. Leaving the name blank defaults to **Player 1** for the room creator and **Player 2** for the guest.

Choose the v1, v2, or v3 card artwork from the initial screen; each browser can use its own style. The start tile keeps its label centered and player tokens inside the hex, and the map automatically scrolls to keep the current player centred.

Useful El Dorado resources: [rules PDF](https://bghub.org/r/thequestforeldorado.pdf) and [official setup sheet](https://teseraru.com/images/items/1183371/Quest_for_El_Dorado_Official_Setup_Sheet.pdf).

## Run

```
cd eldorado && npm install
cd ..
make serve
```

`make serve` serves the game hub and starts the El Dorado WebSocket server.
To open El Dorado directly, run `make serve-eldorado`.
For two-player games over a local network, see the [El Dorado LAN play guide](eldorado/LAN_PLAY.md).

For static games without the WebSocket server:

```
cd mastermind && python3 -m http.server 8000
```

## Structure

```
minigames/
├── README.md
├── LICENSE
├── Makefile
├── .gitignore
├── darkroom/
│   ├── index.html
│   ├── style.css
│   └── game.js
├── eldorado/
│   ├── DESIGN.md
│   ├── LAN_PLAY.md
│   ├── cards_and_effects.md
│   ├── artwork/
│   │   ├── cards_v1/ (card artwork, set v1)
│   │   ├── cards_v2/ (card artwork, set v2)
│   │   ├── cards_v3/ (card artwork, set v3, split from card_sheet_v3.jpeg)
│   │   ├── terrains/ (terrain icon overlays)
│   │   └── card-back.png
│   ├── config.js
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── server.js
│   ├── style.css
│   └── game.js
└── mastermind/
    ├── index.html
    ├── style.css
    └── game.js
```
