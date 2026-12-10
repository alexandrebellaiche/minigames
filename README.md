# Minigames

A collection of browser-based minigames.

## Games

| Game | Description |
|------|-------------|
| [Mastermind](mastermind/) | Classic code-breaking board game |
| [Darkroom](darkroom/) | Lights-out grid puzzle |
| [El Dorado](eldorado/) | Deck-building race through the jungle to the golden city |

El Dorado uses adjacent hex movement, with legal destinations highlighted in gold and refreshed after each move. Its tabletop layout keeps the board central and the hand and card piles in a bottom tray; the market and Reserve open in a drawer. At turn end, players choose individually which unused cards to keep or discard, then draw back to four. The draw deck uses the supplied card-back artwork.

Choose the v1 or v2 card artwork from the initial screen; each browser can use its own style. The start tile keeps its label centered and player tokens inside the hex, and the map scrolls horizontally to the El Dorado gate.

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
│   ├── artwork/ (named full-card artwork)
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
