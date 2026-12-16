/* Amano — bot Discord d'Archétypes de Combat, version Cloudflare Workers (gratuit, sans serveur).
 *
 * Commande : /amano question:<ta question>. Réponses tirées des données du site, avec la voix d'Amano
 * (idol des jeux de combat), liens vers les fiches et menus de choix réservés à l'auteur de la question.
 *
 * Variables du Worker (Settings → Variables and Secrets) :
 *   DISCORD_PUBLIC_KEY   clé publique de l'application Discord (General Information → Public Key)
 *   DISCORD_APP_ID       Application ID (General Information)
 *   DATA_URL (facultatif) dossier des données, par défaut la version GitHub Pages
 *   SITE_URL (facultatif) adresse du site, par défaut la version GitHub Pages
 *   DISCORD_TOKEN        (secret) jeton du bot, seulement pour enregistrer la commande : ouvre /setup une fois
 * Liaison KV facultative AMANO_CTX : mémoire de conversation (« et son 2MK ? »).
 * Liaison Durable Object facultative GATEWAY (classe AmanoGateway) + cron « * * * * * » : Amano apparaît en ligne
 *   et réagit au mot « Amano » dans les messages (Message Content Intent à activer ; AMANO_WORD_TRIGGER=0 pour couper).
 * Ce fichier est autonome : il se colle tel quel dans l'éditeur de Cloudflare.
 */

const DEFAULT_SITE = "https://saucestar.github.io/archetypes-de-combat/";

// ======================================================================= outils texte
const norm = s => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x00-\x7f]/g, "")
  .toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
const squash = s => norm(s).replace(/ /g, "");
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseRe = p => new RegExp(`(?<![a-z0-9])${esc(p)}(?![a-z0-9])`, "g");
const hasPhrase = (text, p) => !!p && phraseRe(p).test(text);
const words = q => q.split(" ").filter(Boolean);
const pairs = ws => ws.slice(0, -1).map((w, i) => [w, ws[i + 1]]);
const pickRand = a => a[Math.floor(Math.random() * a.length)];

// difflib.SequenceMatcher(None, a, b).ratio() et get_close_matches, comme en Python
function matchingChars(a, b) {
  let total = 0;
  const rec = (alo, ahi, blo, bhi) => {
    let besti = alo, bestj = blo, bestk = 0, j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const n = new Map();
      for (let j = blo; j < bhi; j++) if (a[i] === b[j]) {
        const k = (j2len.get(j - 1) || 0) + 1; n.set(j, k);
        if (k > bestk) { besti = i - k + 1; bestj = j - k + 1; bestk = k; }
      }
      j2len = n;
    }
    if (bestk) {
      total += bestk;
      if (alo < besti && blo < bestj) rec(alo, besti, blo, bestj);
      if (besti + bestk < ahi && bestj + bestk < bhi) rec(besti + bestk, ahi, bestj + bestk, bhi);
    }
  };
  rec(0, a.length, 0, b.length);
  return total;
}
const ratio = (a, b) => (a.length + b.length) ? 2 * matchingChars(a, b) / (a.length + b.length) : 1;
function closeMatches(w, poss, n, cutoff) {
  const res = [];
  for (const x of poss) { const r = ratio(x, w); if (r >= cutoff) res.push([r, x]); }
  res.sort((p, q) => q[0] - p[0] || (q[1] > p[1] ? 1 : q[1] < p[1] ? -1 : 0));
  return res.slice(0, n).map(p => p[1]);
}

// ======================================================================= données
let CORE = null, BRAIN = null;
const CHARS = new Map();

async function getJSON(url) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (cache) { const hit = await cache.match(url); if (hit) return hit.json(); }
  const r = await fetch(url, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) throw new Error(`données indisponibles (${r.status}) : ${url}`);
  const txt = await r.text();
  if (cache) await cache.put(url, new Response(txt, { headers: { "content-type": "application/json", "cache-control": "max-age=3600" } }));
  return JSON.parse(txt);
}

async function loadCore(base) {
  if (!CORE) { CORE = await getJSON(base + "core.json"); BRAIN = buildBrain(CORE); }
  return BRAIN;
}
async function loadChar(base, id) {
  if (!CHARS.has(id)) CHARS.set(id, await getJSON(base + `c/${id}.json`));
  return CHARS.get(id);
}

const GAME_ALIASES = {
  m: ["melee", "ssbm", "smash melee", "smash bros melee", "super smash bros melee"],
  u: ["ultimate", "ssbu", "smash ultimate", "smash ult", "smash bros ultimate", "smash u"],
  s: ["sf6", "sf 6", "street fighter 6", "street fighter", "street"],
  g: ["strive", "ggst", "guilty gear", "guilty gear strive", "guilty", "gg"],
  t: ["tekken 8", "tekken8", "t8", "tekken"],
};
const GAME_NAMES = { m: "Smash Melee", u: "Smash Ultimate", s: "Street Fighter 6", g: "Guilty Gear Strive", t: "Tekken 8" };
const ORDER = ["m", "u", "s", "g", "t"];
const NICK = {
  jigglypuff: ["puff", "jiggs", "rondoudou"], captainfalcon: ["falcon", "cf", "capitaine falcon"],
  iceclimbers: ["ics", "ice climbers", "ice climber"], mrgamewatch: ["gnw", "g&w", "game and watch", "mr game and watch"],
  mrgameandwatch: ["gnw", "g&w", "game and watch", "mr game and watch"], donkeykong: ["dk", "donkey kong"],
  younglink: ["yl", "ylink", "young link", "link enfant"], drmario: ["doc", "drm", "dr mario", "docteur mario"],
  zerosuitsamus: ["zss", "samus sans armure"], kingdedede: ["dedede", "ddd", "roi dadidou"], kingkrool: ["k rool", "krool"],
  bayonetta: ["bayo"], minmin: ["min min"], rosalinaandluma: ["rosalina", "harmonie"], pacman: ["pac man", "pac-man"],
  ptcharizard: ["pt", "dresseur pokemon", "pokemon trainer"], banjoandkazooie: ["banjo"],
  nagoriyuki: ["nago"], potemkin: ["pot", "potemkin"], ramlethalvalentine: ["ram", "ramlethal"], giovanna: ["gio"],
  happychaos: ["hc", "happy chaos"], goldlewisdickinson: ["goldlewis", "gl"], kykiske: ["ky"], solbadguy: ["sol"],
  queendizzy: ["dizzy"], ino: ["i no", "i-no"], chippzanuff: ["chipp"], milliarage: ["millia"], anjimito: ["anji"],
  leowhitefang: ["leo"], elpheltvalentine: ["elphelt"], jamkuradoberi: ["jam"], sinkiske: ["sin"], asukar: ["asuka"],
  axllow: ["axl"], jacko: ["jack o", "jack-o"], bridget: ["bridget"],
  deejay: ["dj", "dee jay"], chunli: ["chun", "chun li"], ehonda: ["honda", "e honda"], mbison: ["bison", "dictator"],
  zangief: ["gief"], dhalsim: ["sim"], jp: ["jp"], cviper: ["viper", "c viper"],
  deviljin: ["dvj", "devil jin"], armorking: ["ak", "armor king"], kunimitsu: ["kuni"], dragunov: ["drag"],
  fahkumram: ["fahk"], miaryzo: ["mary", "miary zo"], rogerjr: ["roger"], ganondorf: ["ganon"],
  miiswordfighter: ["epeiste mii", "mii epeiste"], miibrawler: ["bagarreur mii", "mii bagarreur"], miigunner: ["tireur mii", "mii tireur"],
};
const STOP = new Set(norm(`amano trouve trouver donne donner montre montrer moi la le les de des du un une sur dans pour avec et ou
quel quelle quels quelles est c ce cet cette qui que quoi comment frame data framedata stp svp sil te plait please the of in
perso personnage character fiche infos info jeu sur contre vs il elle a au aux en se son sa ses mon ma mes ton ta tes
jouer joue joues joueur joueurs perdu sais pas quoi meilleur meilleurs persos main mains guide combo combos tier list liste
conseil conseils aide aider bon bonne fort forte nul nulle debut debutant commencer comment pourquoi quand jsuis suis veux
faut faire mieux plus moins rapide rapides coup coups par pour sans chez ici la-bas`).split(" "));
const SMASH_MOVES = {
  ftilt: ["f tilt", "forward tilt", "tilt avant"], utilt: ["up tilt", "u tilt", "tilt haut"],
  dtilt: ["down tilt", "d tilt", "tilt bas"], fsmash: ["forward smash", "f smash", "smash avant"],
  usmash: ["up smash", "u smash", "smash haut"], dsmash: ["down smash", "d smash", "smash bas"],
  nair: ["neutral air", "aerien neutre"], fair: ["forward air", "aerien avant"], bair: ["back air", "aerien arriere"],
  uair: ["up air", "aerien haut"], dair: ["down air", "aerien bas"], jab: ["jab", "jab 1"],
  dashattack: ["dash attack", "attaque course"], grab: ["grab", "chope", "saisie"],
  neutralb: ["neutral b", "special neutre", "b neutre"], sideb: ["side b", "special cote", "b cote"],
  upb: ["up b", "special haut", "b haut", "recovery"], downb: ["down b", "special bas", "b bas"],
};
const INTENTS = {
  frame: ["frame", "framedata", "startup", "on block", "onblock", "on hit", "frames", "active", "recovery", "degats", "hitbox", "donnees"],
  fast: ["plus rapide", "plus rapides", "fastest", "le plus vite", "coup rapide"],
  safe: ["safe", "punissable", "punishable", "unsafe", "punir", "punish", "risque", "safe en garde", "safe on block"],
  tier: ["tier", "tierlist", "tier list", "classement", "rang", "meilleur perso", "meilleurs persos", "top tier", "broken", "le plus fort", "les plus forts", "fort", "nul", "meilleur", "meilleurs", "meilleure", "meilleures"],
  guide: ["guide", "comment jouer", "gameplan", "conseil", "conseils", "apprendre", "strategie", "jouer"],
  combo: ["combo", "combos", "bnb", "bread and butter", "enchainement", "enchainements"],
  video: ["video", "videos", "tuto", "tutos", "tutoriel", "youtube", "vod", "regarder"],
  players: ["joueur", "joueurs", "pro", "pros", "top player", "top players", "qui joue", "mains"],
  stats: ["poids", "vitesse", "vitalite", "vie", "taille", "saut", "stats", "statistiques", "chute", "course", "marche", "dash"],
  similar: ["comme", "ressemble", "similaire", "similaires", "pareil", "equivalent", "si j aime", "proche de"],
  compare: ["vs", "contre", "versus", "ou", "entre", "compare", "comparer", "difference", "mieux que", "matchup", "mu"],
  beginner: ["debuter", "debutant", "debutants", "commencer", "quel perso", "quel personnage", "quoi jouer", "qui jouer", "premier perso", "noob", "nouveau", "facile", "simple"],
  define: ["c est quoi", "cest quoi", "definition", "definir", "veut dire", "signifie", "ca veut dire", "explique", "qu est ce", "quest ce", "kesako"],
  random: ["au hasard", "random", "aleatoire", "au pif", "tire un perso"],
  ironman: ["iron man", "ironman", "randomizer"],
  help: ["aide", "help", "que sais tu", "tu sais faire", "commandes", "comment ca marche", "qui es tu"],
  site: ["site", "lien", "url"],
};
const FOLLOW = new Set(["et", "son", "sa", "ses", "lui", "elle", "il", "aussi", "pareil", "meme"]);
const PUN = { s: 4, g: 5, t: 10, u: 5 };
const VS_TIPS = {
  poly: "Pas de grosse faiblesse : joue tes forces et punis ses projectiles et ses anti-airs ratés.",
  rush: "Reste calme en défense, repère ses coups punissables en garde et casse son rythme avec tes coups rapides ; ne lui laisse pas enchaîner.",
  zone: "Avance pas à pas sans sauter n'importe comment, apprends à passer ses projectiles : une fois collé, il souffre.",
  grap: "Reste à mi-distance, respecte sa portée de chope, punis ses approches ; collé à lui, saute ou recule quand il veut choper.",
  foot: "Ne lance pas de coups dans le vide à sa portée : c'est lui qui veut te punir. Casse la distance ou punis-le à ton tour.",
  heavy: "Il est lent : harcèle-le, punis ses gros coups ratés, mais méfie-toi, il gagne vite sur une seule ouverture.",
  set: "Ne le laisse pas poser ses pièges, reste agressif et évite de tomber : son point fort, c'est l'attaque sur ton relevé.",
  pup: "Frappe le perso quand son compagnon est loin et méfie-toi des attaques des deux côtés à la fois.",
  stance: "Repère quel mode ou quelle posture est active et ses ouvertures ; attends la fin d'un install avant de prendre des risques.",
};
const DIF = ["Très facile", "Facile", "Moyen", "Difficile", "Très difficile"];

