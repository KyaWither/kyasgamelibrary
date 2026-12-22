// Builds sale.json for market.html: today's Steam prices and posters for the games in picks.json,
// plus everything on Kya's Steam wishlist. Needs no key. Runs once a day on GitHub.
import { readFile, writeFile } from 'node:fs/promises';

const STEAM_ID = '76561198061605981';
const at = (f) => new URL('./' + f, import.meta.url);
const read = async (f, d) => { try { return JSON.parse(await readFile(at(f), 'utf8')); } catch (e) { if (d !== undefined) return d; throw e; } };
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`Steam answered ${r.status}`); return r.json(); };

const picks = await read('picks.json'), lib = await read('library.json'), old = await read('sale.json', { games: [] });
const had = new Map(old.games.filter((g) => !g.kind).map((g) => [g.id, g]));
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const ownIds = new Set(lib.games.map((g) => Number(g.id))), ownNames = new Set(lib.games.map((g) => plain(g.name)));

let wish = null;
try { wish = (await get(`https://api.steampowered.com/IWishlistService/GetWishlist/v1?steamid=${STEAM_ID}`)).response?.items ?? null; } catch { /* use yesterday's */ }
if (!wish?.length) wish = old.games.filter((g) => g.wish).map((g) => ({ appid: g.id, date_added: g.wish }));
const wished = new Map(wish.map((w) => [w.appid, w.date_added || 1]));

const list = new Map();
const packs = [];
for (const s of picks.sections) for (const g of s.games) g.id ? list.set(g.id, { ...g, in: s.id }) : packs.push({ ...g, in: s.id });
for (const id of wished.keys()) if (!list.has(id)) list.set(id, { id, in: 'wish', ...(picks.wishlist[id] ?? {}) });

const found = new Map(), ids = [...list.keys()];
for (let i = 0; i < ids.length; i += 40) {
  const ask = { ids: ids.slice(i, i + 40).map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_assets: true, include_reviews: true, include_release: true, include_all_purchase_options: true } };
  const r = await get(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify(ask))}`);
  for (const s of r.response?.store_items ?? []) if (s.success === 1) found.set(s.appid, s);
}
if (found.size < ids.length / 2) { console.log('Steam sent back too little, so yesterday\'s prices stay.'); process.exit(0); }

const now = Math.floor(Date.now() / 1000), games = [];
for (const p of list.values()) {
  const s = found.get(p.id); if (!s) continue;
  const name = s.name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
  if (ownIds.has(p.id) || ownNames.has(plain(name))) continue; // bought, or shared by family
  // the game by itself, never a bundle
  const one = (x) => x?.packageid && x.final_price_in_cents, o = one(s.best_purchase_option) ? s.best_purchase_option : (s.purchase_options ?? []).find(one);
  const a = s.assets ?? {}, pic = a.library_capsule ?? a.library_capsule_2x ?? a.header, was = had.get(p.id);
  const price = o ? o.final_price_in_cents / 100 : null, off = o?.discount_pct ?? 0;
  const g = { id: p.id, name, in: p.in, price, full: o?.original_price_in_cents ? o.original_price_in_cents / 100 : price, off };
  if (p.why) g.why = p.why;
  if (p.max) g.max = p.max;
  const low = Math.min(p.low ?? Infinity, was?.low ?? Infinity);
  if (Number.isFinite(low)) g.low = price ? Math.min(low, price) : low; // only when a real low is known
  const ends = off ? (o.active_discounts ?? []).map((d) => d.discount_end_date).filter(Boolean).sort()[0] : 0;
  if (ends) g.ends = ends;
  if (wished.has(p.id)) g.wish = wished.get(p.id);
  if (s.is_coming_soon) g.soon = s.release?.custom_release_date_message || s.release?.steam_release_date || 1;
  const score = s.reviews?.summary_filtered?.percent_positive; if (score) g.score = score;
  if (pic) g.pic = `https://shared.fastly.steamstatic.com/store_item_assets/${a.asset_url_format.replace('${FILENAME}', pic)}`;
  games.push(g);
}

// ---------- bundles: one price for a set of games ----------
const art = (s) => { const a = s?.assets ?? {}, f = a.library_capsule ?? a.header; return f ? `https://shared.fastly.steamstatic.com/store_item_assets/${a.asset_url_format.replace('${FILENAME}', f)}` : null; };
const clean = (n) => n.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
const ask = async (ids, data_request) => (await get(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify({ ids, context: { language: 'english', country_code: 'US' }, data_request }))}`)).response?.store_items ?? [];
try {
  for (const p of packs) {
    const key = p.bundle ? { bundleid: p.bundle } : { packageid: p.package };
    const [s] = await ask([key], { include_all_purchase_options: true, include_included_items: true });
    const o = s?.best_purchase_option, apps = (s?.included_items?.included_apps ?? []).filter((a) => !a.type && a.visible !== false);
    if (!o?.final_price_in_cents || apps.length < 2) { console.log(`No price for ${JSON.stringify(key)}`); continue; }
    const have = apps.filter((a) => ownIds.has(a.appid) || ownNames.has(plain(clean(a.name))));
    if (have.length === apps.length) continue; // already has all of it
    const price = o.final_price_in_cents / 100, full = Number(o.original_price_in_cents ?? o.price_before_bundle_discount ?? o.final_price_in_cents) / 100;
    const g = { id: p.bundle ?? p.package, kind: p.bundle ? 'bundle' : 'sub', name: p.name ?? clean(s.name), in: p.in, price, full, off: Math.max(0, Math.round((1 - price / full) * 100)), why: p.why, games: apps.map((a) => clean(a.name)) };
    if (have.length) g.have = have.map((a) => clean(a.name));
    const ends = [o, ...apps.map((a) => a.best_purchase_option)].flatMap((x) => x?.active_discounts ?? []).map((d) => d.discount_end_date).filter(Boolean).sort()[0];
    if (ends && g.off) g.ends = ends;
    const covers = await ask(apps.slice(0, 12).map((a) => ({ appid: a.appid })), { include_assets: true }), by = new Map(covers.map((c) => [c.appid, art(c)]));
    g.pics = apps.map((a) => by.get(a.appid)).filter(Boolean).slice(0, 4);
    games.push(g);
  }
} catch (e) { console.log(`Bundles did not update: ${e.message}`); games.push(...old.games.filter((g) => g.kind)); }
const order = new Map(picks.sections.flatMap((s) => s.games).map((g, i) => [g.id ?? `x${g.bundle ?? g.package}`, i]));
games.sort((a, b) => (order.get(a.kind ? `x${a.id}` : a.id) ?? 1e6) - (order.get(b.kind ? `x${b.id}` : b.id) ?? 1e6));

const out = { checked: now, sections: picks.sections.map(({ id, name }) => ({ id, name })), games };
await writeFile(at('sale.json'), JSON.stringify(out).replaceAll('},{', '},\n{') + '\n');
console.log(`Saved ${games.length} games, ${games.filter((g) => g.off).length} on sale.`);
