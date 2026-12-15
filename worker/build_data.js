// Prépare les données du bot pour Cloudflare Workers : un petit fichier par perso (frame data + guide)
// et un fichier « core » (jeux, archétypes, lexique, tier lists, roster).
// Servis par GitHub Pages (…/worker/data/), le Worker ne télécharge que ce dont il a besoin.
//   node worker/build_data.js        (après node bot/export_data.js)
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const rd = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const site = rd("bot/site_data.json"), roster = rd("data/roster.json");
const out = path.join(__dirname, "data", "c");
fs.rmSync(path.join(__dirname, "data"), { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] != null).map(k => [k, o[k]]));
let total = 0, biggest = 0;
for (const g of "musgt") {
  const fd = rd(`data/fd-${g}.json`), gd = rd(`data/guide-${g}.json`);
  for (const c of roster.filter(c => c.g === g)) {
    const f = fd[c.id] || {}, gu = gd[c.id] || {};
    const vid = gu.vid || {};
    const doc = {
      stats: f.stats || [], moves: f.moves || [],
      guide: {
        ...pick(gu, ["page", "wiki", "pick", "avoid", "combos", "combosPage"]),
        vid: { tuto: (vid.tuto || []).slice(0, 3), combo: (vid.combo || []).slice(0, 3), show: (vid.show || []).slice(0, 3) },
        pl: (gu.pl || []).slice(0, 8).map(p => pick(p, ["n", "cc", "fr"])),
      },
    };
    const s = JSON.stringify(doc);
    fs.writeFileSync(path.join(out, `${c.id}.json`), s);
    total += s.length; biggest = Math.max(biggest, s.length);
  }
}
const core = { GAMES: site.GAMES, COLS: site.COLS, A: site.A, LEX: site.LEX, GDESC: site.GDESC, TIERLIST: site.TIERLIST, ROSTER: roster };
fs.writeFileSync(path.join(__dirname, "data", "core.json"), JSON.stringify(core));
console.log(`${roster.length} persos, ${(total / 1e6).toFixed(1)} Mo au total, le plus gros ${(biggest / 1e3).toFixed(0)} Ko ; core.json ${(JSON.stringify(core).length / 1e3).toFixed(0)} Ko`);