// ======================================================================= moteur (port de bot/knowledge.py)
function buildBrain(core) {
  const B = { ...core, ARCH: Object.fromEntries(core.A.map(a => [a.id, a])), BYID: Object.fromEntries(core.ROSTER.map(c => [c.id, c])) };
  B.CHAR_KEYS = [];
  for (const c of core.ROSTER) {
    const slug = c.id.slice(2);
    const keys = new Set([norm(c.n), slug, ...(NICK[slug] || []).map(norm)]);
    for (const k of keys) if (k) B.CHAR_KEYS.push([k, c.id]);
  }
  B.ALL_KEYS = [...new Set(B.CHAR_KEYS.map(x => x[0]))].sort((a, b) => b.length - a.length);
  B.SQ_KEYS = B.ALL_KEYS.map(k => k.replace(/ /g, ""));
  // index BM25
  const stem = w => (w.length > 4 && "sx".includes(w.at(-1))) ? w.slice(0, -1) : w;
  B.toks = s => words(norm(s)).filter(w => !STOP.has(w) && w.length > 1).map(stem);
  B.DOCS = [];
  for (const c of core.ROSTER) B.DOCS.push(["char", c.id, B.toks(`${c.n} ${c.id.slice(2)} ${c.w} ${B.ARCH[c.a].fr} ${core.GAMES[c.g].n}`)]);
  for (const e of core.LEX) B.DOCS.push(["lex", e[0], B.toks(`${e[0]} ${e[0]} ${e[3] || ""} ${e[2]}`)]);
  for (const a of core.A) B.DOCS.push(["arch", a.id, B.toks(`${a.fr} ${a.fr} ${a.en} ${a.desc}`)]);
  B.DF = {};
  for (const [, , ws] of B.DOCS) for (const w of new Set(ws)) B.DF[w] = (B.DF[w] || 0) + 1;
  B.AVG = B.DOCS.reduce((s, d) => s + d[2].length, 0) / B.DOCS.length;
  return B;
}

const reply = (o = {}) => ({ title: "", text: "", fields: [], links: [], color: 0xF2C14E, thumb: null, choices: [], choicesPrompt: "", confident: true, char: null, ...o });
const choice = (label, query, description = "") => ({ label, query, description });

function intents(q) { return new Set(Object.entries(INTENTS).filter(([, al]) => al.some(a => hasPhrase(q, norm(a)))).map(([k]) => k)); }

function findGames(q) {
  const found = ORDER.filter(g => GAME_ALIASES[g].some(a => hasPhrase(q, norm(a))));
  if (found.includes("m") && found.includes("u") && !["ultimate", "ssbu", "smash ult", "smash u"].some(a => hasPhrase(q, a))) found.splice(found.indexOf("u"), 1);
  return found;
}

function findChars(B, q, games) {
  const spans = [];
  for (const [k, cid] of B.CHAR_KEYS) {
    if (games && games.length && !games.includes(cid[0])) continue;
    for (const m of q.matchAll(phraseRe(k))) spans.push([m.index, m.index + m[0].length, cid]);
  }
  const keep = spans.filter(x => !spans.some(o => o[0] <= x[0] && x[1] <= o[1] && (o[1] - o[0]) > (x[1] - x[0])));
  const first = {};
  for (const [a, , c] of keep) first[c] = Math.min(first[c] ?? 1e9, a);
  const hits = Object.keys(first).sort((x, y) => first[x] - first[y] || (x < y ? -1 : 1));
  if (!hits.length) {
    const ws = words(q).filter(w => !STOP.has(w) && w.length > 2);
    const grams = [...ws, ...pairs(ws).map(([a, b]) => a + b)];
    for (const w of grams) for (const k of closeMatches(w, B.SQ_KEYS, 3, 0.78))
      for (const [kk, cid] of B.CHAR_KEYS)
        if (kk.replace(/ /g, "") === k && (!games || !games.length || games.includes(cid[0])) && !hits.includes(cid)) hits.push(cid);
  }
  return hits.map(id => B.BYID[id]);
}

function moveKey(s) {
  const k = squash(s).replace(/[^a-z0-9]/g, "");
  for (const [canon, al] of Object.entries(SMASH_MOVES)) if (k === canon || al.some(a => squash(a) === k)) return canon;
  return k;
}

