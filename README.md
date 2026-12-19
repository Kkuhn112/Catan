# Hexhaven

A browser board game of island settlement, trading and building for 2–4 players. Play online with friends on their own devices, against computer opponents, or pass one device around. You can mix all three.

![Hexhaven game screen](assets/screenshot.jpg)

**Play:** https://kkuhn112.github.io/Catan/ (after GitHub Pages is enabled, see below)

## Features

- **Complete rules:** snake-order setup from a randomly drawn first player, dice production, the bandit on a 7 (discarding half above 7 cards, then moving the bandit and stealing), roads, settlements and cities with the distance rule, piece limits (15 / 5 / 4), a 19-card bank with shortage rules, 4:1 bank trades, 3:1 and 2:1 harbors, player-to-player trading (including gifts: offer cards and ask for nothing back), all five development cards, Longest Road and Largest Army, and victory at 10 points on your own turn.
- **Large island for 5–6 players:** 30 tiles, 11 harbors, a bigger bank and development deck, and a special building phase after each turn in which every other player may build or buy a card.
- **Lakes mode:** inland lakes replace the deserts. They produce nothing, and every corner on a lake shore has a jetty that trades any resource at 3:1.
- **Random first player:** a random draw decides who places first, and play goes round the table from them.
- **Maps:** the classic hexagonal island or a randomly grown island shape. Tiles and numbers can use the standard layout or be shuffled. Shuffled maps never put the 6s and 8s next to each other, and every map comes from a seed you can share to replay it.
- **Computer opponents** that plan settlement spots, build toward them, trade with the bank, harbors and each other, play development cards and target the leader with the bandit.
- **Online multiplayer:** one player hosts a room and shares a five-letter code or an invite link. Friends join from their own computer or phone, and empty seats can go to computer players. See [Online play](#online-play).
- **Hot-seat play:** with several humans on one device, a handoff screen hides each hand until its owner takes the device, including for discards on someone else's turn.
- **Turn timer (optional):** 60 seconds, 90 seconds or 2 minutes a turn. When time runs out, the game finishes the turn for that player: it places setup pieces, rolls, discards, moves the bandit, then ends the turn. Players get at least 20 seconds to discard after a 7.
- **Board feel:** three-quarter-view settlements and cities in each player's colour, roads that draw out from your network, buildings that drop into place, soft wooden placement sounds, and a harbor bell with a rising horn call when your turn begins. All sounds are generated in the browser. The speaker button in the top bar mutes them.
- **Duels:** once a turn, after rolling, the **Duel** button in the trade window starts a 15-second first-person pistol fight with another player, played as board-game pawns in a small yard with a crate in the middle. The pistol is slow: three body shots or one headshot wins, and the winner takes one random resource card from the loser. A draw changes nothing. Everyone else in an online game watches live. Against a computer, or a player who is offline, you face a bot. Mouse sensitivity defaults to 0.40 (the scale most shooters use) and can be changed with <kbd>[</kbd> <kbd>]</kbd> during a duel or in the menu. The duel is drawn with a small WebGL renderer (`js/duel.js`), with no libraries.
- **Development card swap:** from the trade window, two players can swap development cards blind. The swap follows a fixed path: the active player proposes, the other player accepts, then the proposer confirms. Both players must hold at least one development card, and one random card moves each way; nobody chooses which. A card received this way cannot be played until your next turn.
- **Island seas (2–4 players):** a sea-exploration mode built on the published rules of the classic sea expansion's "new shores" scenario. A main island where everyone starts, small islands, gold fields that pay a resource of your choice, ships (Lumber + Wool, 15 each) that sail along coasts and can be moved from the open end of a route once a turn, a pirate that blocks ships and steals from them, Longest Trade Route counting roads and ships together, 2 bonus points for each new island you settle, and a 14-point target.
- **Zoom and pan:** scroll over the map to zoom in on the spot under the pointer (up to 4×). Hold the scroll wheel and drag to move around; once zoomed in, a left-button drag pans too, and a short click still places pieces. On touch screens, pinch to zoom. The map's corner has − / + / Fit buttons, and <kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd> do the same from the keyboard. The board stays sharp at any zoom because only the SVG viewBox changes.
- **Autosave:** the game is saved in the browser after every move, so you can close the tab and resume.
- Runs from static files. No build step, server or dependencies.

Keyboard: <kbd>E</kbd> end turn (or finish building between turns) · <kbd>Esc</kbd> cancel · <kbd>+</kbd> <kbd>−</kbd> zoom · <kbd>0</kbd> fit the board. Roll with the dice button; R is left alone because it sits next to the browser’s reload shortcut.

## Online play

1. The host opens the game, chooses **Online → Create room**, sets the map, and sends friends the room code or the **Copy invite link** link.
2. Friends open the link (or choose **Online → Join a game** and type the code), enter a name, and appear in the host's lobby.
3. The host can add computer players to empty seats and starts the game when everyone is in.

How it works: browsers connect directly to each other over WebRTC using [PeerJS](https://peerjs.com). The free public PeerJS service only introduces the browsers to each other; it can also relay traffic when a strict firewall blocks a direct connection. The host's browser runs the game and checks every move against the rules. Each player's browser only receives its own hand and development cards. Opponents' cards and the deck order never leave the host.

- **The host should keep the tab open.** If the host reloads, the room reopens with the same code and players reconnect automatically.
- **Players who drop out** can open the invite link again in the same browser tab to get their seat back. They can also rejoin from another device by using the same name. Meanwhile, the host can let a computer play for them.
- Online play needs internet access to `0.peerjs.com`. Some corporate networks and VPNs block WebRTC entirely.

## Publishing on GitHub Pages

1. On GitHub, open **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push to `main` (or run the *Test and deploy* workflow by hand). The workflow runs the tests and publishes the site to `https://<user>.github.io/<repo>/`.

## Running locally

The game uses ES modules, so it has to be served over HTTP rather than opened as a file:

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

## Tests

```sh
npm test
```

The tests use Node's built-in test runner (Node 18+). They check board generation (tile and number counts, harbor placement, 6/8 spacing, connected islands, reproducible seeds), the individual rules, trade offers, what each online player is allowed to see, and dozens of complete computer-vs-computer games for rule violations and resource conservation.

To try online play without internet access, run a local PeerJS server (`npx peer --port 9000`) and open the game with `?broker=localhost:9000` in every window. Only `localhost` and `127.0.0.1` are accepted for this option.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Page shell |
| `css/styles.css` | All styling, including responsive layouts |
| `js/constants.js` | Resources, costs, deck and piece counts |
| `js/board.js` | Hex geometry, island shapes, sea maps, tile/number/harbor placement |
| `js/game.js` | Rules engine: one JSON-serializable state object and validated actions |
| `js/ai.js` | Computer players |
| `js/render.js` | SVG board renderer |
| `js/view.js` | Board zoom and pan (wheel, middle-button drag, pinch, buttons, keys) |
| `js/icons.js` | Resource and UI icons |
| `js/sound.js` | Synthesized sounds (Web Audio, no audio files) |
| `js/duel.js` | The duel: first-person pistol fight drawn with plain WebGL |
| `js/main.js` | Screens, dialogs, input, turn flow and the online host/client protocol |
| `js/net.js` | Peer-to-peer connections (rooms, joining, reconnecting) |
| `js/vendor/peerjs.min.js` | PeerJS 1.5.4 (MIT), bundled so the game needs no CDN |
| `tests/` | Rule and simulation tests |

Hexhaven is an original implementation of the hex-tile settle-and-trade genre. All artwork and code in this repository were made for it.
