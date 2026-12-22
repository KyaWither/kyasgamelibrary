# Kya's Game Library

Every game I own on Steam and Epic: a ball pit, a dice tray, a bookcase and an index.

**Live site:** https://kyawither.github.io/kyasgamelibrary/

| File | What it does |
| --- | --- |
| `index.html` | The whole site |
| `library.json` | The games |
| `update.mjs` | Gets hours and new games from Steam |
| `.github/workflows/site.yml` | Runs the update every morning and publishes the site |

## Daily updates

Steam updates need a repository secret named `STEAM_API_KEY`. Get a key at https://steamcommunity.com/dev/apikey. Never put the key in a file.

To update right away: **Actions → Update and publish → Run workflow**.

Epic has no public way to read a library, so Epic games are added to `library.json` by hand.

## The sale page

`market.html` hangs game posters with today's Steam prices. `sale.mjs` refreshes `sale.json` every morning from `picks.json` (the hand-picked games) plus the public Steam wishlist. Games already in the library drop off by themselves. `market.html?wall=slop` shows only the friend slop wall.