function findMoves(B, c, cd, q) {
  const moves = cd?.moves || [];
  if (!moves.length) return [];
  let raw = q;
  for (const [k, cid] of B.CHAR_KEYS) if (cid === c.id) raw = raw.replace(phraseRe(k), " ");
  for (const al of GAME_ALIASES[c.g]) raw = raw.replace(phraseRe(norm(al)), " ");
  const ws = words(raw).filter(w => !STOP.has(w));
  if (!ws.length) return [];
  const cands = new Set([...ws, ...pairs(ws).map(([a, b]) => a + b), ws.join("")].filter(w => w.length >= 2).map(moveKey));
  const scored = [];
  for (const row of moves) {
    let labels = [row[0], ...("sgt".includes(c.g) && row.length > 1 ? [row[1]] : [])];
    labels = [...labels, ...labels.filter(l => l && l.includes("(")).map(l => l.split("(")[0].trim())];
    let best = 0;
    for (const lab of labels) {
      const lk = moveKey(lab);
      for (const w of cands) {
        if (!w) continue;
        if (w === lk) best = Math.max(best, 1);
        else if (w.length >= 4 && (lk.split(" ").includes(w) || lk.startsWith(w))) best = Math.max(best, 0.85);
        else best = Math.max(best, ratio(w, lk) * 0.9);
      }
    }
    if (best >= 0.8) scored.push([best, row]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  if (!scored.length) return [];
  const top = scored[0][0];
  return scored.filter(([s]) => s >= top - 0.02).slice(0, 8).map(x => x[1]);
}

const moveLabel = (g, row) => ("sgt".includes(g) && row.length > 1 && row[1]) ? `${row[0]} · ${row[1]}` : row[0];
function moveFields(B, g, row) {
  const skip = "sgt".includes(g) ? [0, 1] : [0];
  return B.COLS[g].h.map((name, i) => [name, row[i]]).filter(([, v], i) => i < row.length && v !== "" && v != null && !skip.includes(i)).map(([n, v]) => [n, String(v)]);
}
const num = v => { const m = String(v ?? "").match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
function fastest(B, c, cd, n = 3) {
  const i = B.COLS[c.g].start;
  return (cd?.moves || []).filter(r => r.length > i && num(r[i]) !== null).sort((a, b) => num(a[i]) - num(b[i])).slice(0, n);
}
function safest(B, c, cd, n = 3) {
  const i = B.COLS[c.g].adv;
  if (i < 0) return [];
  return (cd?.moves || []).filter(r => r.length > i && num(r[i]) !== null).sort((a, b) => num(b[i]) - num(a[i])).slice(0, n);
}
function tierText(B, c) {
  const x = B.TIERLIST.c[c.id], src = B.TIERLIST.src[c.g];
  if (!src) return null;
  if (!x) return `Non classé dans la ${src[0]} (${src[1]}).`;
  const [t, r] = x, n = src[2];
  const head = t ? `Tier **${t}**, #${r} sur ${n}` : `#${r} sur ${n}` + (x.length > 3 ? ` (score ${x[2].toFixed(1)}, ${x[3]} votes)` : "");
  return `${head} — ${src[0]}, ${src[1]}.`;
}
const tierRank = (B, c) => (B.TIERLIST.c[c.id] || [null, 999])[1];
const byTier = B => (a, b) => tierRank(B, a) - tierRank(B, b);

function search(B, q, n = 8) {
  const qs = new Set(B.toks(q)), out = [];
  for (const [typ, key, ws] of B.DOCS) {
    if (!ws.length) continue;
    let s = 0;
    for (const w of qs) {
      const tf = ws.filter(x => x === w).length;
      if (tf) {
        const idf = Math.log(1 + (B.DOCS.length - B.DF[w] + 0.5) / (B.DF[w] + 0.5));
        s += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * ws.length / B.AVG));
      }
    }
    if (s > 0) out.push([s, typ, key]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, n);
}

function findLex(B, q, fuzzy = false) {
  const hits = [];
  for (const e of B.LEX) {
    const names = [e[0], ...String(e[3] || "").split(",").map(x => x.trim()).filter(Boolean)];
    for (const n of names) {
      const nn = norm(n);
      if (nn.length >= 2 && !STOP.has(nn) && hasPhrase(q, nn)) { hits.push([nn.length, e]); break; }
    }
  }
  if (!hits.length && fuzzy) {
    const ws = words(q).filter(w => !STOP.has(w) && w.length > 3);
    const grams = [...ws, ...pairs(ws).map(([a, b]) => a + " " + b)];
    for (const e of B.LEX) for (const g of grams) if (ratio(g, norm(e[0])) >= 0.84) { hits.push([e[0].length - 1, e]); break; }
  }
  hits.sort((a, b) => b[0] - a[0]);
  return hits.map(h => h[1]);
}

function findArch(B, q) {
  return B.A.filter(a => {
    const names = [a.fr, a.en, a.id, ...a.fr.split("/"), ...a.en.replace(/·/g, "/").split("/")];
    return names.some(n => norm(n).length > 2 && (hasPhrase(q, norm(n)) || hasPhrase(q, norm(n) + "s")));
  });
}

function lexReply(e) {
  const r = reply({ title: e[0], text: e[2], color: 0x38C7FF, links: [["Lexique complet", "#lexique"]] });
  if (e[3]) r.fields.push(["Aussi appelé", String(e[3])]);
  if (e[4]?.length) {
    r.fields.push(["Voir aussi", e[4].slice(0, 6).join(", ")]);
    r.choices = e[4].slice(0, 8).map(t => choice(`C'est quoi : ${t}`.slice(0, 100), `c'est quoi ${t}`));
    r.choicesPrompt = "Voir une notion liée";
  }
  return r;
}

const head = (B, c) => reply({ title: `${c.n} · ${B.GAMES[c.g].n}`, color: parseInt(B.GAMES[c.g].c.slice(1), 16), thumb: `assets/${c.id}.webp`, links: [[`Fiche de ${c.n}`, `#c-${c.id}`]], char: c.id });

function safety(B, g, row) {
  const i = B.COLS[g].adv;
  if (i < 0 || i >= row.length || num(row[i]) === null) return null;
  const v = num(row[i]), p = PUN[g] ?? 5, what = g === "u" ? "au bouclier" : "en garde";
  if (v >= 0) return `**${row[i]}** ${what} : c'est toi qui as l'avantage, l'adversaire doit respecter.`;
  if (v > -p) return `**${row[i]}** ${what} : léger désavantage mais **safe**, rien de garanti ne le punit.`;
  return `**${row[i]}** ${what} : **punissable**, un coup de ${Math.trunc(-v)}f ou moins le punit à coup sûr.`;
}

function charReply(B, c, cd, q, it) {
  const g = c.g, a = B.ARCH[c.a], gd = cd?.guide || {}, r = head(B, c);
  const moves = findMoves(B, c, cd, q);
  if (moves.length) {
    if (moves.length > 1) {
      r.text = `Plusieurs coups correspondent pour **${c.n}**. Lequel ?`;
      r.choicesPrompt = "Choisis le coup";
      r.choices = moves.map(m => choice(moveLabel(g, m).slice(0, 100), `${c.n} ${GAME_NAMES[g]} ${m[0]}` + (it.has("safe") ? " safe" : ""),
        moveFields(B, g, m).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(", ").slice(0, 100)));
      return r;
    }
    const row = moves[0], verdict = safety(B, g, row);
    r.title = `${c.n} · ${moveLabel(g, row)}`;
    r.fields = moveFields(B, g, row);
    r.text = (it.has("safe") && verdict ? verdict : `Frame data de **${moveLabel(g, row)}** (${B.GAMES[g].n}).`) + (it.has("safe") || !verdict ? "" : "\n" + verdict);
    return r;
  }
  if (it.has("combo")) {
    const combos = gd.combos || [];
    if (combos.length) {
      const rank = x => DIF.includes(x.dif) ? DIF.indexOf(x.dif) : 5;
      r.text = `Combos de **${c.n}**, du plus simple au plus dur :`;
      for (const x of [...combos].sort((p, q2) => rank(p) - rank(q2)).slice(0, 5)) {
        const info = [x.dif, x.pos, x.dmg && `${x.dmg} dégâts`].filter(Boolean).join(" · ");
        r.fields.push([(x.n || info || "Combo").slice(0, 256), "`" + String(x.r).slice(0, 200) + "`" + (x.n && info ? "\n" + info : "")]);
      }
      if (gd.combosPage) r.links.push(["Tous les combos (wiki)", gd.combosPage]);
    } else {
      r.text = `Pas de combos référencés pour **${c.n}** sur le site. Regarde les vidéos de sa fiche.`;
      const v = gd.vid?.combo?.[0];
      if (v) r.links.push(["Vidéo de combos", `https://www.youtube.com/watch?v=${v.id}`]);
    }
    return r;
  }
  if (it.has("video")) {
    const lines = [];
    for (const [key, lab] of [["tuto", "Tuto"], ["combo", "Combos"], ["show", "Showcase"]])
      for (const v of (gd.vid?.[key] || []).slice(0, 2)) lines.push(`**${lab}** · [${v.t.slice(0, 80)}](https://www.youtube.com/watch?v=${v.id}) — ${(v.ch || "").trim()}`);
    r.text = lines.join("\n") || "Pas de vidéos référencées.";
    return r;
  }
  if (it.has("stats")) {
    const stats = cd?.stats || [];
    const want = stats.filter(s => words(q).some(w => w.length > 3 && (hasPhrase(norm(s[0]), w) || hasPhrase(q, norm(s[0])))));
    r.fields = (want.length ? want : stats).slice(0, 10);
    r.text = r.fields.length ? `Stats de **${c.n}**.` : "Pas de stats pour ce perso.";
    return r;
  }
  if (it.has("similar")) {
    const same = B.ROSTER.filter(x => x.a === c.a && x.id !== c.id).sort((p, q2) => ((p.g !== g) - (q2.g !== g)) || tierRank(B, p) - tierRank(B, q2));
    r.text = `**${c.n}** est un perso **${a.fr}**. D'autres persos du même style :`;
    for (const gg of [g, ...ORDER.filter(x => x !== g)]) {
      const names = same.filter(x => x.g === gg).slice(0, 6).map(x => x.n);
      if (names.length) r.fields.push([B.GAMES[gg].n, names.join(", ")]);
    }
    r.links.push([`Archétype ${a.fr}`, `#a-${a.id}`]);
    return r;
  }
  if (it.has("safe")) {
    const i = B.COLS[g].adv;
    const bad = (cd?.moves || []).filter(m => i >= 0 && m.length > i && num(m[i]) !== null).sort((p, q2) => num(p[i]) - num(q2[i])).slice(0, 6);
    r.text = bad.length ? `Les coups de **${c.n}** les plus punissables en garde :` : "Pas de données de garde pour ce jeu.";
    r.fields = bad.map(m => [moveLabel(g, m).slice(0, 256), String(m[i])]);
    return r;
  }
  if (it.has("players")) {
    r.text = (gd.pl || []).slice(0, 6).map(p => `• **${p.n}** (${p.cc || ""}) — ${p.fr || ""}`).join("\n") || "Pas de joueurs référencés.";
    return r;
  }
  if (it.has("tier")) { r.text = tierText(B, c) || "Pas de tier list pour ce jeu."; return r; }
  if (it.has("guide")) {
    r.text = `*${c.w}*\nArchétype **${a.fr}** : ${a.desc.split(". ")[0]}.`;
    if (gd.pick?.length) r.fields.push([`Points forts (d'après ${gd.wiki || "le wiki"})`, gd.pick.slice(0, 3).map(p => `• ${p.slice(0, 150)}`).join("\n")]);
    if (gd.avoid?.length) r.fields.push(["Points faibles", gd.avoid.slice(0, 3).map(p => `• ${p.slice(0, 150)}`).join("\n")]);
    const f = fastest(B, c, cd, 2);
    if (f.length) r.fields.push(["Coups les plus rapides", f.map(m => `${moveLabel(g, m)} (${m[B.COLS[g].start]}f)`).join(", ")]);
    if (gd.page) r.links.push([`Guide ${gd.wiki || "wiki"}`, gd.page]);
    const t = gd.vid?.tuto?.[0];
    if (t) r.links.push(["Tuto vidéo", `https://www.youtube.com/watch?v=${t.id}`]);
    return r;
  }
  r.text = `*${c.w}*\nArchétype **${a.fr}**.`;
  const f = fastest(B, c, cd);
  if (f.length) r.fields.push(["Coups les plus rapides", f.map(m => `${moveLabel(g, m)} : ${m[B.COLS[g].start]}f`).join("\n")]);
  const s = safest(B, c, cd);
  if (s.length) r.fields.push([`Les plus sûrs ${g === "u" ? "au bouclier" : "en garde"}`, s.map(m => `${moveLabel(g, m)} : ${m[B.COLS[g].adv]}`).join("\n")]);
  const tt = tierText(B, c);
  if (tt) r.fields.push(["Tier list", tt]);
  const st = (cd?.stats || []).slice(0, 4);
  if (st.length) r.fields.push(["Stats", st.map(([k, v]) => `${k} ${v}`).join(" · ")]);
  r.choicesPrompt = `Plus sur ${c.n}`;
  const G = GAME_NAMES[g];
  r.choices = [choice("Comment le jouer", `guide ${c.n} ${G}`), choice("Ses combos", `combos ${c.n} ${G}`), choice("Tutos vidéo", `tutos ${c.n} ${G}`),
    choice("Ses top players", `joueurs ${c.n} ${G}`), choice("Ses coups punissables", `coups punissables ${c.n} ${G}`), choice("Persos similaires", `persos comme ${c.n} ${G}`)];
  return r;
}

function compareReply(B, a, ad, b, bd) {
  const r = reply({ title: `${a.n} vs ${b.n}`, color: 0xB07CFF, links: [[`Fiche de ${a.n}`, `#c-${a.id}`], [`Fiche de ${b.n}`, `#c-${b.id}`]] });
  for (const [c, cd] of [[a, ad], [b, bd]]) {
    const f = fastest(B, c, cd, 1);
    const bits = [`${B.GAMES[c.g].n} · ${B.ARCH[c.a].fr}`, tierText(B, c) || ""];
    if (f.length) bits.push(`Coup le plus rapide : ${moveLabel(c.g, f[0])} (${f[0][B.COLS[c.g].start]}f)`);
    r.fields.push([c.n, bits.filter(Boolean).join("\n").slice(0, 1024)]);
  }
  if (a.g === b.g) {
    const ra = tierRank(B, a), rb = tierRank(B, b);
    if (ra !== rb && Math.min(ra, rb) < 999) r.text = `Selon la tier list, **${(ra < rb ? a : b).n}** est mieux classé. Mais un matchup se joue surtout à la maîtrise.`;
  }
  r.fields.push([`Contre ${b.n} (${B.ARCH[b.a].fr})`, VS_TIPS[b.a]], [`Contre ${a.n} (${B.ARCH[a.a].fr})`, VS_TIPS[a.a]]);
  return r;
}

// Melee se joue beaucoup à la tier list : persos du haut du classement réputés accessibles, puis les plus exigeants
const MELEE_EASY = ["m-marth", "m-sheik", "m-peach", "m-captainfalcon", "m-jigglypuff"];
function beginnerPicks(B, g, n = 4) {
  if (g === "m") return MELEE_EASY.map(id => B.BYID[id]).filter(Boolean).slice(0, n);
  const size = (B.TIERLIST.src[g] || [null, null, 999])[2];
  const top = B.ROSTER.filter(c => c.g === g && tierRank(B, c) <= size / 2).sort(byTier(B));
  return [...top.filter(c => c.a === "poly"), ...top.filter(c => c.a !== "poly")].slice(0, n);
}
function beginnerReply(B, games) {
  const r = reply({ title: "Par quel perso commencer ?", color: 0x5BE08A, links: [["Les archétypes", "#archetypes"], ["Le guide de la frame data", "#guide"]] });
  r.text = "Prends un perso du **haut de la tier list** : tu progresses sans te battre contre ton propre perso. Parmi eux, un **Polyvalent / Shoto** est idéal pour apprendre les bases (neutral, anti-air, punish). Et surtout, choisis un perso qui te plaît !";
  const gg = games.length ? games : ORDER;
  for (const g of gg) {
    const picks = beginnerPicks(B, g);
    if (picks.length) r.fields.push([B.GAMES[g].n, picks.map(c => `${c.n} (${(B.TIERLIST.c[c.id] || [""])[0] || "#" + tierRank(B, c)})`).join(", ")]);
    if (g === "m") r.fields.push(["Melee : à savoir", "Le jeu se joue beaucoup à la tier list. **Fox** et **Falco** sont les meilleurs, mais aussi les plus exigeants techniquement : vise-les une fois les bases acquises."]);
  }
  r.choicesPrompt = "Voir un de ces persos";
  r.choices = gg.flatMap(g => beginnerPicks(B, g, 3).map(c => choice(`${c.n} (${B.GAMES[c.g].n})`, `guide ${c.n} ${GAME_NAMES[c.g]}`, B.ARCH[c.a].fr))).slice(0, 25);
  return r;
}

function archReply(B, a, games) {
  const pool = B.ROSTER.filter(c => c.a === a.id && (!games.length || games.includes(c.g))).sort(byTier(B));
  const r = reply({ title: a.fr, text: a.desc.slice(0, 700), color: 0xB07CFF, links: [[`Archétype ${a.fr}`, `#a-${a.id}`]] });
  r.fields.push(["Comment le contrer", VS_TIPS[a.id]]);
  for (const g of (games.length ? games : ORDER)) {
    const names = pool.filter(c => c.g === g).map(c => c.n);
    if (names.length) r.fields.push([B.GAMES[g].n, names.slice(0, 15).join(", ") + (names.length > 15 ? "…" : "")]);
  }
  return r;
}

function helpReply() {
  return reply({
    title: "Amano · aide",
    text: "Exemples :\n• /amano frame data du 5MP de Ryu sur SF6 — puis « et son 2MK ? »\n• /amano le f-smash de Mario sur Ultimate est safe ?\n" +
      "• /amano combos de Sol sur Strive · tutos de Jin sur Tekken\n• /amano Fox ou Falco sur Melee ? · comment jouer contre un zoner ?\n" +
      "• /amano par quel perso commencer sur SF6 ?\n• /amano persos comme Ryu · poids de Bowser sur Ultimate\n• /amano c'est quoi un frame trap ? · tier list SF6",
    links: [["Ouvrir le site", "#accueil"]],
  });
}

function fallback(B, q, games) {
  const r = reply({ text: "Je ne suis pas sûr d'avoir compris. Tu cherches l'un de ces sujets ?", choicesPrompt: "Choisis ce que tu cherches", confident: false });
  const seen = new Set();
  for (const [, typ, key] of search(B, q, 12)) {
    if (seen.has(key)) continue;
    seen.add(key);
    if (typ === "char") {
      const c = B.BYID[key];
      if (games.length && !games.includes(c.g)) continue;
      r.choices.push(choice(`${c.n} (${B.GAMES[c.g].n})`, `${c.n} ${GAME_NAMES[c.g]}`, c.w.slice(0, 100)));
    } else if (typ === "lex") {
      const e = B.LEX.find(x => x[0] === key);
      r.choices.push(choice(`Lexique : ${e[0]}`, `c'est quoi ${e[0]}`, e[2].slice(0, 100)));
    } else {
      const a = B.ARCH[key];
      r.choices.push(choice(`Archétype : ${a.fr}`, `archétype ${a.fr}`, a.desc.slice(0, 100)));
    }
  }
  for (const w of words(q).filter(w => !STOP.has(w) && w.length > 2))
    for (const k of closeMatches(w, B.SQ_KEYS, 3, 0.72))
      for (const [kk, cid] of B.CHAR_KEYS)
        if (kk.replace(/ /g, "") === k && !seen.has(cid)) {
          seen.add(cid);
          const c = B.BYID[cid];
          r.choices.unshift(choice(`${c.n} (${B.GAMES[c.g].n})`, `${c.n} ${GAME_NAMES[c.g]}`, B.ARCH[c.a].fr));
        }
  r.choices = [...r.choices.slice(0, 20), choice("Par quel perso commencer ?", "quel perso pour débuter", "Conseils pour débuter"),
    choice("Les archétypes", "archétype polyvalent", "Les 9 familles de persos"), choice("Un perso au hasard", "perso au hasard", "Laisse le hasard choisir")];
  r.links = [["Ouvrir le site", "#accueil"]];
  return r;
}

/** Point d'entrée du moteur. load(id) renvoie les données d'un perso (frame data + guide). */
async function answer(B, load, question, ctx = null, now = 0) {
  const q = norm(question);
  if (!q) return helpReply();
  const it = intents(q), games = findGames(q);
  if (it.has("help") && words(q).length <= 5) return helpReply();
  if (it.has("ironman")) return reply({ title: "Iron Man Randomizer", text: "Choisis un format (BO3, BO5, FT3 à FT10) et un jeu : une roulette tire le perso de chaque joueur à chaque partie.", links: [["Lancer un set", "#ironman"]] });

  let chars = findChars(B, q, games);
  if (!chars.length && ctx?.char && (now - ctx.t) < 600 && B.BYID[ctx.char]) {
    const prev = B.BYID[ctx.char];
    if (games.length && !games.includes(prev.g)) chars = B.ROSTER.filter(c => games.includes(c.g) && squash(c.n) === squash(prev.n));
    else if (words(q).some(w => FOLLOW.has(w)) || (words(q).length <= 3 && findMoves(B, prev, await load(prev.id), q).length)) {
      if (!(findLex(B, q).length || findArch(B, q).length || it.has("beginner") || it.has("define"))) chars = [prev];
    }
  }
  const distinct = new Set(chars.map(c => c.id.slice(2)));
  if (chars.length >= 2 && distinct.size >= 2 && (chars.length === 2 || it.has("compare"))) {
    let [a, b] = chars;
    if (chars.length > 2) { const byname = new Map(); for (const c of chars) if (!byname.has(c.id.slice(2))) byname.set(c.id.slice(2), c); [a, b] = [...byname.values()]; }
    return compareReply(B, a, await load(a.id), b, await load(b.id));
  }
  if (chars.length === 1) return charReply(B, chars[0], await load(chars[0].id), q, it);
  if (chars.length > 1) {
    const r = reply({ text: "Ce nom existe dans plusieurs jeux. Lequel ?", choicesPrompt: "Choisis le jeu" });
    r.choices = chars.slice(0, 25).map(c => choice(`${c.n} (${B.GAMES[c.g].n})`, `${question} ${GAME_NAMES[c.g]}`.slice(0, 100), B.ARCH[c.a].fr));
    return r;
  }
  if (it.has("beginner")) return beginnerReply(B, games);
  if (it.has("tier") && games.length) {
    const g = games[0], src = B.TIERLIST.src[g], arch = findArch(B, q);
    const top = Object.entries(B.TIERLIST.c).filter(([k]) => k[0] === g && (!arch.length || B.BYID[k].a === arch[0].id))
      .map(([k, v]) => [v[1], B.BYID[k], v[0]]).sort((x, y) => x[0] - y[0]).slice(0, 10);
    const r = reply({ title: `Tier list ${B.GAMES[g].n}` + (arch.length ? ` · ${arch[0].fr}` : ""), color: 0xFF4B4B, links: [["Toutes les fiches", "#archetypes"]],
      text: top.map(([rk, c, t]) => `${rk}. **${c.n}**` + (t ? ` (${t})` : "")).join("\n") + `\n\nSource : ${src[0]}, ${src[1]}.` });
    r.choicesPrompt = "Voir un perso";
    r.choices = top.map(([rk, c]) => choice(c.n, `${c.n} ${GAME_NAMES[g]}`, `#${rk}`));
    return r;
  }
  const arch = findArch(B, q);
  if (arch.length && !it.has("define")) return archReply(B, arch[0], games);
  const lex = findLex(B, q, it.has("define"));
  if (lex.length >= 2 && it.has("compare"))
    return reply({ title: `${lex[0][0]} ou ${lex[1][0]} ?`, color: 0x38C7FF, links: [["Lexique complet", "#lexique"]], fields: lex.slice(0, 3).map(e => [e[0], e[2].slice(0, 1024)]) });
  if (lex.length && (it.has("define") || words(q).length <= 4 || !games.length)) return lexReply(lex[0]);
  if (arch.length) return archReply(B, arch[0], games);
  if (it.has("random")) {
    const c = pickRand(B.ROSTER.filter(c => !games.length || games.includes(c.g)));
    const r = charReply(B, c, await load(c.id), "", new Set());
    r.text = `🎲 Le hasard a choisi **${c.n}** (${B.GAMES[c.g].n}).\n` + r.text;
    return r;
  }
  if (games.length && (it.has("site") || words(q).length <= 2))
    return reply({ title: B.GAMES[games[0]].n, text: B.GDESC[games[0]], links: [[`Les persos de ${B.GAMES[games[0]].n}`, "#archetypes"]] });
  return fallback(B, q, games);
}

// ======================================================================= personnalité (port de bot/persona.py)
const KAO = ["(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "(๑˃ᴗ˂)ﻭ", "(っ˘ω˘ς )", "٩(◕‿◕)۶", "(≧◡≦)", "☆(ゝω・)v", "(｡•̀ᴗ-)✧", "ヽ(>∀<☆)ノ", "(*^▽^*)", "✧٩(ˊᗜˋ*)و✧"];
const SHY = ["(〃▽〃)", "(⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)", "(*/ω＼*)", "(〃ω〃)"];
const SPARK = ["✨", "💖", "🌟", "🎀", "⭐", "💫"];
const INTRO = {
  frame: ["Frame data toute fraîche, rien que pour toi~ {k}", "Et voilà les chiffres, servis avec le sourire ! {k}", "Amano a sorti son carnet de frames ! {k}", "Tadaa~ ! Le coup est décortiqué {k}"],
  char: ["Ooh, {name} ! Excellent choix~ {k}", "{name} ? Amano adore ce perso ! {k}", "Voici la fiche de {name}, toute pimpante~ {k}", "Présentation spéciale : {name} ! {k}"],
  compare: ["Un duel au sommet ! Que le meilleur gagne~ {k}", "Face-à-face ! Amano a préparé le comparatif {k}"],
  lex: ["Petite leçon d'Amano-sensei ! {k}", "Retiens bien celui-là, c'est important~ {k}", "Vocabulaire de la FGC, en avant ! {k}"],
  arch: ["Parlons style de jeu ! {k}", "Chaque archétype a son charme~ {k}"],
  tier: ["Le classement officiel ! Mais ton perso préféré reste le meilleur dans ton cœur~ {k}", "Voici la tier list ! Ne la prends pas trop au sérieux, hein ? {k}"],
  beginner: ["Bienvenue dans la FGC ! Amano va t'accompagner pas à pas~ {k}", "Un nouveau challenger ! Amano est trop contente {k}"],
  choices: ["Hmm… Amano hésite un peu {s}", "Oups, Amano n'est pas sûre d'avoir compris {s}", "Aide Amano à viser juste~ {s}"],
  ambig: ["Oh, il y en a plusieurs ! Tu parles duquel ? {k}", "Plusieurs persos portent ce nom~ Lequel veux-tu ? {k}"],
  random: ["La roulette d'Amano a parlé ! {k}"],
  other: ["Et voilà~ {k}", "Amano est là pour toi ! {k}"],
};
const OUTRO = ["Ganbatte en training mode ! {e}", "Tu vas tout casser, Amano y croit ! {e}", "On se retrouve en ranked~ {e}", "Pense à t'hydrater entre deux sets ! {e}",
  "Fighting ! {e}", "Un set à la fois, et tu vas progresser ! {e}", "Amano te soutient depuis les gradins ! {e}"];
const GREET = ["Konnichiwa~ ! Ici Amano, ton idol des jeux de combat {k} Pose-moi une question : frame data, persos, combos, lexique…",
  "Coucou ! Amano est en pleine forme aujourd'hui {k} Qu'est-ce que je peux faire pour toi ?", "Yahoo~ ! Amano à ton service {k} Demande-moi n'importe quel perso ou coup !"];
const THANKS = ["De rien~ ! Amano est toujours là pour toi {k}", "Avec plaisir ! Reviens quand tu veux {k}", "Hehe, merci à toi ! {k}"];
const COMPLI = ["Kyaa~ ! Tu vas faire rougir Amano {s}", "Ehehe… merci, Amano est toute gênée {s}", "M-merci ! Amano va donner le meilleur d'elle-même {s}"];
const WHO = "Je suis **Amano**, l'idol officielle d'Archétypes de Combat {k} Mon rêve ? Que tout le monde progresse en jeu de combat ! Je connais la frame data, les combos, les tier lists et le lexique de Melee, Ultimate, SF6, Strive et Tekken 8.";
const LOVE = ["Amano aime tous les persos du roster ! Mais chut… elle a un faible pour les shotos {k}", "Le meilleur perso, c'est celui qui te rend heureux en jeu {k}"];
const LOCKED = ["Ce menu est réservé à la personne qui a posé la question~ Tape /amano avec ta propre question, et je m'occupe de toi aussi ! {k}",
  "Hé hé, pas touche~ Ce menu appartient à quelqu'un d'autre ! Pose-moi ta question avec /amano et j'en fais un rien que pour toi {k}"];
const fill = (t, kw = {}) => t.replace("{k}", pickRand(KAO)).replace("{s}", pickRand(SHY)).replace("{e}", pickRand(SPARK)).replace("{name}", kw.name || "");

function kindOf(r) {
  const t = r.title || "";
  if (r.choices.length && !r.confident) return "choices";
  if (r.text.startsWith("Ce nom existe") || r.text.startsWith("Plusieurs coups")) return "ambig";
  if (t.includes(" vs ")) return "compare";
  if (t.startsWith("Tier list")) return "tier";
  if (t.startsWith("Par quel perso")) return "beginner";
  if (r.text.startsWith("🎲")) return "random";
  if (r.char && t.includes(" · ") && r.fields.length && !/(Melee|Ultimate|SF6|Strive|Tekken 8)$/.test(t)) return "frame";
  if (r.char) return "char";
  if (r.color === 0x38C7FF) return "lex";
  if (r.color === 0xB07CFF) return "arch";
  return "other";
}
function decorate(r) {
  const kind = kindOf(r);
  const intro = fill(pickRand(INTRO[kind] || INTRO.other), { name: r.title ? r.title.split(" · ")[0] : "ce perso" });
  let body = r.text.replace(/^(Je ne suis pas sûr d'avoir compris\. |Ce nom existe dans plusieurs jeux\. |Plusieurs coups correspondent[^.]*\. )/, "")
    .replace("Tu cherches l'un de ces sujets ?", "Tu cherches l'un de ces sujets ? Choisis dans le menu juste en dessous~");
  const outro = (kind === "choices" || kind === "ambig") ? "" : "\n\n*" + fill(pickRand(OUTRO)) + "*";
  r.text = `${intro}\n${body}`.trim() + outro;
  if (r.choicesPrompt) r.choicesPrompt += " ✧";
  return r;
}
function smalltalk(question) {
  const q = norm(question), n = words(q).length;
  const any = list => list.some(w => hasPhrase(q, w));
  if (!q) return null;
  if (n <= 6 && any(["merci", "thanks", "thx", "arigato", "arigatou", "trop bien", "parfait", "genial"])) return reply({ text: fill(pickRand(THANKS)), color: 0xFF6FCF });
  if (n <= 8 && any(["mignonne", "belle", "jolie", "adorable", "kawaii", "je t aime", "t es la meilleure", "tu es la meilleure", "trop forte", "best bot"])) return reply({ text: fill(pickRand(COMPLI)), color: 0xFF6FCF });
  if (any(["qui es tu", "t es qui", "tu es qui", "presente toi", "c est qui amano"])) return reply({ title: "Amano ✧ idol des jeux de combat", text: fill(WHO), color: 0xFF6FCF, links: [["Le site", "#accueil"]] });
  if (any(["ton perso prefere", "ton main", "tu mains qui", "tu joues qui", "ton perso favori"])) return reply({ text: fill(pickRand(LOVE)), color: 0xFF6FCF });
  if (n <= 4 && any(["salut", "bonjour", "coucou", "hello", "yo", "hey", "konnichiwa", "bonsoir", "wesh", "cc"])) return reply({ text: fill(pickRand(GREET)), color: 0xFF6FCF });
  return null;
}
function helpVoice(r) {
  r.text = fill("Konnichiwa~ ! Ici **Amano**, ton idol des jeux de combat {k}\nTape **/amano** suivi de ta question, et je réponds en chantant ! Par exemple :\n") +
    r.text.split("Exemples :\n").pop() + "\n\n*" + fill(pickRand(OUTRO)) + "*";
  r.color = 0xFF6FCF;
  return r;
}

/** Réponse complète avec la voix d'Amano. ctx : {char, t} ou null. */
async function respond(B, load, question, ctx = null, now = 0) {
  const talk = smalltalk(question);
  if (talk) return talk;
  const r = await answer(B, load, question, ctx, now);
  if (r.title === "Amano · aide") return helpVoice(r);
  return decorate(r);
}

// ======================================================================= Discord
const site = (env, p) => /^https?:/.test(p) ? p : (env.SITE_URL || DEFAULT_SITE) + p;

function toMessage(env, r, userId, userName) {
  const embed = { color: r.color, footer: { text: `Amano ✧ Archétypes de Combat · pour ${userName}`.slice(0, 200) } };
  if (r.title) embed.title = r.title.slice(0, 256);
  if (r.text) embed.description = r.text.slice(0, 4000);
  if (r.title && r.links.length) embed.url = site(env, r.links[0][1]);
  const inline = r.fields.length > 3 && r.fields.every(([, v]) => String(v).length < 30);
  if (r.fields.length) embed.fields = r.fields.slice(0, 25).map(([n, v]) => ({ name: String(n).slice(0, 256), value: String(v || "—").slice(0, 1024), inline }));
  if (r.thumb) embed.thumbnail = { url: site(env, r.thumb) };
  const components = [];
  if (r.choices.length) {
    const seen = new Set();
    const options = r.choices.filter(c => { const v = c.query.slice(0, 100); if (seen.has(v)) return false; seen.add(v); return true; }).slice(0, 25)
      .map(c => ({ label: (c.label || "?").slice(0, 100), value: c.query.slice(0, 100), ...(c.description ? { description: c.description.slice(0, 100) } : {}) }));
    components.push({ type: 1, components: [{ type: 3, custom_id: `pick:${userId}`, placeholder: (r.choicesPrompt || "Choisis").slice(0, 150), options }] });
  }
  if (r.links.length) components.push({ type: 1, components: r.links.slice(0, 5).map(([label, p]) => ({ type: 2, style: 5, label: label.slice(0, 80), url: site(env, p) })) });
  return { embeds: [embed], components, allowed_mentions: { parse: [] } };
}

const hex = h => new Uint8Array(String(h).match(/../g).map(b => parseInt(b, 16)));
const cleanKey = k => String(k || "").trim().replace(/^["']|["']$/g, "");
// Ed25519 : nom standard, ou ancien nom propre à Cloudflare selon la version du Worker
const ALGOS = [[{ name: "Ed25519" }, { name: "Ed25519" }], [{ name: "NODE-ED25519", namedCurve: "NODE-ED25519" }, { name: "NODE-ED25519" }]];
async function importKey(publicKey) {
  for (const [imp, ver] of ALGOS) {
    try { return [await crypto.subtle.importKey("raw", hex(cleanKey(publicKey)), imp, false, ["verify"]), ver]; } catch { /* essaie le suivant */ }
  }
  return [null, null];
}
async function verify(req, body, publicKey) {
  const sig = req.headers.get("x-signature-ed25519"), ts = req.headers.get("x-signature-timestamp");
  if (!sig || !ts || !publicKey) return false;
  const [key, algo] = await importKey(publicKey);
  if (!key) return false;
  try { return await crypto.subtle.verify(algo, key, hex(sig), new TextEncoder().encode(ts + body)); } catch { return false; }
}
async function diagnose(env) {
  const k = cleanKey(env.DISCORD_PUBLIC_KEY), lines = ["Amano est en ligne ✧ (point d'accès des interactions Discord)", "", "Diagnostic :"];
  lines.push(k ? (/^[0-9a-f]{64}$/i.test(k) ? "✅ DISCORD_PUBLIC_KEY présente (64 caractères)" : `❌ DISCORD_PUBLIC_KEY invalide : ${k.length} caractères au lieu de 64, ou caractères en trop`) : "❌ DISCORD_PUBLIC_KEY absente : ajoute-la dans Paramètres → Variables et secrets, puis Déployer");
  if (/^[0-9a-f]{64}$/i.test(k)) lines.push((await importKey(k))[0] ? "✅ la clé est lisible, la vérification des signatures fonctionne" : "❌ la clé ne peut pas être lue par ce Worker");
  lines.push(env.DISCORD_APP_ID ? "✅ DISCORD_APP_ID présent" : "❌ DISCORD_APP_ID absent");
  lines.push(env.DISCORD_TOKEN ? "✅ DISCORD_TOKEN présent (pour /setup)" : "➖ DISCORD_TOKEN absent (seulement nécessaire pour ouvrir /setup)");
  lines.push(env.AMANO_CTX ? "✅ mémoire de conversation activée" : "➖ mémoire de conversation non activée (facultatif)");
  return lines.join("\n");
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

async function editOriginal(env, token, payload) {
  const r = await fetch(`https://discord.com/api/v10/webhooks/${env.DISCORD_APP_ID}/${token}/messages/@original`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  if (!r.ok) console.error(`Discord a refusé la réponse (${r.status}) : ${(await r.text()).slice(0, 300)} — vérifie DISCORD_APP_ID`);
  return r.ok;
}

// /test?q=… : fait répondre Amano dans le navigateur, sans Discord (diagnostic)
async function testPage(env, url) {
  const q = url.searchParams.get("q") || "frame data du 5MP de Ryu sur SF6";
  const base = env.DATA_URL || (env.SITE_URL || DEFAULT_SITE) + "worker/data/";
  const t0 = Date.now(), out = [`Question : ${q}`, `Données : ${base}`, ""];
  try {
    const B = await loadCore(base);
    const r = await respond(B, id => loadChar(base, id), q);
    const msg = toMessage(env, r, "0", "test");
    out.push("✅ Amano a répondu en " + (Date.now() - t0) + " ms :", "", msg.embeds[0].title || "", msg.embeds[0].description || "",
      ...(msg.embeds[0].fields || []).map(f => `• ${f.name} : ${f.value}`));
  } catch (e) {
    out.push("❌ Erreur : " + (e.stack || e));
  }
  return new Response(out.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function work(env, i, question) {
  const user = i.member?.user || i.user || {};
  const base = env.DATA_URL || (env.SITE_URL || DEFAULT_SITE) + "worker/data/";
  const key = `ctx:${i.channel_id || "dm"}:${user.id}`;
  const now = Date.now() / 1000;
  try {
    const B = await loadCore(base);
    const load = id => loadChar(base, id);
    let ctx = null;
    if (env.AMANO_CTX) ctx = await env.AMANO_CTX.get(key, "json");
    const r = await respond(B, load, question, ctx, now);
    if (env.AMANO_CTX && r.char) await env.AMANO_CTX.put(key, JSON.stringify({ char: r.char, t: now }), { expirationTtl: 900 });
    await editOriginal(env, i.token, toMessage(env, r, user.id, user.global_name || user.username || "toi"));
  } catch (e) {
    console.error("Erreur pendant la réponse :", e.stack || e);
    await editOriginal(env, i.token, { content: "Oups… Amano a trébuché sur scène (｡•́︿•̀｡) Réessaie dans un instant !\n`" + String(e.message || e).slice(0, 180) + "`" });
  }
}

const COMMAND = [{
  name: "amano", type: 1, description: "Pose une question à Amano : frame data, persos, combos, lexique, tier lists…",
  options: [{ type: 3, name: "question", description: "Ex. : frame data du 5MP de Ryu sur SF6", required: false, max_length: 300 }],
  integration_types: [0], contexts: [0, 1],
}];

async function setupCommand(env) {
  const text = t => new Response(t, { headers: { "content-type": "text/plain; charset=utf-8" } });
  if (!env.DISCORD_TOKEN || !env.DISCORD_APP_ID) return text("Il manque DISCORD_TOKEN (secret) ou DISCORD_APP_ID dans les variables du Worker.");
  const api = (path, method = "GET", body) => fetch("https://discord.com/api/v10" + path, {
    method, headers: { "content-type": "application/json", authorization: `Bot ${String(env.DISCORD_TOKEN).trim()}` }, body: body && JSON.stringify(body) });
  const me = await api("/users/@me");
  if (!me.ok) return text(`❌ Le jeton DISCORD_TOKEN est refusé par Discord (${me.status}). Refais « Reset Token » dans l'onglet Bot et remplace le secret.`);
  const bot = await me.json();
  if (bot.id !== String(env.DISCORD_APP_ID).trim())
    return text(`❌ Le jeton appartient au bot ${bot.username} (${bot.id}), mais DISCORD_APP_ID vaut ${env.DISCORD_APP_ID}. Les deux doivent venir de la même application.`);
  const gr = await api("/users/@me/guilds");
  const guilds = gr.ok ? await gr.json() : [];
  const lines = [`Bot : ${bot.username}`];
  if (!guilds.length) {
    lines.push("", "❌ Amano n'est sur aucun serveur. Invite-le : portail développeur → OAuth2 → URL Generator → coche « bot » et « applications.commands », ouvre l'URL et choisis ton serveur. Puis rouvre cette page.");
    return text(lines.join("\n"));
  }
  let ok = 0;
  for (const g of guilds.slice(0, 20)) {          // commande par serveur : visible immédiatement
    const r = await api(`/applications/${env.DISCORD_APP_ID}/guilds/${g.id}/commands`, "PUT", COMMAND);
    lines.push(r.ok ? `✅ /amano installé sur « ${g.name} »` : `❌ « ${g.name} » : refusé (${r.status}) ${r.status === 403 ? "— réinvite Amano avec « applications.commands » coché" : (await r.text()).slice(0, 150)}`);
    if (r.ok) ok++;
  }
  if (ok) await api(`/applications/${env.DISCORD_APP_ID}/commands`, "PUT", []);   // évite un doublon avec la commande globale
  lines.push("", ok ? "Tape / dans un salon du serveur : /amano doit apparaître tout de suite. Sinon, quitte et rouvre Discord. (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧" : "Aucune installation n'a réussi : voir les messages ci-dessus.");
  return text(lines.join("\n"));
}

// ======================================================================= présence « en ligne » (Durable Object)
// Garde une connexion ouverte avec la gateway Discord : Amano apparaît en ligne et peut réagir au mot « Amano ».
// Nécessite la liaison Durable Object GATEWAY (classe AmanoGateway) ; sans elle, le Worker marche comme avant.
const GW = "wss://gateway.discord.gg";
const INTENTS_WORDS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);   // serveurs, messages, MP, contenu des messages
const MAX_IDENTIFY_PER_DAY = 900;                                       // Discord coupe le jeton au-delà de 1000
const TRIGGER = /(?<![a-z0-9])amano(?![a-z0-9])/i;

export class AmanoGateway {
  constructor(state, env) {
    this.state = state; this.env = env;
    this.ws = null; this.ready = false; this.seq = null; this.acked = true; this.interval = 41250;
    this.botId = null; this.cooldown = new Map(); this.mem = new Map(); this.log = [];
  }
  note(m) { this.log.push(new Date().toISOString().slice(11, 19) + " " + m); this.log = this.log.slice(-12); }
  send(op, d) { try { this.ws?.send(JSON.stringify({ op, d })); } catch (e) { this.note("envoi impossible : " + e); } }

  async fetch(req) {                               // appelé par le Worker (cron, /gateway)
    if (new URL(req.url).pathname === "/reset") { await this.state.storage.delete("stop"); await this.state.storage.delete("noContent"); this.note("remise à zéro"); }
    await this.ensure();
    const s = this.state.storage, stop = await s.get("stop");
    return Response.json({ connecté: !!this.ws, prêt: this.ready, bot: this.botId, arrêt: stop || null, motAmano: !(await s.get("noContent")), journal: this.log });
  }
  async alarm() {                                  // toutes les ~40 s : battement de cœur et reconnexion si besoin
    if (this.ws && this.ready) {
      if (!this.acked) { this.note("pas de réponse de Discord : reconnexion"); this.drop(); }
      else { this.acked = false; this.send(1, this.seq); await this.saveSeq(); }
    }
    await this.ensure(true);
  }
  async ensure(fromAlarm = false) {
    const s = this.state.storage;
    if (!this.ws && !(await s.get("stop"))) await this.connect().catch(e => this.note("connexion impossible : " + e.message));
    if (!fromAlarm && await s.getAlarm()) return;
    await s.setAlarm(Date.now() + (this.ws ? this.interval * 0.9 : 60000));
  }
  drop() { try { this.ws?.close(4000, "reconnexion"); } catch { } this.ws = null; this.ready = false; }
  async saveSeq() { const sess = await this.state.storage.get("session"); if (sess) await this.state.storage.put("session", { ...sess, seq: this.seq }); }

  async connect() {
    if (!this.env.DISCORD_TOKEN) { this.note("DISCORD_TOKEN absent"); return; }
    const sess = await this.state.storage.get("session");
    const base = (sess?.url || GW).replace(/^wss:/, "https:");
    const resp = await fetch(base + "/?v=10&encoding=json", { headers: { Upgrade: "websocket" } });
    const ws = resp.webSocket;
    if (!ws) throw new Error("pas de WebSocket (" + resp.status + ")");
    ws.accept();
    this.ws = ws; this.ready = false; this.acked = true; this.resume = sess || null;
    ws.addEventListener("message", e => this.onMessage(e.data).catch(err => this.note("erreur : " + err.message)));
    ws.addEventListener("close", e => this.onClose(e.code, e.reason));
    ws.addEventListener("error", () => this.note("erreur de connexion"));
    this.note(sess ? "reprise de la session" : "nouvelle connexion");
  }
  async onClose(code, reason) {
    if (this.ws === null) return;
    this.ws = null; this.ready = false;
    this.note(`fermée (${code}) ${reason || ""}`);
    const s = this.state.storage;
    if (code === 4004) await s.put("stop", "jeton refusé (4004) : refais Reset Token et mets à jour DISCORD_TOKEN, puis ouvre /gateway?reset=1");
    else if (code === 4014) { await s.put("noContent", true); await s.delete("session"); this.note("Message Content Intent désactivé : Amano reste en ligne sans lire les messages"); }
    else if ([4007, 4009].includes(code)) await s.delete("session");
    await s.setAlarm(Date.now() + 5000);
  }
  async identify() {
    const s = this.state.storage, day = new Date().toISOString().slice(0, 10);
    const n = (await s.get("ident")) || { day, n: 0 };
    if (n.day !== day) { n.day = day; n.n = 0; }
    if (n.n >= MAX_IDENTIFY_PER_DAY) { this.note("trop de connexions aujourd'hui : pause jusqu'à demain"); this.drop(); return; }
    n.n++; await s.put("ident", n);
    const words = this.env.AMANO_WORD_TRIGGER !== "0" && !(await s.get("noContent"));
    this.send(2, {
      token: String(this.env.DISCORD_TOKEN).trim(), intents: words ? INTENTS_WORDS : 0,
      properties: { os: "linux", browser: "amano", device: "amano" },
      presence: { status: "online", afk: false, since: null, activities: [{ name: "/amano · ta question ✧", type: 0 }] },
    });
  }
  async onMessage(raw) {
    const p = JSON.parse(raw);
    if (p.s != null) this.seq = p.s;
    switch (p.op) {
      case 10:                                              // Hello
        this.interval = p.d.heartbeat_interval;
        this.send(1, this.seq);
        if (this.resume?.id) this.send(6, { token: String(this.env.DISCORD_TOKEN).trim(), session_id: this.resume.id, seq: this.resume.seq ?? this.seq });
        else await this.identify();
        await this.state.storage.setAlarm(Date.now() + this.interval * 0.9);
        break;
      case 11: this.acked = true; break;                    // accusé de battement
      case 1: this.send(1, this.seq); break;                // Discord demande un battement
      case 7: this.note("Discord demande une reconnexion"); this.drop(); await this.state.storage.setAlarm(Date.now() + 1000); break;
      case 9:                                               // session invalide
        if (!p.d) await this.state.storage.delete("session");
        this.note("session invalide"); this.drop(); await this.state.storage.setAlarm(Date.now() + 3000); break;
      case 0: await this.dispatch(p.t, p.d); break;
    }
  }
  async dispatch(t, d) {
    if (t === "READY") {
      this.ready = true; this.botId = d.user.id;
      await this.state.storage.put("session", { id: d.session_id, url: d.resume_gateway_url, seq: this.seq });
      this.note(`en ligne en tant que ${d.user.username}`);
    } else if (t === "RESUMED") { this.ready = true; this.note("session reprise"); }
    else if (t === "MESSAGE_CREATE") await this.onChat(d);
  }
  async onChat(m) {
    if (m.author?.bot || !m.content) return;
    const mentioned = (m.mentions || []).some(u => u.id === this.botId);
    if (!TRIGGER.test(m.content) && !mentioned) return;
    const now = Date.now(), uid = m.author.id;
    if (now - (this.cooldown.get(uid) || 0) < 4000) return;
    this.cooldown.set(uid, now);
    const q = m.content.replace(new RegExp(TRIGGER.source, "gi"), " ").replace(new RegExp(`<@!?${this.botId}>`, "g"), " ").replace(/^[\s,:;!?.\-]+|[\s,:;!?.\-]+$/g, "");
    const api = (path, body) => fetch("https://discord.com/api/v10" + path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bot ${String(this.env.DISCORD_TOKEN).trim()}` }, body: JSON.stringify(body || {}) });
    await api(`/channels/${m.channel_id}/typing`);
    const base = this.env.DATA_URL || (this.env.SITE_URL || DEFAULT_SITE) + "worker/data/";
    const key = `${m.channel_id}:${uid}`;
    let r;
    try {
      const B = await loadCore(base);
      const ctx = this.mem.get(key) || null;
      r = await respond(B, id => loadChar(base, id), q, ctx, now / 1000);
      if (r.char) this.mem.set(key, { char: r.char, t: now / 1000 });
    } catch (e) { this.note("réponse impossible : " + e.message); return; }
    const msg = toMessage(this.env, r, uid, m.member?.nick || m.author.global_name || m.author.username || "toi");
    const res = await api(`/channels/${m.channel_id}/messages`, { ...msg, message_reference: { message_id: m.id, fail_if_not_exists: false } });
    if (!res.ok) this.note(`message refusé (${res.status})`);
  }
}

const gateway = env => env.GATEWAY ? env.GATEWAY.get(env.GATEWAY.idFromName("amano")) : null;

export default {
  async fetch(req, env, ctx) {
    if (req.method === "GET" && new URL(req.url).pathname === "/setup") return setupCommand(env);
    if (req.method === "GET" && new URL(req.url).pathname === "/test") return testPage(env, new URL(req.url));
    if (req.method === "GET" && new URL(req.url).pathname === "/gateway") {
      const gw = gateway(env);
      if (!gw) return new Response("Présence en ligne non activée : il manque la liaison Durable Object GATEWAY.", { headers: { "content-type": "text/plain; charset=utf-8" } });
      const u = new URL(req.url);
      return gw.fetch("https://amano/" + (u.searchParams.get("reset") === "1" ? "reset" : "status"));
    }
    if (req.method === "GET") return new Response(await diagnose(env), { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405 });
    const body = await req.text();
    if (!(await verify(req, body, env.DISCORD_PUBLIC_KEY))) return new Response("Signature invalide", { status: 401 });
    const i = JSON.parse(body);
    if (i.type === 1) return json({ type: 1 });                                        // PING de Discord
    if (i.type === 2 && i.data?.name === "amano") {                                    // /amano question:…
      const question = (i.data.options || []).find(o => o.name === "question")?.value || "";
      ctx.waitUntil(work(env, i, question));
      return json({ type: 5 });                                                       // « Amano réfléchit… »
    }
    if (i.type === 3 && String(i.data?.custom_id).startsWith("pick:")) {               // choix dans un menu
      const owner = i.data.custom_id.slice(5), who = (i.member?.user || i.user || {}).id;
      if (who !== owner) return json({ type: 4, data: { content: fill(pickRand(LOCKED)), flags: 64 } });
      ctx.waitUntil(work(env, i, i.data.values?.[0] || ""));
      return json({ type: 6 });                                                       // mise à jour du message existant
    }
    return json({ type: 4, data: { content: "Amano ne connaît pas cette commande~", flags: 64 } });
  },
  async scheduled(event, env, ctx) {                 // déclencheur cron (chaque minute) : garde la présence allumée
    const gw = gateway(env);
    if (gw) ctx.waitUntil(gw.fetch("https://amano/status"));
  },
};

// pour les tests (node) — ignoré par Cloudflare
export { buildBrain, answer, respond, smalltalk, decorate, toMessage, verify, norm, ratio, closeMatches, loadCore };
