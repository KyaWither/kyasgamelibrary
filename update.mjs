// Refreshes library.json from Steam: hours, last played, and any new games.
// Runs once a day on GitHub (see .github/workflows/site.yml).
import { readFile, writeFile } from 'node:fs/promises';

const KEY = process.env.STEAM_API_KEY;
const STEAM_ID = '76561198061605981';
const FILE = new URL('./library.json', import.meta.url);

// playtests, betas, test servers and apps that aren't games
const SKIP = new Set([2075730, 2076040, 2074930, 596350, 2493100, 431960, 3432970, 362300, 1083500, 439700, 1600360]);
// second entries of the same game: their hours get added to the main one
const FOLD = {"202990": 202970, "212910": 202970, "1449560": 412020, "387290": 261570, "2149010": 424840};

if (!KEY) { console.log('No STEAM_API_KEY secret yet, so there is nothing to update.'); process.exit(0); }

const getJson = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Steam answered ${r.status}`); // never print the url, it holds the key
  return r.json();
};

const q = new URLSearchParams({ key: KEY, steamid: STEAM_ID, include_appinfo: '1', include_played_free_games: '1', format: 'json' });
const owned = (await getJson(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${q}`)).response?.games ?? [];
if (!owned.length) { console.log('Steam sent back no games. Is "Game details" still public? Leaving the library as it is.'); process.exit(0); }

const lib = JSON.parse(await readFile(FILE, 'utf8'));
const byId = new Map(lib.games.map((g) => [String(g.id), g]));
const now = Math.floor(Date.now() / 1000);
const minutes = new Map(), last = new Map(), fresh = [];

for (const o of owned) {
  if (SKIP.has(o.appid)) continue;
  const id = String(FOLD[o.appid] ?? o.appid);
  minutes.set(id, (minutes.get(id) ?? 0) + (o.playtime_forever ?? 0) + (o.playtime_disconnected ?? 0));
  last.set(id, Math.max(last.get(id) ?? 0, o.rtime_last_played ?? 0));
  if (!byId.has(id)) fresh.push(o);
}

let changed = 0;
for (const [id, m] of minutes) {
  const g = byId.get(id);
  if (!g || g.hq) continue; // hq = hours are counted under Call of Duty
  const steam = Math.max(g.emin ? g.smin : g.min ?? 0, m); // hours only ever go up
  const total = steam + (g.emin ?? 0);
  if (g.emin) g.smin = steam;
  if (total !== g.min) { g.min = total; changed++; }
  if ((last.get(id) ?? 0) > (g.last ?? 0)) { g.last = last.get(id); changed++; }
}

// ---------- new games ----------
const hex = (c) => '#' + c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const lum = (c) => c.reduce((s, x, i) => { const v = x / 255; return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const chroma = (c) => (Math.max(...c) - Math.min(...c)) / 255;
const CREAM = [255, 246, 230], INK = [38, 30, 44], PLAIN = ['#3d5a80', '#e0a458', '#fff6e6'];

async function coverColors(url) {
  try {
    const { default: sharp } = await import('sharp');
    const r = await fetch(url);
    if (!r.ok) return PLAIN;
    const px = await sharp(Buffer.from(await r.arrayBuffer())).resize(30, 42, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
    const P = []; for (let i = 0; i + 2 < px.length; i += 3) P.push([px[i], px[i + 1], px[i + 2]]);
    let C = [0, 1, 2, 3, 4, 5, 6].map((i) => [...P[(i * 181 + 40) % P.length]]), n = [];
    for (let t = 0; t < 9; t++) {
      const s = C.map(() => [0, 0, 0, 0]);
      for (const p of P) {
        let b = 0, e = Infinity;
        C.forEach((c, i) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < e) { e = d; b = i; } });
        s[b][0] += p[0]; s[b][1] += p[1]; s[b][2] += p[2]; s[b][3]++;
      }
      C = s.map((v, i) => (v[3] ? [v[0] / v[3], v[1] / v[3], v[2] / v[3]] : C[i])); n = s.map((v) => v[3]);
    }
    const K = C.map((c, i) => ({ c, n: n[i] })).filter((k) => k.n)
      .sort((a, b) => b.n * (0.22 + chroma(b.c)) * (lum(b.c) < 0.012 ? 0.35 : 1) - a.n * (0.22 + chroma(a.c)) * (lum(a.c) < 0.012 ? 0.35 : 1));
    const main = K[0].c.map((x) => Math.max(38, x));
    const far = (c) => c.reduce((s, x, i) => s + Math.abs(x - main[i]), 0);
    const accent = [...K].sort((a, b) => Math.sqrt(b.n) * far(b.c) - Math.sqrt(a.n) * far(a.c))[0].c;
    const best = [...K].sort((a, b) => contrast(b.c, main) - contrast(a.c, main))[0].c;
    const text = contrast(best, main) >= 4.6 ? best : contrast(CREAM, main) >= contrast(INK, main) ? CREAM : INK;
    return [hex(main), hex(accent), hex(text)];
  } catch { return PLAIN; }
}

for (const o of fresh) {
  const ask = { ids: [{ appid: o.appid }], context: { language: 'english', country_code: 'US' }, data_request: { include_basic_info: true, include_reviews: true, include_assets: true } };
  const s = (await getJson(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify(ask))}`).catch(() => null))?.response?.store_items?.[0];
  if (!s || (s.type ?? 0) !== 0) { console.log(`Skipped ${o.name}: not a game, or not on the store.`); continue; }
  const c = new Set(s.categories?.supported_player_categoryids ?? []), any = (...l) => l.some((x) => c.has(x)), a = s.assets ?? {}, pic = a.library_capsule ?? a.header;
  lib.games.push({
    id: o.appid, name: (o.name ?? s.name).replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim(),
    min: minutes.get(String(o.appid)) ?? 0, last: o.rtime_last_played ?? 0, shared: false, free: !!s.is_free,
    solo: c.has(2), friends: any(1, 9, 38, 36, 24, 39, 49, 20, 37, 47, 48), coop: any(9, 38, 39, 48),
    score: s.reviews?.summary_filtered?.percent_positive ?? null, on: ['steam'], got: now,
    c: pic ? await coverColors(`https://shared.fastly.steamstatic.com/store_item_assets/${a.asset_url_format.replace('${FILENAME}', pic)}`) : PLAIN,
  });
  changed++; console.log(`New game: ${o.name}`);
}

for (const g of lib.games) { // the "new" tag lasts two weeks
  const isNew = !!g.got && now - g.got < 14 * 86400;
  if (isNew !== !!g.isNew) { if (isNew) g.isNew = true; else delete g.isNew; changed++; }
}

if (!changed) { console.log('Nothing new today.'); process.exit(0); }
lib.updated = now;
await writeFile(FILE, JSON.stringify(lib, null, 0).replaceAll('},{', '},\n{') + '\n');
console.log(`Saved ${changed} change${changed === 1 ? '' : 's'}, ${lib.games.length} games in total.`);
