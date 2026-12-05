# Hexhaven

A browser board game of island settlement, trading and building for 2–4 players. Play against computer opponents, pass one device around for hot-seat play, or mix both.

![Hexhaven game screen](assets/screenshot.jpg)

**Play:** https://kkuhn112.github.io/Catan/ (after GitHub Pages is enabled, see below)

## Features

- **Complete rules:** snake-order setup, dice production, the bandit on a 7 (discarding half above 7 cards, then moving the bandit and stealing), roads, settlements and cities with the distance rule, piece limits (15 / 5 / 4), a 19-card bank with shortage rules, 4:1 bank trades, 3:1 and 2:1 harbors, player-to-player trading, all five development cards, Longest Road and Largest Army, and victory at 10 points on your own turn.
- **Maps:** the classic hexagonal island or a randomly grown island shape. Tiles and numbers can use the standard layout or be shuffled. Shuffled maps never put the 6s and 8s next to each other, and every map comes from a seed you can share to replay it.
- **Computer opponents** that plan settlement spots, build toward them, trade with the bank, harbors and each other, play development cards and target the leader with the bandit.
- **Hot-seat play:** with several humans, a handoff screen hides each hand until its owner takes the device, including for discards on someone else's turn.
- **Autosave:** the game is saved in the browser after every move, so you can close the tab and resume.
- Runs from static files. No build step, server or dependencies.

Keyboard: <kbd>R</kbd> roll · <kbd>E</kbd> end turn · <kbd>Esc</kbd> cancel.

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

The tests use Node's built-in test runner (Node 18+). They check board generation (tile and number counts, harbor placement, 6/8 spacing, connected islands, reproducible seeds), the individual rules, and hundreds of complete computer-vs-computer games for rule violations and resource conservation.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Page shell |
| `css/styles.css` | All styling, including responsive layouts |
| `js/constants.js` | Resources, costs, deck and piece counts |
| `js/board.js` | Hex geometry, island shapes, tile/number/harbor placement |
| `js/game.js` | Rules engine: one JSON-serializable state object and validated actions |
| `js/ai.js` | Computer players |
| `js/render.js` | SVG board renderer |
| `js/icons.js` | Resource and UI icons |
| `js/main.js` | Screens, dialogs, input and turn flow |
| `tests/` | Rule and simulation tests |

Hexhaven is an original implementation of the hex-tile settle-and-trade genre. All artwork and code in this repository were made for it.
