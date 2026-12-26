/* Amano — bot Discord d'Archétypes de Combat, version Cloudflare Workers (gratuit, sans serveur).
 *
 * Commandes : /amano question:<ta question> (français ou anglais) et /couleur (couleur du pseudo).
 * Réponses tirées des données du site, avec la voix d'Amano (19 ans, française, un peu d'humour),
 * liens vers les fiches et menus de choix réservés à l'auteur de la question.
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
  // noms français officiels (Smash)
  villager: ["villageois", "villageoise"], isabelle: ["marie"], wiifittrainer: ["entraineuse wii fit", "entraineur wii fit", "wii fit"],
  duckhunt: ["duo duck hunt", "duck hunt"], toonlink: ["link cartoon", "toon link", "tink"], darkpit: ["pit malefique", "dark pit"],
  darksamus: ["samus sombre", "dark samus"], ptsquirtle: ["carapuce"], ptivysaur: ["herbizarre"], ptcharizard: ["pt", "dresseur pokemon", "dresseur de pokemon", "pokemon trainer", "dracaufeu"],
  greninja: ["amphinobi"], incineroar: ["felinferno"], piranhaplant: ["plante piranha"], kingkrool: ["k rool", "krool", "roi k rool"],
  rob: ["robot"], bowserjr: ["bowser jr", "bowser junior"], hero: ["heros"], metaknight: ["meta knight", "metaknight"], robin: ["daraen"],
  diddykong: ["diddy"], littlemac: ["little mac"], pyra: ["homura"], mythra: ["hikari"], megaman: ["mega man"], minmin: ["min min"],
};
// français parlé et écrit vite (SMS) : remplacé avant l'analyse de la question
const SMS = {
  koi: "quoi", kwa: "quoi", kel: "quel", kele: "quelle", kelle: "quelle", kels: "quels", ke: "que", kom: "comment", komen: "comment", koment: "comment",
  cmt: "comment", cmnt: "comment", coment: "comment", commant: "comment", pk: "pourquoi", pq: "pourquoi", prk: "pourquoi", pkoi: "pourquoi", pourkoi: "pourquoi",
  jsp: "je sais pas", jsais: "je sais", chui: "je suis", chuis: "je suis", jsui: "je suis", jsuis: "je suis", jveux: "je veux", jvx: "je veux", jpeux: "je peux",
  jcomprend: "je comprends", jcomprends: "je comprends", jarrive: "j arrive", bcp: "beaucoup", mtn: "maintenant", ds: "dans", tt: "tout", pr: "pour", pa: "pas",
  ya: "il y a", cest: "c est", ckoi: "c est quoi", cquoi: "c est quoi", kesk: "qu est ce", keske: "qu est ce que", kesske: "qu est ce que", quesque: "qu est ce que",
  perssos: "persos", persso: "perso", persos: "persos", fd: "frame data", tl: "tier list", tierliste: "tier list", tierlist: "tier list", combau: "combo",
  balayette: "sweep", balayage: "sweep", deb: "debutant", noobs: "noob",
  tkt: "", tqt: "", jpp: "", mdr: "", ptdr: "", lol: "", xd: "", wsh: "", wesh: "", frr: "", frero: "", frerot: "", bro: "", quoicoubeh: "", stp: "stp",
};
const STRENGTH = { faible: "l", leger: "l", legere: "l", petit: "l", petite: "l", moyen: "m", moyenne: "m", fort: "h", forte: "h", lourd: "h", lourde: "h", gros: "h" };
const POSTURE = { debout: "5", accroupi: "2", accroupie: "2", baisse: "2", baissee: "2", bas: "2", saute: "j", sautant: "j", saut: "j", air: "j" };
// anglais : tournures ramenées à leur équivalent français, compris par le reste du moteur (l'ordre compte)
const EN_RULES = [
  [/(?<![a-z0-9])(?:standing|stand|st|s) (light|medium|heavy|lp|mp|hp|lk|mk|hk)/g, "debout $1"],
  [/(?<![a-z0-9])(?:crouching|crouch|cr) (light|medium|heavy|lp|mp|hp|lk|mk|hk)/g, "accroupi $1"],
  [/(?<![a-z0-9])(?:jumping|jump) (light|medium|heavy|lp|mp|hp|lk|mk|hk)/g, "saut $1"],
  [/(?<![a-z0-9])(light|medium|heavy) (punch|kick)(?![a-z0-9])/g, (_, s, b) => `${b === "punch" ? "poing" : "pied"} ${{ light: "faible", medium: "moyen", heavy: "fort" }[s]}`],
  [/(?<![a-z0-9])(up|down|side|neutral) special(?![a-z0-9])/g, "$1 b"],
  [/(?<![a-z0-9])(?:how (?:do (?:i|you) |to |can i )?(?:beat|fight|play against|deal with)|how to counter|counter play against)(?![a-z0-9])/g, "comment jouer contre"],
  [/(?<![a-z0-9])(?:who should i (?:play|pick|main|start with)|which (?:character|char) should i (?:play|pick|main)|who to (?:play|pick|main)|(?:best |good |easy )?(?:characters?|chars?) for (?:beginners?|new players?|newbies?)|i m new|im new|new player|getting started|where to start|start with|beginners?|easiest characters?|easy characters?)(?![a-z0-9])/g, "quel perso pour debuter"],
  [/(?<![a-z0-9])(?:what s|whats|what is|what are|what does|what do|what)(?![a-z0-9])/g, "c est quoi"],
  [/(?<![a-z0-9])(?:meaning|means|mean|definition|define|stand for|stands for)(?![a-z0-9])/g, "veut dire"],
  [/(?<![a-z0-9])(?:how (?:do (?:i|you) |to |can i |should i )?play(?: as)?|tips|tip|advice|how to get better (?:with|at)|gameplan for)(?![a-z0-9])/g, "comment jouer"],
  [/(?<![a-z0-9])(?:best characters?|best chars?|strongest|top characters?|best in the game|ranking|rankings)(?![a-z0-9])/g, "meilleurs persos"],
  [/(?<![a-z0-9])(?:fastest|quickest)(?: moves?| attacks?| buttons?)?(?![a-z0-9])/g, "plus rapide"],
  [/(?<![a-z0-9])(?:tutorials?|videos?|vods?)(?![a-z0-9])/g, "tuto"],
  [/(?<![a-z0-9])(?:who plays|best players?|pro players?|top players?|players)(?![a-z0-9])/g, "joueurs"],
  [/(?<![a-z0-9])(?:characters? like|chars? like|similar to|similar|same as|alternatives? to)(?![a-z0-9])/g, "comme"],
  [/(?<![a-z0-9])weight(?![a-z0-9])/g, "poids"], [/(?<![a-z0-9])(?:run speed|walk speed|speed)(?![a-z0-9])/g, "vitesse"],
  [/(?<![a-z0-9])(?:against|versus)(?![a-z0-9])/g, "contre"], [/(?<![a-z0-9])(?:difference between|difference)(?![a-z0-9])/g, "difference entre"],
  [/(?<![a-z0-9])(?:random character|random char|pick a character for me|pick for me)(?![a-z0-9])/g, "perso au hasard"],
  [/(?<![a-z0-9])(?:or)(?![a-z0-9])/g, "ou"], [/(?<![a-z0-9])(?:is it|is) (?:safe|punishable|unsafe)/g, m => m.split(" ").pop()],
];
/** Traduit l'anglais et le français parlé (« c koi », « poing moyen accroupi », « cr mk », « what is a frame trap ») vers ce que le moteur comprend. */
function frenchify(q) {
  for (const [re, to] of EN_RULES) q = q.replace(re, to);
  q = words(q).map(w => (w in SMS ? SMS[w] : w)).filter(Boolean).join(" ");
  q = q.replace(/(?<![a-z0-9])c (quoi|koi)(?![a-z0-9])/g, "c est quoi").replace(/(?<![a-z0-9])c qui(?![a-z0-9])/g, "c est qui")
    .replace(/(?<![a-z0-9])(?:en l air|en saut)(?![a-z0-9])/g, "saut").replace(/(?<![a-z0-9])en bas(?![a-z0-9])/g, "bas")
    .replace(/(?<![a-z0-9])vers (?:le |la |l )?(haut|bas|avant|arriere|derriere)(?![a-z0-9])/g, "$1").replace(/(?<![a-z0-9])derriere(?![a-z0-9])/g, "arriere")
    .replace(/(?<![a-z0-9])attaques? aeriennes?(?![a-z0-9])/g, "aerien").replace(/(?<![a-z0-9])aeriennes?(?![a-z0-9])/g, "aerien")
    .replace(/(?<![a-z0-9])attaques? (?:en |de )?cour(?:se|ant)(?![a-z0-9])/g, "attaque course")
    .replace(/(?<![a-z0-9])(?:coup|attaque)s? speciale?s?(?![a-z0-9])/g, "special").replace(/(?<![a-z0-9])speciale(?![a-z0-9])/g, "special");
  // boutons de Street Fighter dits en français : « poing moyen accroupi » → 2mp, « mp accroupi » → 2mp
  const S = Object.keys(STRENGTH).join("|"), P = Object.keys(POSTURE).join("|");
  q = q.replace(new RegExp(`(?<![a-z0-9])(?:(${P}) )?(?:coup de )?(poing|pied) (${S})(?: (${P}))?(?![a-z0-9])`, "g"),
    (_, p1, b, s, p2) => `${POSTURE[p2 || p1] || "5"}${STRENGTH[s]}${b === "poing" ? "p" : "k"}`);
  q = q.replace(new RegExp(`(?<![a-z0-9])([lmh][pk]) (${P})(?![a-z0-9])`, "g"), (_, m, p) => POSTURE[p] + m)
    .replace(new RegExp(`(?<![a-z0-9])(${P}) ([lmh][pk])(?![a-z0-9])`, "g"), (_, p, m) => POSTURE[p] + m);
  return q.replace(/(?<![a-z0-9])j([lmh][pk])(?![a-z0-9])/g, "j $1").replace(/ +/g, " ").trim();
}
const STOP = new Set(norm(`amano trouve trouver donne donner montre montrer moi la le les de des du un une sur dans pour avec et ou
quel quelle quels quelles est c ce cet cette qui que quoi comment frame data framedata stp svp sil te plait please the of in
perso personnage character fiche infos info jeu sur contre vs il elle a au aux en se son sa ses mon ma mes ton ta tes
jouer joue joues joueur joueurs perdu sais pas quoi meilleur meilleurs persos main mains guide combo combos tier list liste
conseil conseils aide aider bon bonne fort forte nul nulle debut debutant commencer comment pourquoi quand jsuis suis veux
faut faire mieux plus moins rapide rapides coup coups par pour sans chez ici la-bas
what whats is are the a an of for on in to how do does i me my you your with and or which who best character characters char
should play pick can it its his her about tell show give please data move moves attack attacks good bad game list
tu je j t m ai as fait fais mais ce ca cela y va vas aujourd hui toi vous nous on ils elles leur tres trop bien oui non ok alors donc car ni si ne n l d s qu`).split(" "));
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
  frame: ["frame", "framedata", "startup", "on block", "on hit", "damage", "frame advantage", "demarrage", "sur garde", "en garde", "a la garde", "combien de frames", "startup", "on block", "onblock", "on hit", "frames", "active", "recovery", "degats", "hitbox", "donnees"],
  fast: ["plus rapide", "plus rapides", "fastest", "le plus vite", "coup rapide"],
  safe: ["safe", "punissable", "punishable", "unsafe", "punir", "punish", "risque", "safe en garde", "safe on block"],
  tier: ["tier", "tierlist", "tier list", "classement", "rang", "meilleur perso", "meilleurs persos", "top tier", "broken", "le plus fort", "les plus forts", "fort", "nul", "meilleur", "meilleurs", "meilleure", "meilleures", "op", "pete", "petes", "cheate", "cheat", "abuse", "trop fort"],
  guide: ["guide", "comment jouer", "gameplan", "conseil", "conseils", "apprendre", "strategie", "jouer"],
  combo: ["combo", "combos", "combo routes", "bnbs", "bnb", "bread and butter", "enchainement", "enchainements"],
  video: ["video", "videos", "tuto", "tutos", "tutoriel", "youtube", "vod", "regarder"],
  players: ["joueur", "joueurs", "pro", "pros", "top player", "top players", "qui joue", "mains"],
  stats: ["poids", "vitesse", "vitalite", "vie", "taille", "saut", "stats", "statistiques", "chute", "course", "marche", "dash"],
  similar: ["comme", "ressemble", "similaire", "similaires", "pareil", "equivalent", "si j aime", "proche de"],
  compare: ["vs", "contre", "versus", "ou", "entre", "compare", "comparer", "difference", "mieux que", "matchup", "mu"],
  beginner: ["debuter", "debutant", "debutants", "commencer", "quel perso", "quel personnage", "quoi jouer", "qui jouer", "premier perso", "noob", "nouveau", "facile", "simple", "debute", "je commence", "quel perso prendre", "qui prendre", "je joue qui", "qui main", "par qui commencer"],
  define: ["c est quoi", "cest quoi", "definition", "definir", "veut dire", "signifie", "ca veut dire", "explique", "qu est ce", "quest ce", "kesako", "ca veut dire quoi", "c est qui"],
  random: ["au hasard", "random", "aleatoire", "au pif", "tire un perso"],
  ironman: ["iron man", "ironman", "randomizer"],
  help: ["aide", "help", "que sais tu", "tu sais faire", "commandes", "comment ca marche", "qui es tu"],
  site: ["site", "lien", "url"],
};
const FOLLOW = new Set(["et", "son", "sa", "ses", "lui", "elle", "il", "aussi", "pareil", "meme", "his", "her", "its", "and", "also", "about"]);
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
  for (const al of [...GAME_ALIASES[c.g]].sort((x, y) => y.length - x.length)) raw = raw.replace(phraseRe(norm(al)), " ");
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
  const seen = new Set(), hits = search(B, q, 12);
  let fuzzyChar = false;
  for (const [, typ, key] of hits) {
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
          seen.add(cid); if (ratio(w, k) >= 0.8) fuzzyChar = true;
          const c = B.BYID[cid];
          r.choices.unshift(choice(`${c.n} (${B.GAMES[c.g].n})`, `${c.n} ${GAME_NAMES[c.g]}`, B.ARCH[c.a].fr));
        }
  r.choices = [...r.choices.slice(0, 20), choice("Par quel perso commencer ?", "quel perso pour débuter", "Conseils pour débuter"),
    choice("Les archétypes", "archétype polyvalent", "Les 9 familles de persos"), choice("Un perso au hasard", "perso au hasard", "Laisse le hasard choisir")];
  r.links = [["Ouvrir le site", "#accueil"]];
  // rien qui touche au jeu : phrase banale, Amano répondra normalement (casual) au lieu du menu
  r.offTopic = !games.length && !fuzzyChar && !aboutFGC(B, q) && (!hits.length || hits[0][0] < 4.6);
  return r;
}

/** Point d'entrée du moteur. load(id) renvoie les données d'un perso (frame data + guide). */
async function answer(B, load, question, ctx = null, now = 0) {
  const q = frenchify(norm(question));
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
// Amano : 19 ans, française, joue aux jeux de combat depuis le collège. Elle parle normalement, tutoie, va droit au but ;
// les références TikTok et l'argot ne sortent que de temps en temps, quand ça tombe bien (OUTRO_CHANCE), jamais à chaque phrase.
const OUTRO_CHANCE = 0.3;
const INTRO = {
  frame: ["Voilà ce que ça donne :", "Les chiffres :", "Tiens :", ""],
  char: ["{name}, bon choix.", "Ok, {name}.", "Alors, {name} :", ""],
  compare: ["Ok, je te pose les deux côte à côte.", "Le face-à-face :"],
  lex: ["", "Alors :", "Facile, celle-là."],
  arch: ["", "Le style de jeu en bref :"],
  tier: ["Le classement actuel :", ""],
  beginner: ["Bienvenue dans la FGC !", "Bonne question, et la réponse est plus simple qu'on croit."],
  choices: ["J'ai pas tout capté, tu parles de quoi ?", "Hmm, j'hésite entre plusieurs trucs.", "Pas sûre d'avoir compris. C'est l'un de ceux-là ?"],
  ambig: ["Y'en a plusieurs avec ce nom. Lequel ?", "Plusieurs jeux ont ce perso, tu parles duquel ?"],
  random: [""],
  color: [""],
  other: [""],
};
// lignes de fin rares, choisies selon le contexte : c'est là que sortent les références
const OUTRO = {
  frame: ["Si c'est négatif en garde et que tu le spam, c'est un skill issue, pas un problème de perso.", "Lab ça 10 minutes et c'est validé.",
    "Retiens-le, ça fait +1000 aura quand tu punis au bon moment."],
  punish: ["Bref, celui-là, en garde, t'es cuit.", "Le spammer en garde ? On est pas là pour souffrir."],
  char: ["Le training mode t'attend, bon courage.", "Main-le sérieusement et ton rang va décoller.", "Bon perso. Fonce."],
  compare: ["Spoiler : le gagnant c'est celui qui joue le mieux.", "La tier list, c'est pas une excuse. Enfin, un peu quand même."],
  lex: ["Maintenant tu peux le placer en soirée. Ou pas.", "Voilà, t'as appris un mot, on applaudit."],
  tier: ["Ton perso est en bas ? Skill issue, pas tier issue.", "À prendre avec des pincettes, hein. Les joueurs comptent plus que la liste."],
  beginner: ["Et surtout, prends celui qui te donne envie. Le reste, ça vient.", "Tu vas te faire défoncer au début, c'est normal. Tout le monde est passé par là."],
  arch: ["Chaque style a ses victimes. Choisis ton camp."],
  random: ["Le hasard a parlé, on discute pas.", "Pas de remboursement."],
  other: [],
};
// petite conversation (hors jeux de combat) : règles lues aussi par bot/persona.py, garder du JSON pur entre les marqueurs
const TALK = /*TALK*/{
 "rules": [
  {
   "id": "detresse",
   "any": [
    "suicide",
    "me suicider",
    "me tuer",
    "envie de mourir",
    "veux mourir",
    "en finir",
    "kill myself",
    "want to die",
    "me faire du mal"
   ],
   "say": [
    "Ça a l'air vraiment lourd, et je suis contente que tu le dises. Parle-en à quelqu'un de confiance, ou appelle le **3114** (prévention du suicide, gratuit, 24 h/24). Si c'est urgent : le **15** ou le **112**. Tu n'es pas seul·e."
   ],
   "fgc": true
  },
  {
   "id": "quoi",
   "exact": [
    "quoi",
    "hein quoi",
    "c est quoi",
    "what",
    "hein"
   ],
   "say": [
    "Quoicoubeh. Pardon, j'ai pas pu m'en empêcher. Tu voulais savoir quoi ?"
   ]
  },
  {
   "id": "quoicoubeh",
   "any": [
    "quoicoubeh",
    "apagnan",
    "feur"
   ],
   "max": 4,
   "say": [
    "Tu es tombé dans ton propre piège, là.",
    "Quoicoubeh. Voilà, on est quittes.",
    "On a passé l'âge. … Bon, un peu moins que toi apparemment."
   ]
  },
  {
   "id": "merci",
   "max": 6,
   "any": [
    "merci",
    "thanks",
    "thank you",
    "thx",
    "ty",
    "trop bien",
    "parfait",
    "genial",
    "nickel",
    "top merci"
   ],
   "say": [
    "Avec plaisir !",
    "De rien, reviens quand tu veux.",
    "Pas de souci 🫡"
   ],
   "fgc": true
  },
  {
   "id": "insulte",
   "max": 6,
   "any": [
    "t es nulle",
    "tu es nulle",
    "t es nul",
    "t es bete",
    "useless",
    "you suck",
    "sers a rien",
    "tu sers a rien",
    "t es con",
    "t es conne"
   ],
   "say": [
    "Ratio. Bon, plus sérieusement, dis-moi ce qui va pas.",
    "Ok. Tu veux une réponse ou juste un câlin ?"
   ],
   "fgc": true
  },
  {
   "id": "taistoi",
   "max": 5,
   "any": [
    "ta gueule",
    "tg",
    "ferme la",
    "tais toi",
    "shut up",
    "stfu",
    "chut"
   ],
   "say": [
    "Ok, je me tais 🤐 (Mais je reviens si tu m'appelles.)",
    "Message reçu. Silence radio."
   ],
   "fgc": true
  },
  {
   "id": "compliment",
   "max": 8,
   "any": [
    "mignonne",
    "belle",
    "jolie",
    "adorable",
    "t es la meilleure",
    "tu es la meilleure",
    "trop forte",
    "best bot",
    "you re the best",
    "cute",
    "t es drole",
    "t es marrante"
   ],
   "say": [
    "Arrête, tu vas me faire rougir. Bon, t'avais une question ?",
    "Merci, je prends. +100 aura pour toi.",
    "C'est gentil. Je le note quelque part."
   ],
   "fgc": true
  },
  {
   "id": "amour",
   "max": 8,
   "any": [
    "je t aime",
    "love you",
    "i love you",
    "tu m aimes",
    "je t adore",
    "epouse moi",
    "marry me"
   ],
   "say": [
    "Je t'apprécie énormément. Dans la limite de mes capacités de bot.",
    "Moi aussi je t'aime bien. Mais je suis déjà en couple avec la frame data."
   ],
   "fgc": true
  },
  {
   "id": "couple",
   "any": [
    "t as un copain",
    "t as une copine",
    "tu as un copain",
    "t es celibataire",
    "tu es celibataire",
    "sortir avec moi",
    "on sort ensemble",
    "boyfriend",
    "girlfriend",
    "are you single",
    "t es en couple"
   ],
   "say": [
    "Mon seul date, c'est avec le training mode. Désolée.",
    "En couple avec la frame data. C'est compliqué, elle est souvent négative."
   ]
  },
  {
   "id": "qui",
   "any": [
    "qui es tu",
    "t es qui",
    "tu es qui",
    "presente toi",
    "c est qui amano",
    "c est quoi amano",
    "who are you",
    "who r u"
   ],
   "title": "Amano",
   "links": [
    [
     "Le site",
     "#accueil"
    ]
   ],
   "say": [
    "Moi c'est **Amano**, 19 ans, je traîne sur Archétypes de Combat. Je connais la frame data, les combos, les tier lists et le lexique de Melee, Ultimate, SF6, Strive et Tekken 8. Oui, j'ai peut-être un peu trop de temps libre."
   ],
   "fgc": true
  },
  {
   "id": "main",
   "any": [
    "ton perso prefere",
    "ton main",
    "tu mains qui",
    "tu joues qui",
    "ton perso favori",
    "your main",
    "who do you main"
   ],
   "say": [
    "Team shotos, je l'assume. Ryu c'est la base.",
    "Mon cœur dit Ryu, ma tier list dit autre chose. On fait avec."
   ],
   "fgc": true
  },
  {
   "id": "triste",
   "any": [
    "je suis triste",
    "ca va pas",
    "ca va pas trop",
    "pas bien",
    "je vais pas bien",
    "deprime",
    "deprimee",
    "sad",
    "i m sad",
    "j ai pas le moral",
    "c est dur en ce moment",
    "je pleure",
    "m a quitte",
    "m a quittee",
    "m a largue",
    "m a larguee",
    "rupture",
    "on s est separes",
    "breakup",
    "broke up",
    "dumped",
    "je me sens seul",
    "je me sens seule",
    "lonely"
   ],
   "say": [
    "Ah mince… Tu veux en parler ? Je suis qu'un bot, mais j'écoute bien.",
    "Ça arrive, et c'est ok. Prends soin de toi, et si ça dure, parles-en à quelqu'un de proche 🫂"
   ]
  },
  {
   "id": "malade",
   "any": [
    "malade",
    "je suis malade",
    "sick",
    "a l hopital",
    "j ai mal",
    "mal a la tete",
    "la creve",
    "grippe",
    "covid"
   ],
   "say": [
    "Oh non… Repos, tisane, et pas d'écran trop tard. Prends soin de toi 🫂",
    "Courage ! Soigne-toi bien, le jeu attendra."
   ]
  },
  {
   "id": "seum",
   "any": [
    "j ai le seum",
    "le seum",
    "je rage",
    "rage quit",
    "tilt",
    "je suis tilt",
    "ca me saoule",
    "ca me soule"
   ],
   "say": [
    "Le seum, je connais. Respire, bois de l'eau, et on relance.",
    "Pose la manette cinq minutes. Le seum passe, la frame data reste."
   ]
  },
  {
   "id": "fatigue",
   "any": [
    "fatigue",
    "fatiguee",
    "creve",
    "crevee",
    "tired",
    "sleepy",
    "j ai sommeil",
    "epuise",
    "epuisee"
   ],
   "say": [
    "Va dormir. Sérieux, après minuit, on joue tous comme des bots.",
    "Pause. Eau. Dodo. Le reste peut attendre."
   ]
  },
  {
   "id": "nuit",
   "any": [
    "bonne nuit",
    "good night",
    "gn",
    "je vais dormir",
    "je vais me coucher",
    "dodo",
    "au lit"
   ],
   "say": [
    "Bonne nuit ! Dors bien, et pas de ranked à 3 h du mat'.",
    "Bonne nuit 🌙 Demain, on lab."
   ]
  },
  {
   "id": "cava",
   "max": 7,
   "any": [
    "ca va",
    "comment ca va",
    "comment tu vas",
    "tu vas bien",
    "la forme",
    "how are you",
    "how r u",
    "hru",
    "you good",
    "u good",
    "ca roule",
    "bien ou bien"
   ],
   "say": [
    "Ça va bien, merci ! Et toi ?",
    "Tranquille. Et toi, ça va ?",
    "Ça va, ça va. Toi ?",
    "Ça va ! Un peu fatiguée, mais ça va. Et toi ?"
   ]
  },
  {
   "id": "moiaussi",
   "max": 6,
   "any": [
    "et toi",
    "and you",
    "bien et toi",
    "ca va et toi",
    "moi ca va",
    "tranquille"
   ],
   "say": [
    "Ça va ! Bon, qu'est-ce que je peux faire pour toi ?",
    "Nickel. Allez, pose ta question 👀"
   ]
  },
  {
   "id": "tufaisquoi",
   "max": 8,
   "any": [
    "tu fais quoi",
    "tu fais koi",
    "quoi de neuf",
    "what are you doing",
    "wyd",
    "what s up",
    "whats up",
    "sup",
    "tu fous quoi"
   ],
   "say": [
    "Je scrolle TikTok, comme d'hab. Et toi ?",
    "Pas grand-chose, je traîne. Et toi ?",
    "Là ? Je te parle 😄"
   ]
  },
  {
   "id": "presence",
   "max": 6,
   "any": [
    "t es la",
    "tu es la",
    "are you there",
    "y a quelqu un",
    "t es reveillee",
    "tu dors"
   ],
   "say": [
    "Toujours là 👀",
    "Présente !",
    "Oui oui, je suis là. Dis-moi tout."
   ]
  },
  {
   "id": "age",
   "any": [
    "t as quel age",
    "tu as quel age",
    "quel age tu as",
    "ton age",
    "how old"
   ],
   "say": [
    "19 ans.",
    "J'ai 19 ans. Et toi ?"
   ]
  },
  {
   "id": "ou",
   "any": [
    "tu habites ou",
    "t habites ou",
    "tu viens d ou",
    "tu vis ou",
    "where are you from",
    "where do you live",
    "t es d ou",
    "tu es d ou"
   ],
   "say": [
    "Techniquement dans un serveur Cloudflare. Mais dans mon cœur, je suis parisienne.",
    "Je suis française ! Pour l'adresse exacte, demande à Cloudflare."
   ]
  },
  {
   "id": "bot",
   "any": [
    "t es un bot",
    "tu es un bot",
    "t es un robot",
    "tu es un robot",
    "t es une ia",
    "tu es une ia",
    "are you a bot",
    "are you real",
    "t es humaine",
    "tu es humaine",
    "t es reelle",
    "chatgpt"
   ],
   "say": [
    "Techniquement un bot, oui. Mais un bot avec du goût.",
    "Un bot, oui. Pas d'IA derrière, juste beaucoup de travail et de frame data."
   ]
  },
  {
   "id": "createur",
   "any": [
    "qui t a cree",
    "qui t a code",
    "qui t a fait",
    "ton createur",
    "who made you",
    "who created you"
   ],
   "say": [
    "J'ai été codée pour Archétypes de Combat, par quelqu'un qui aime beaucoup trop la frame data."
   ]
  },
  {
   "id": "langue",
   "any": [
    "tu parles anglais",
    "do you speak english",
    "speak english",
    "tu es francaise",
    "t es francaise",
    "english please"
   ],
   "say": [
    "Je comprends l'anglais ! Mais je réponds en français, c'est ma vibe.",
    "I understand English, mais je réponds en français. Désolée, pas désolée."
   ]
  },
  {
   "id": "blague",
   "any": [
    "blague",
    "raconte une blague",
    "joke",
    "tell me a joke",
    "fais moi rire",
    "un truc drole",
    "dis un truc drole"
   ],
   "say": [
    "Pourquoi les shotos sont jamais en retard ? Parce qu'ils ont toujours un Hadoken d'avance. … Ouais, je sors.",
    "J'ai une blague sur la frame data, mais elle est -10 en garde. Je la garde pour moi.",
    "Qu'est-ce que Zangief dit en arrivant à une soirée ? Rien. Il te chope direct.",
    "C'est l'histoire d'un joueur qui a perdu à cause du lag. Fin. C'est toujours la même histoire.",
    "Pourquoi Fox est toujours stressé ? Parce qu'il a 3 frames pour tout faire.",
    "Pourquoi les poissons détestent les ordis ? Ils ont peur du net."
   ]
  },
  {
   "id": "faim",
   "any": [
    "j ai faim",
    "j ai la dalle",
    "tu manges quoi",
    "bon appetit",
    "hungry",
    "on mange quoi",
    "je vais manger",
    "a table"
   ],
   "say": [
    "Va manger, la ranked t'attendra. Promis.",
    "Bon appétit ! Moi je suis team pâtes carbo, sans crème. Non négociable."
   ]
  },
  {
   "id": "ennui",
   "any": [
    "je m ennuie",
    "j m ennuie",
    "je mennuie",
    "bored",
    "je sais pas quoi faire",
    "j ai rien a faire",
    "c est chiant"
   ],
   "say": [
    "Lance un set Iron Man sur le site, ça occupe. Ou demande-moi un perso au hasard.",
    "Va en training mode, 20 minutes sur un seul combo. Ça passe vite, promis."
   ]
  },
  {
   "id": "content",
   "any": [
    "je suis content",
    "je suis contente",
    "trop content",
    "trop contente",
    "trop heureux",
    "trop heureuse",
    "i m happy",
    "c est trop bien",
    "je suis heureux",
    "je suis heureuse"
   ],
   "say": [
    "Trop bien ! Ça fait plaisir 😄",
    "On aime voir ça."
   ]
  },
  {
   "id": "gagne",
   "any": [
    "j ai gagne",
    "j ai win",
    "i won",
    "victoire",
    "j ai rank up",
    "je suis monte",
    "j ai passe le rang",
    "gg a moi"
   ],
   "say": [
    "GG ! Masterclass.",
    "Énorme ! +1000 aura, c'est mérité."
   ]
  },
  {
   "id": "perdu",
   "any": [
    "j ai perdu",
    "je perds",
    "i lost",
    "je me suis fait eclater",
    "je me fais eclater",
    "je me fais detruire",
    "j ai derank",
    "je suis nul",
    "je suis nulle"
   ],
   "say": [
    "Ça arrive à tout le monde. Regarde le replay, trouve ce qui a pas marché, et on y retourne.",
    "Skill issue… je rigole. Un set à la fois, ça vient."
   ]
  },
  {
   "id": "bravo",
   "max": 3,
   "any": [
    "gg",
    "ggwp",
    "gg wp",
    "bien joue",
    "bravo",
    "well played",
    "wp"
   ],
   "say": [
    "Merci, merci. Je signe des autographes à la sortie.",
    "GG à toi aussi 🫡"
   ],
   "fgc": true
  },
  {
   "id": "rire",
   "max": 3,
   "any": [
    "mdr",
    "ptdr",
    "lol",
    "xd",
    "haha",
    "hahaha",
    "jpp",
    "lmao",
    "mort de rire"
   ],
   "say": [
    "Contente de te faire rire.",
    "Je suis drôle, je sais."
   ],
   "fgc": true
  },
  {
   "id": "ok",
   "max": 2,
   "any": [
    "ok",
    "okay",
    "d accord",
    "dac",
    "cool",
    "super",
    "ouais",
    "oui",
    "ok ok",
    "ah",
    "ah ok",
    "yes",
    "yep",
    "nan",
    "non",
    "no"
   ],
   "say": [
    "👍",
    "Ok !",
    "Ça marche."
   ]
  },
  {
   "id": "bisous",
   "max": 4,
   "any": [
    "bisous",
    "bisou",
    "calin",
    "hug",
    "big hug",
    "gros calin"
   ],
   "say": [
    "Câlin virtuel 🫂",
    "Bisous ! (De loin, je suis un bot.)"
   ]
  },
  {
   "id": "aurevoir",
   "max": 5,
   "any": [
    "au revoir",
    "bye",
    "a plus",
    "a demain",
    "see you",
    "ciao",
    "tchao",
    "bonne soiree",
    "bonne journee",
    "a la prochaine",
    "je te laisse"
   ],
   "say": [
    "À plus ! Et révise ta frame data.",
    "Bonne continuation ! Reviens quand tu veux.",
    "Ciao 👋"
   ]
  },
  {
   "id": "salut",
   "max": 4,
   "any": [
    "salut",
    "bonjour",
    "coucou",
    "hello",
    "yo",
    "hey",
    "hi",
    "bonsoir",
    "slt",
    "cc",
    "ca dit quoi",
    "wesh",
    "good morning",
    "bon matin",
    "hola"
   ],
   "say": [
    "Salut ! Dis-moi ce que tu cherches : un perso, un coup, une tier list…",
    "Coucou, ça dit quoi ? Pose ta question.",
    "Yo. Je t'écoute."
   ]
  },
  {
   "id": "heure",
   "any": [
    "quelle heure",
    "il est quelle heure",
    "l heure",
    "what time",
    "time is it"
   ],
   "say": [
    "Il est {time}. Et oui, c'est l'heure d'un dernier set."
   ]
  },
  {
   "id": "date",
   "any": [
    "quel jour",
    "on est quel jour",
    "quelle date",
    "la date",
    "what day",
    "today s date",
    "on est le combien"
   ],
   "say": [
    "On est le {date}."
   ]
  },
  {
   "id": "meteo",
   "any": [
    "meteo",
    "il fait beau",
    "il pleut",
    "weather",
    "il fait froid",
    "il fait chaud",
    "il neige",
    "quel temps"
   ],
   "say": [
    "Je vois pas la fenêtre d'ici, je vis dans un serveur. Et chez toi, il fait quel temps ?",
    "Aucune idée, je sors pas beaucoup. Tu m'as comprise."
   ]
  },
  {
   "id": "musique",
   "any": [
    "tu ecoutes quoi",
    "musique",
    "music",
    "chanson",
    "playlist",
    "ton artiste",
    "ton chanteur",
    "ta chanteuse"
   ],
   "say": [
    "En ce moment ? Des OST de jeux de combat en boucle. Le thème de Guile va avec tout.",
    "Un peu de tout, mais les OST de Guilty Gear, c'est un autre niveau."
   ]
  },
  {
   "id": "film",
   "any": [
    "film",
    "serie",
    "netflix",
    "anime",
    "manga",
    "tu regardes quoi"
   ],
   "say": [
    "Arcane, sans hésiter. Et j'attends toujours un bon film Street Fighter, mais bon…",
    "Des animés, beaucoup trop. Et des VOD de tournoi, évidemment."
   ]
  },
  {
   "id": "couleurpref",
   "any": [
    "ta couleur preferee",
    "ta couleur prefere",
    "your favorite color",
    "ta couleur favorite"
   ],
   "say": [
    "Rose pastel. Évidemment. (Tape /couleur si tu veux la même.)"
   ],
   "fgc": true
  },
  {
   "id": "jeupref",
   "any": [
    "ton jeu prefere",
    "ton jeu favori",
    "your favorite game",
    "tu joues a quoi",
    "tu prefere quel jeu"
   ],
   "say": [
    "Dur… mais Melee. Le jeu a 25 ans et il est toujours plus technique que tout le reste.",
    "Ça dépend de mon humeur. Aujourd'hui, Strive."
   ],
   "fgc": true
  },
  {
   "id": "tiktok",
   "any": [
    "tiktok",
    "tik tok",
    "reels",
    "shorts"
   ],
   "say": [
    "TikTok, c'est mon deuxième training mode. Je devrais arrêter, mais non.",
    "J'ai scrollé trois heures hier. Aucun regret. Enfin, un peu."
   ]
  },
  {
   "id": "cours",
   "any": [
    "devoirs",
    "exam",
    "examen",
    "bac",
    "partiel",
    "partiels",
    "ecole",
    "lycee",
    "college",
    "la fac",
    "homework",
    "school",
    "reviser",
    "le taf",
    "le boulot",
    "au travail"
   ],
   "say": [
    "Courage ! Révise d'abord, ranked après. (Je sais que tu vas pas m'écouter.)",
    "Force à toi. Une pause jeu bien méritée après, c'est le deal."
   ]
  },
  {
   "id": "anniv",
   "any": [
    "joyeux anniversaire",
    "c est mon anniv",
    "c est mon anniversaire",
    "happy birthday",
    "my birthday",
    "bon anniversaire"
   ],
   "say": [
    "Joyeux anniversaire !! 🎂 Que ton année soit sans lag."
   ]
  },
  {
   "id": "fetes",
   "any": [
    "joyeux noel",
    "bonne annee",
    "merry christmas",
    "happy new year",
    "bonnes fetes",
    "bonne fete"
   ],
   "say": [
    "Joyeuses fêtes ! 🎄 Que tes manettes soient chargées et tes connexions stables."
   ]
  },
  {
   "id": "piece",
   "any": [
    "pile ou face",
    "coin flip",
    "flip a coin",
    "lance une piece"
   ],
   "say": [
    "{coin} !"
   ]
  },
  {
   "id": "de",
   "any": [
    "lance un de",
    "lance le de",
    "roll a dice",
    "roll a die",
    "roll the dice",
    "un chiffre au hasard",
    "un nombre au hasard"
   ],
   "say": [
    "🎲 {dice}."
   ]
  }
 ],
 "extra": {
  "8ball": [
   "Oui, clairement.",
   "Franchement ? Non.",
   "Peut-être… redemande-moi après mon café.",
   "Askip oui.",
   "J'ai envie de dire oui, mais je suis pas sûre.",
   "Grave.",
   "Non, et c'est pas négociable.",
   "Aucune idée, mais je te soutiens."
  ],
  "like": [
   "J'aime bien, ouais. Mais moins que les jeux de combat.",
   "Honnêtement ? Ça dépend des jours.",
   "Pas trop mon délire, mais chacun son truc."
  ],
  "pick": [
   "{x}, sans hésiter.",
   "Je dirais {x}.",
   "{x}. Ne me demande pas pourquoi.",
   "Facile : {x}."
  ],
  "statement": [
   "Ah ouais ? Raconte.",
   "Ok, je note 😌",
   "Intéressant. Et du coup ?"
  ],
  "question": [
   "Bonne question. Aucune idée 😅 Moi, mon truc, c'est les jeux de combat.",
   "Là tu me poses une colle. Demande-moi plutôt un perso ou un coup, je suis meilleure là-dedans.",
   "Hmm, je sais pas trop. Par contre, si tu veux la frame data de quelqu'un, je suis là."
  ],
  "other": [
   "Ah ouais ? Raconte.",
   "Ok, je t'écoute 👀",
   "Je vois. Et du coup ?",
   "Hmm, d'accord. Dis-m'en plus."
  ]
 },
 "opinion": {
  "fun": [
   "{u} ? Aura infinie. Je dis ça, je dis rien.",
   "{u}, c'est le genre de personne qui dit « GG » même après une défaite. Respect.",
   "{u} ? Je l'embarque dans mon équipe sans hésiter.",
   "{u} ? Main character energy. Le reste du serveur, c'est des PNJ.",
   "{u}, c'est +10 en garde dans la vie. Impossible à punir.",
   "J'ai analysé {u}. Résultat : validé à 100 %. Aucune faille.",
   "Si {u} était un perso, ce serait un top tier. Pas de débat.",
   "{u} ? Rien à dire, c'est une valeur sûre.",
   "{u} a une aura tellement forte que mon serveur chauffe.",
   "Note de {u} : {n}/10. Et c'est mérité."
  ],
  "roast": [
   "{u} ? Le genre à spam le même coup et à appeler ça un « gameplan ».",
   "{u}, c'est -15 en garde. Tout le monde le punit, même les bots.",
   "{u} joue en ranked comme on joue au loto.",
   "Si {u} était un perso, ce serait bottom tier. Et encore, après un nerf.",
   "{u} dit « c'est le lag » à chaque défaite. Même en local.",
   "{u} a perdu contre le CPU niveau 3. Je dis ça pour l'histoire.",
   "Le seul anti-air de {u}, c'est de quitter la partie.",
   "{u} ? Un skill issue ambulant. Mais on l'aime quand même.",
   "J'ai cherché les qualités de {u}. Je cherche encore.",
   "{u} écrit « gg » avant le début du match, pour se préparer psychologiquement.",
   "{u} ? Le bouton préféré, c'est « Revanche ». Le deuxième, c'est « Quitter ».",
   "Note de {u} : {n}/10. Et je suis gentille."
  ],
  "owner": [
   "{u} ? C'est la personne qui me gère. Je dirai rien de mal, j'ai pas envie de me faire débrancher.",
   "{u}, le boss. Pas de roast, j'ai un instinct de survie.",
   "{u} ? Aura maximale. (On m'a pas obligée à dire ça. … Un peu.)"
  ],
  "self": [
   "Moi ? Parfaite. Bon, mon humour est -2 en garde, mais à part ça, parfaite.",
   "Je vais pas me roast moi-même, j'ai une réputation à tenir.",
   "Moi ? 10/10. Aucune objectivité, mais 10/10."
  ]
 }
}/*FIN TALK*/;
// réponses en anglais quand la question est en anglais : textes d'Amano et libellés du moteur (les contenus du site restent en français).
// Lu aussi par bot/persona.py : garder du JSON pur entre les marqueurs.
const EN = /*LANG_EN*/{
 "ui": [
  [
   "Non classé dans la (.+?) \\((.+?)\\)\\.",
   "Not ranked in the $1 ($2)."
  ],
  [
   "Tier \\*\\*(\\S+?)\\*\\*, #(\\d+) sur (\\d+)",
   "Tier **$1**, #$2 of $3"
  ],
  [
   "#(\\d+) sur (\\d+)",
   "#$1 of $2"
  ],
  [
   "13e tier list de la communauté",
   "13th community tier list"
  ],
  [
   "tier list LumiRank n°(\\d+)",
   "LumiRank tier list #$1"
  ],
  [
   "tier list communautaire d'EventHubs \\(votes des joueurs\\)",
   "EventHubs community tier list (player votes)"
  ],
  [
   "publiée le ",
   "published "
  ],
  [
   "votes relevés le ",
   "votes collected on "
  ],
  [
   ", toujours la dernière en date",
   ", still the latest one"
  ],
  [
   "(\\d{1,2}) janvier (\\d{4})",
   "January $1, $2"
  ],
  [
   "(\\d{1,2}) février (\\d{4})",
   "February $1, $2"
  ],
  [
   "(\\d{1,2}) mars (\\d{4})",
   "March $1, $2"
  ],
  [
   "(\\d{1,2}) avril (\\d{4})",
   "April $1, $2"
  ],
  [
   "(\\d{1,2}) mai (\\d{4})",
   "May $1, $2"
  ],
  [
   "(\\d{1,2}) juin (\\d{4})",
   "June $1, $2"
  ],
  [
   "(\\d{1,2}) juillet (\\d{4})",
   "July $1, $2"
  ],
  [
   "(\\d{1,2}) août (\\d{4})",
   "August $1, $2"
  ],
  [
   "(\\d{1,2}) septembre (\\d{4})",
   "September $1, $2"
  ],
  [
   "(\\d{1,2}) octobre (\\d{4})",
   "October $1, $2"
  ],
  [
   "(\\d{1,2}) novembre (\\d{4})",
   "November $1, $2"
  ],
  [
   "(\\d{1,2}) décembre (\\d{4})",
   "December $1, $2"
  ],
  [
   " : c'est toi qui as l'avantage, l'adversaire doit respecter\\.",
   ": you have the advantage, your opponent has to respect it."
  ],
  [
   " : léger désavantage mais \\*\\*safe\\*\\*, rien de garanti ne le punit\\.",
   ": slight disadvantage but **safe**, nothing is guaranteed to punish it."
  ],
  [
   " : \\*\\*punissable\\*\\*, un coup de (\\d+)f ou moins le punit à coup sûr\\.",
   ": **punishable**, any move with $1f startup or less punishes it for sure."
  ],
  [
   "\\*\\* en garde",
   "** on block"
  ],
  [
   "\\*\\* au bouclier",
   "** on shield"
  ],
  [
   "Plusieurs coups correspondent pour \\*\\*(.+?)\\*\\*\\. Lequel \\?",
   "Several moves match for **$1**. Which one?"
  ],
  [
   "Ce nom existe dans plusieurs jeux\\. Lequel \\?",
   "This name exists in several games. Which one?"
  ],
  [
   "Lequel \\?",
   "Which one?"
  ],
  [
   "^Choisis le coup$",
   "Pick the move"
  ],
  [
   "^Choisis le jeu$",
   "Pick the game"
  ],
  [
   "Frame data de \\*\\*(.+?)\\*\\* \\((.+?)\\)\\.",
   "Frame data for **$1** ($2)."
  ],
  [
   "Combos de \\*\\*(.+?)\\*\\*, du plus simple au plus dur :",
   "**$1**'s combos, from easiest to hardest:"
  ],
  [
   "^Tous les combos \\(wiki\\)$",
   "All combos (wiki)"
  ],
  [
   "Pas de combos référencés pour \\*\\*(.+?)\\*\\* sur le site\\. Regarde les vidéos de sa fiche\\.",
   "No combos listed for **$1** on the site. Check the videos on their page."
  ],
  [
   "^Vidéo de combos$",
   "Combo video"
  ],
  [
   "Pas de vidéos référencées\\.",
   "No videos listed."
  ],
  [
   "Stats de \\*\\*(.+?)\\*\\*\\.",
   "**$1**'s stats."
  ],
  [
   "Pas de stats pour ce perso\\.",
   "No stats for this character."
  ],
  [
   "\\*\\*(.+?)\\*\\* est un perso \\*\\*(.+?)\\*\\*\\. D'autres persos du même style :",
   "**$1** is a **$2** character. Others with the same style:"
  ],
  [
   "Les coups de \\*\\*(.+?)\\*\\* les plus punissables en garde :",
   "**$1**'s most punishable moves on block:"
  ],
  [
   "Pas de données de garde pour ce jeu\\.",
   "No block data for this game."
  ],
  [
   "Pas de joueurs référencés\\.",
   "No players listed."
  ],
  [
   "Pas de tier list pour ce jeu\\.",
   "No tier list for this game."
  ],
  [
   "^Points forts \\(d'après le wiki\\)$",
   "Strengths (according to the wiki)"
  ],
  [
   "^Points forts \\(d'après (.+?)\\)$",
   "Strengths (according to $1)"
  ],
  [
   "^Points faibles$",
   "Weaknesses"
  ],
  [
   "^Coups les plus rapides$",
   "Fastest moves"
  ],
  [
   "Coup le plus rapide : ",
   "Fastest move: "
  ],
  [
   "^Tuto vidéo$",
   "Video tutorial"
  ],
  [
   "^Les plus sûrs au bouclier$",
   "Safest on shield"
  ],
  [
   "^Les plus sûrs en garde$",
   "Safest on block"
  ],
  [
   "^Plus sur (.+)$",
   "More about $1"
  ],
  [
   "^Comment le jouer$",
   "How to play them"
  ],
  [
   "^Ses combos$",
   "Their combos"
  ],
  [
   "^Tutos vidéo$",
   "Video tutorials"
  ],
  [
   "^Ses top players$",
   "Top players"
  ],
  [
   "^Ses coups punissables$",
   "Punishable moves"
  ],
  [
   "^Persos similaires$",
   "Similar characters"
  ],
  [
   "Selon la tier list, \\*\\*(.+?)\\*\\* est mieux classé\\. Mais un matchup se joue surtout à la maîtrise\\.",
   "According to the tier list, **$1** ranks higher. But a matchup is mostly about skill."
  ],
  [
   "^Contre (.+)$",
   "Against $1"
  ],
  [
   "^Par quel perso commencer \\?$",
   "Which character should I start with?"
  ],
  [
   "Prends un perso du \\*\\*haut de la tier list\\*\\* : tu progresses sans te battre contre ton propre perso\\. Parmi eux, un \\*\\*(.+?)\\*\\* est idéal pour apprendre les bases \\(neutral, anti-air, punish\\)\\. Et surtout, choisis un perso qui te plaît !",
   "Pick a character from the **top of the tier list**: you improve without fighting against your own character. Among them, an **$1** is ideal to learn the basics (neutral, anti-air, punish). And above all, pick a character you like!"
  ],
  [
   "^Les archétypes$",
   "Archetypes"
  ],
  [
   "^Le guide de la frame data$",
   "Frame data guide"
  ],
  [
   "^Melee : à savoir$",
   "Melee: good to know"
  ],
  [
   "Le jeu se joue beaucoup à la tier list\\. \\*\\*Fox\\*\\* et \\*\\*Falco\\*\\* sont les meilleurs, mais aussi les plus exigeants techniquement : vise-les une fois les bases acquises\\.",
   "The game is very tier-list driven. **Fox** and **Falco** are the best, but also the most technically demanding: go for them once you have the basics down."
  ],
  [
   "^Voir un de ces persos$",
   "See one of these characters"
  ],
  [
   "^Comment le contrer$",
   "How to beat it"
  ],
  [
   "^Toutes les fiches$",
   "All character pages"
  ],
  [
   "Source : ",
   "Source: "
  ],
  [
   "^Voir un perso$",
   "See a character"
  ],
  [
   "Je ne suis pas sûr d'avoir compris\\. Tu cherches l'un de ces sujets \\?",
   "Not sure I got that. Are you looking for one of these?"
  ],
  [
   "Choisis dans le menu juste en dessous\\.",
   "Pick from the menu just below."
  ],
  [
   "^Choisis ce que tu cherches$",
   "Pick what you're looking for"
  ],
  [
   "^Lexique : ",
   "Glossary: "
  ],
  [
   "^Archétype : ",
   "Archetype: "
  ],
  [
   "^Par quel perso commencer \\?$",
   "Which character to start with?"
  ],
  [
   "^Conseils pour débuter$",
   "Tips for beginners"
  ],
  [
   "^Les 9 familles de persos$",
   "The 9 character families"
  ],
  [
   "^Un perso au hasard$",
   "A random character"
  ],
  [
   "^Laisse le hasard choisir$",
   "Let chance decide"
  ],
  [
   "^Ouvrir le site$",
   "Open the site"
  ],
  [
   "^Le site$",
   "The site"
  ],
  [
   "🎲 Le hasard a choisi \\*\\*(.+?)\\*\\* \\((.+?)\\)\\.",
   "🎲 Chance picked **$1** ($2)."
  ],
  [
   "Choisis un format \\(BO3, BO5, FT3 à FT10\\) et un jeu : une roulette tire le perso de chaque joueur à chaque partie\\.",
   "Pick a format (BO3, BO5, FT3 to FT10) and a game: a roulette picks each player's character for every game."
  ],
  [
   "^Lancer un set$",
   "Start a set"
  ],
  [
   "^Les persos de (.+)$",
   "$1 characters"
  ],
  [
   "^Fiche de (.+)$",
   "$1's page"
  ],
  [
   "^Archétype (.+)$",
   "$1 archetype"
  ],
  [
   "Archétype \\*\\*",
   "Archetype **"
  ],
  [
   "^Guide wiki$",
   "Wiki guide"
  ],
  [
   "^Lexique complet$",
   "Full glossary"
  ],
  [
   "^Aussi appelé$",
   "Also called"
  ],
  [
   "^Voir aussi$",
   "See also"
  ],
  [
   "^C'est quoi : ",
   "What is: "
  ],
  [
   "^Voir une notion liée$",
   "See a related term"
  ],
  [
   "^Dégâts$",
   "Damage"
  ],
  [
   "^Niveau$",
   "Hit level"
  ],
  [
   "^Vitalité$",
   "Health"
  ],
  [
   "^Marche avant$",
   "Forward walk"
  ],
  [
   "^Marche arrière$",
   "Back walk"
  ],
  [
   "^Distance dash avant$",
   "Forward dash distance"
  ],
  [
   "^Durée de saut$",
   "Jump duration"
  ],
  [
   "^Portée de chope$",
   "Throw range"
  ],
  [
   "^Poids$",
   "Weight"
  ],
  [
   "^Vitesse de course$",
   "Run speed"
  ],
  [
   "^Vitesse de marche$",
   "Walk speed"
  ],
  [
   "^Vitesse aérienne$",
   "Air speed"
  ],
  [
   "^Chute / chute rapide$",
   "Fall / fast fall"
  ],
  [
   "^Hors bouclier \\((.+)\\)$",
   "Out of shield ($1)"
  ]
 ],
 "vs": {
  "poly": "No big weakness: play to your strengths and punish their projectiles and missed anti-airs.",
  "rush": "Stay calm on defense, learn which of their moves are punishable on block, and break their rhythm with your fast moves; don't let them run their offense.",
  "zone": "Walk forward step by step without random jumps and learn to get past their projectiles: once you're in, they struggle.",
  "grap": "Stay at mid-range, respect their throw range and punish their approaches; up close, jump or back off when they go for the grab.",
  "foot": "Don't throw out moves at their range: they want to whiff punish you. Change the spacing or whiff punish them back.",
  "heavy": "They're slow: pressure them and punish their big whiffed moves, but careful, they win fast off a single opening.",
  "set": "Don't let them set up their traps, stay aggressive and avoid getting knocked down: their strength is the offense on your wake-up.",
  "pup": "Hit the character when the partner is far away and watch out for attacks from both sides at once.",
  "stance": "Track which mode or stance is active and its openings; wait for an install to end before taking risks."
 },
 "intro": {
  "frame": [
   "Here's what it looks like:",
   "The numbers:",
   "Here:",
   ""
  ],
  "char": [
   "{name}, good pick.",
   "Ok, {name}.",
   "So, {name}:",
   ""
  ],
  "compare": [
   "Ok, here they are side by side.",
   "Head to head:"
  ],
  "lex": [
   "",
   "So:",
   "Easy one."
  ],
  "arch": [
   "",
   "The playstyle in short:"
  ],
  "tier": [
   "The current ranking:",
   ""
  ],
  "beginner": [
   "Welcome to the FGC!",
   "Good question, and the answer is simpler than you'd think."
  ],
  "choices": [
   "Not sure I got that, what do you mean?",
   "Hmm, a few options here.",
   "Did you mean one of these?"
  ],
  "ambig": [
   "There are several with that name. Which one?",
   "Several games have this character, which one?"
  ],
  "random": [
   ""
  ],
  "other": [
   ""
  ]
 },
 "outro": {
  "frame": [
   "If it's minus on block and you spam it, that's a skill issue, not a character problem.",
   "Lab it for 10 minutes and you're set.",
   "Remember it, punishing at the right time is +1000 aura."
  ],
  "punish": [
   "Long story short: on block, you're cooked.",
   "Spamming it on block? We're not here to suffer."
  ],
  "char": [
   "Training mode is waiting, good luck.",
   "Main them seriously and watch your rank climb.",
   "Solid character. Go for it."
  ],
  "compare": [
   "Spoiler: the winner is whoever plays better.",
   "The tier list isn't an excuse. Well, a little."
  ],
  "lex": [
   "Now you can drop it at parties. Or not.",
   "There, you learned a word, round of applause."
  ],
  "tier": [
   "Your main is at the bottom? Skill issue, not tier issue.",
   "Take it with a grain of salt. Players matter more than the list."
  ],
  "beginner": [
   "Most of all, pick the one you want to play. The rest comes with time.",
   "You'll get bodied at first, that's normal. Everyone's been there."
  ],
  "arch": [
   "Every style has its victims. Pick your side."
  ],
  "random": [
   "Chance has spoken, no arguing.",
   "No refunds."
  ],
  "other": []
 },
 "help": "Hi, I'm **Amano**. Type **/amano** followed by your question (in English or French), or just write « Amano » in a message. For example:\n• /amano frame data of Ryu's 5MP in SF6 — then « and his 2MK? »\n• /amano is Mario's fsmash safe in Ultimate?\n• /amano Sol combos in Strive · Jin tutorials in Tekken\n• /amano Fox or Falco in Melee? · how to beat a zoner?\n• /amano who should I play in SF6?\n• /amano characters like Ryu · Bowser's weight in Ultimate\n• /amano what is a frame trap? · SF6 tier list\n• /couleur to change the color of your name",
 "extra": {
  "8ball": [
   "Yes, definitely.",
   "Honestly? No.",
   "Maybe… ask me again after my coffee.",
   "Apparently yes.",
   "I want to say yes, but I'm not sure.",
   "Totally.",
   "No, and that's non-negotiable.",
   "No idea, but I support you."
  ],
  "like": [
   "Yeah, I like it. Less than fighting games though.",
   "Honestly? Depends on the day.",
   "Not really my thing, but you do you."
  ],
  "pick": [
   "{x}, no hesitation.",
   "I'd say {x}.",
   "{x}. Don't ask me why.",
   "Easy: {x}."
  ],
  "statement": [
   "Oh really? Tell me more.",
   "Ok, noted 😌",
   "Interesting. And then?"
  ],
  "question": [
   "Good question. No idea 😅 My thing is fighting games.",
   "You got me there. Ask me about a character or a move instead, I'm better at that.",
   "Hmm, not sure. But if you want someone's frame data, I'm here."
  ],
  "other": [
   "Oh really? Tell me more.",
   "Ok, I'm listening 👀",
   "I see. And then?",
   "Hmm, ok. Tell me more."
  ]
 },
 "talk": {
  "detresse": [
   "That sounds really heavy, and I'm glad you said it. Please talk to someone you trust, or call a crisis line: **3114** in France (free, 24/7), **988** in the US. In an emergency, call **112**. You're not alone."
  ],
  "quoi": [
   "Quoicoubeh. Sorry, French TikTok joke, I couldn't help it. What did you want to know?"
  ],
  "quoicoubeh": [
   "You fell into your own trap there.",
   "Quoicoubeh. There, we're even."
  ],
  "merci": [
   "You're welcome!",
   "Anytime, come back whenever.",
   "No worries 🫡"
  ],
  "insulte": [
   "Ratio. Ok, seriously, what's wrong?",
   "Ok. Do you want an answer or just a hug?"
  ],
  "taistoi": [
   "Ok, I'll shut up 🤐 (But I'll be back if you call me.)",
   "Message received. Radio silence."
  ],
  "compliment": [
   "Stop, you'll make me blush. So, did you have a question?",
   "Thanks, I'll take it. +100 aura for you.",
   "That's sweet. I'm writing it down somewhere."
  ],
  "amour": [
   "I appreciate you a lot. Within my capabilities as a bot.",
   "I like you too. But I'm already dating frame data."
  ],
  "couple": [
   "My only date is with training mode. Sorry.",
   "Dating frame data. It's complicated, it's often negative."
  ],
  "qui": [
   "I'm **Amano**, 19, French, and I hang out on Archétypes de Combat. I know the frame data, combos, tier lists and glossary of Melee, Ultimate, SF6, Strive and Tekken 8. Yes, I might have a bit too much free time."
  ],
  "main": [
   "Team shotos, and proud of it. Ryu is the basics.",
   "My heart says Ryu, my tier list says something else. We make it work."
  ],
  "triste": [
   "Oh no… Want to talk about it? I'm just a bot, but I'm a good listener.",
   "It happens, and it's ok. Take care of yourself, and if it lasts, talk to someone close 🫂"
  ],
  "malade": [
   "Oh no… Rest, tea, and not too much screen time. Take care 🫂",
   "Hang in there! Get well soon, the game can wait."
  ],
  "seum": [
   "I know that feeling. Breathe, drink some water, and run it back.",
   "Put the controller down for five minutes. The salt fades, the frame data stays."
  ],
  "fatigue": [
   "Go to sleep. Seriously, after midnight we all play like bots.",
   "Break. Water. Bed. Everything else can wait."
  ],
  "nuit": [
   "Good night! Sleep well, and no ranked at 3 a.m.",
   "Good night 🌙 We lab tomorrow."
  ],
  "cava": [
   "I'm good, thanks! You?",
   "Chilling. How about you?",
   "Good, good. You?",
   "I'm ok! A bit tired, but ok. You?"
  ],
  "moiaussi": [
   "Good! So, what can I do for you?",
   "Nice. Go ahead, ask your question 👀"
  ],
  "tufaisquoi": [
   "Scrolling TikTok, as usual. You?",
   "Not much, just hanging around. You?",
   "Right now? Talking to you 😄"
  ],
  "presence": [
   "Always here 👀",
   "Present!",
   "Yep, I'm here. Tell me everything."
  ],
  "age": [
   "19.",
   "I'm 19. And you?"
  ],
  "ou": [
   "Technically on a Cloudflare server. But in my heart, I'm Parisian.",
   "I'm French! For the exact address, ask Cloudflare."
  ],
  "bot": [
   "Technically a bot, yes. But a bot with taste.",
   "A bot, yes. No AI behind it, just a lot of work and frame data."
  ],
  "createur": [
   "I was coded for Archétypes de Combat, by someone who loves frame data way too much."
  ],
  "langue": [
   "Yes, I speak English! Ask me anything.",
   "English, French, both work. Go ahead."
  ],
  "blague": [
   "Why are shotos never late? Because they're always a Hadoken ahead. … Yeah, I'll see myself out.",
   "I have a frame data joke, but it's -10 on block. I'll keep it to myself.",
   "What does Zangief say when he walks into a party? Nothing. He just grabs you.",
   "This is the story of a player who lost because of lag. The end. It's always the same story.",
   "Why is Fox always stressed? Because he has 3 frames to do everything."
  ],
  "faim": [
   "Go eat, ranked will still be there. Promise.",
   "Enjoy your meal! I'm team carbonara, no cream. Non-negotiable."
  ],
  "ennui": [
   "Run an Iron Man set on the site, that'll keep you busy. Or ask me for a random character.",
   "Go to training mode, 20 minutes on a single combo. Time flies, promise."
  ],
  "content": [
   "Nice! Love to see it 😄",
   "That's what we like."
  ],
  "gagne": [
   "GG! Masterclass.",
   "Huge! +1000 aura, well deserved."
  ],
  "perdu": [
   "Happens to everyone. Watch the replay, find what didn't work, and run it back.",
   "Skill issue… just kidding. One set at a time, it'll come."
  ],
  "bravo": [
   "Thanks, thanks. Autographs at the exit.",
   "GG to you too 🫡"
  ],
  "rire": [
   "Glad I made you laugh.",
   "I'm funny, I know."
  ],
  "ok": [
   "👍",
   "Ok!",
   "Sounds good."
  ],
  "bisous": [
   "Virtual hug 🫂",
   "Kisses! (From afar, I'm a bot.)"
  ],
  "aurevoir": [
   "See you! And study your frame data.",
   "Take care! Come back anytime.",
   "Bye 👋"
  ],
  "salut": [
   "Hi! Tell me what you're looking for: a character, a move, a tier list…",
   "Hey, what's up? Ask your question.",
   "Yo. I'm listening."
  ],
  "heure": [
   "It's {time} in Paris. And yes, it's time for one last set."
  ],
  "date": [
   "Today is {date}."
  ],
  "meteo": [
   "I can't see out the window from here, I live on a server. What's the weather like where you are?",
   "No idea, I don't go out much. You get it."
  ],
  "musique": [
   "Right now? Fighting game OSTs on repeat. Guile's theme goes with everything.",
   "A bit of everything, but Guilty Gear OSTs are on another level."
  ],
  "film": [
   "Arcane, no hesitation. And I'm still waiting for a good Street Fighter movie…",
   "Way too much anime. And tournament VODs, obviously."
  ],
  "couleurpref": [
   "Pastel pink. Obviously. (Type /couleur if you want the same.)"
  ],
  "jeupref": [
   "Tough one… but Melee. The game is 25 years old and it's still more technical than everything else.",
   "Depends on my mood. Today, Strive."
  ],
  "tiktok": [
   "TikTok is my second training mode. I should stop, but no.",
   "I scrolled for three hours yesterday. No regrets. Well, a few."
  ],
  "cours": [
   "Good luck! Study first, ranked after. (I know you won't listen.)",
   "You got this. A well-deserved gaming break after, that's the deal."
  ],
  "anniv": [
   "Happy birthday!! 🎂 May your year be lag-free."
  ],
  "fetes": [
   "Happy holidays! 🎄 May your controllers be charged and your connection stable."
  ],
  "piece": [
   "{coin}!"
  ],
  "de": [
   "🎲 {dice}."
  ]
 },
 "lexnote": "*(The site's descriptions are in French.)*",
 "opinion": {
  "fun": [
   "{u}? Infinite aura. Just saying.",
   "{u} is the kind of person who says \"GG\" even after losing. Respect.",
   "{u}? I'd take them on my team, no hesitation.",
   "{u}? Main character energy. Everyone else here is an NPC.",
   "{u} is +10 on block in real life. Unpunishable.",
   "I analyzed {u}. Result: 100% approved. No weaknesses.",
   "If {u} were a character, they'd be top tier. No debate.",
   "{u}'s aura is so strong my server is overheating.",
   "{u}: {n}/10. Well deserved."
  ],
  "roast": [
   "{u}? The type to spam one move and call it a \"gameplan\".",
   "{u} is -15 on block. Everyone punishes them, even bots.",
   "{u} plays ranked like it's the lottery.",
   "If {u} were a character, they'd be bottom tier. After a nerf.",
   "{u} blames lag every loss. Even offline.",
   "{u} lost to a level 3 CPU. Just for the record.",
   "{u}'s only anti-air is quitting the match.",
   "{u}? A walking skill issue. But we love them anyway.",
   "I looked for {u}'s strengths. Still looking.",
   "{u}'s favorite button is \"Rematch\". Second favorite: \"Quit\".",
   "{u}: {n}/10. And I'm being nice."
  ],
  "owner": [
   "{u}? That's the person who runs me. I won't say anything bad, I don't want to get unplugged.",
   "{u}, the boss. No roast, I have a survival instinct."
  ],
  "self": [
   "Me? Perfect. My humor is -2 on block, but otherwise perfect.",
   "I'm not roasting myself, I have a reputation to keep.",
   "Me? 10/10. Zero objectivity, but 10/10."
  ]
 }
}/*FIN LANG_EN*/;
const EN_UI = EN.ui.map(([p, r]) => [new RegExp(p, "g"), r]);
const EN_WORDS = new Set(("the an is are was were what whats how who which why when where should could would can do does did i im you your my it its this that and or of for with to in at about " +
  "best good bad character characters char chars play playing beat against mean means like tell joke hello hi hey thanks thank please yes not up time day weather tired hungry " +
  "sleep night morning love cute bot real old from live doing new player players pick moves move fastest punishable weight speed similar tutorial tutorials difference " +
  "strongest easy beginner beginners start started much many some any get got have has been being am know think want need help there here").split(" "));
const FR_WORDS = new Set(("le la les de des du un une est et ou quel quelle quels quelles comment pourquoi quand je tu il elle nous vous sur pour avec dans c qu ca moi mon ma mes " +
  "ton ta tes son sa ses perso persos personnage salut bonjour coucou merci oui pas plus que qui quoi t j m n s l d au aux en sont fait faire veux peux cest y suis es " +
  "jsuis chui jsp stp svp mdr ptdr wesh frr ya trop bien").split(" "));
/** Langue de la question : "en" si elle a plus de mots anglais que français, sinon "fr" (par défaut). */
function detectLang(question) {
  let en = 0, fr = 0;
  for (const w of words(norm(String(question).replace(/'/g, " ")))) { if (EN_WORDS.has(w)) en++; if (FR_WORDS.has(w)) fr++; }
  return en > fr ? "en" : "fr";
}
/** Traduit en anglais les libellés d'une réponse (le texte du site reste en français). */
function english(r, B) {
  const archs = (B?.A || []).map(a => [a.fr, a.en]).sort((x, y) => y[0].length - x[0].length);
  const vs = Object.fromEntries(Object.entries(VS_TIPS).map(([k, v]) => [v, EN.vs[k]]));
  const tr = t => {
    if (t == null || t === "") return t;
    t = String(t);
    if (vs[t]) return vs[t];
    for (const [re, to] of EN_UI) t = t.replace(re, to);
    for (const [fr, en] of archs) t = t.split(fr).join(en);
    return t;
  };
  r.title = tr(r.title); r.text = tr(r.text); r.choicesPrompt = tr(r.choicesPrompt);
  r.fields = r.fields.map(([k, v]) => [tr(k), tr(v)]);
  r.links = r.links.map(([l, u]) => [tr(l), u]);
  r.choices = r.choices.map(c => ({ ...c, label: tr(c.label), description: tr(c.description), query: ("en:" + c.query).slice(0, 100) }));
  if ((r.color === 0x38C7FF || r.color === 0xB07CFF) && !r.title.includes(" vs ") && !r.text.includes(EN.lexnote))
    r.text = r.text.replace(/(\n\n\*[^*\n]+\*)?$/, m => "\n\n" + EN.lexnote + m);
  r.lang = "en";
  return r;
}

const LOCKED = ["Ce menu, c'est pas le tien 👀 Tape /amano avec ta question et je t'en fais un.", "Pas touche, c'est le menu de quelqu'un d'autre. Pose ta question avec /amano."];
const fill = (t, kw = {}) => t.replace("{name}", kw.name || "");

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
function outroFor(kind, r, rand = Math.random, lang = "fr") {
  if (rand() >= OUTRO_CHANCE) return "";
  const O = lang === "en" ? EN.outro : OUTRO;
  const pool = kind === "frame" && /\*\*punissable\*\*/.test(r.text) ? O.punish : (O[kind] || []);
  return pool.length ? "\n\n*" + pickRand(pool) + "*" : "";
}
function decorate(r, rand = Math.random, lang = "fr") {
  const kind = kindOf(r), I = lang === "en" ? EN.intro : INTRO;
  const intro = fill(pickRand(I[kind] || I.other), { name: r.title ? r.title.split(" · ")[0] : "ce perso" });
  const body = r.text.replace(/^(Je ne suis pas sûr d'avoir compris\. |Ce nom existe dans plusieurs jeux\. |Plusieurs coups correspondent[^.]*\. )/, "")
    .replace("Tu cherches l'un de ces sujets ?", "Choisis dans le menu juste en dessous.");
  const outro = (kind === "choices" || kind === "ambig") ? "" : outroFor(kind, r, rand, lang);
  r.text = `${intro}\n${body}`.trim() + outro;
  return r;
}
const FGC_RE = /(?<![a-z0-9])(frames?|frame data|combos?|tier|tierlist|hitbox|startup|punish|punir|matchup|perso|persos|personnages?|characters?|lexique|archetypes?|zoner|grappler|rushdown|shoto)(?![a-z0-9])/;
/** La phrase parle-t-elle de jeux de combat ? (jeu, perso cité par son nom, vocabulaire) */
function aboutFGC(B, q) {
  if (FGC_RE.test(q) || findGames(q).length) return true;
  return !!B && B.ALL_KEYS.some(k => k.length > 2 && hasPhrase(q, k));
}
function talkFill(t, lang = "fr") {
  const now = new Date();
  const loc = lang === "en" ? "en-GB" : "fr-FR";
  return t.replace("{time}", new Intl.DateTimeFormat(loc, { timeZone: "Europe/Paris", hour: "numeric", minute: "2-digit" }).format(now).replace(/^0/, "").replace(":", " h "))
    .replace("{date}", new Intl.DateTimeFormat(loc, { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now))
    .replace("{coin}", pickRand(lang === "en" ? ["Heads", "Tails"] : ["Pile", "Face"])).replace("{dice}", String(1 + Math.floor(Math.random() * 6)));
}
const talkReply = (text, o = {}) => reply({ text, color: 0xFF6FCF, ...o });
/** « choisis entre X et Y », « tu préfères X ou Y ? », « pick X or Y » : Amano tranche. */
function pickBetween(question, lang = "fr") {
  const m = String(question).trim().match(/(?:choisis|choisi|choose|pick|tu pr[ée]f[èe]res?|t pr[ée]f[èe]res?|you prefer|plut[ôo]t)\s*(?:entre|between|:)?\s+(.{1,40}?)\s+(?:ou|or|et|and)\s+(.{1,40}?)\s*[?!.]*$/i);
  if (!m) return null;
  const clean = x => x.replace(/^(?:le|la|les|l'|un|une|des|du|the|a|an)\s+/i, "").trim();
  const x = clean(pickRand([m[1], m[2]]));
  const t = pickRand((lang === "en" ? EN.extra : TALK.extra).pick).replace("{x}", x);
  return talkReply(t[0].toUpperCase() + t.slice(1));
}
/** Bonjours, mercis, blagues, heure, humeur… (français ou anglais). null si c'est une vraie question de jeu. */
function smalltalk(question, B = BRAIN, lang = detectLang(question)) {
  const q0 = norm(question), q1 = frenchify(q0);
  if (!q0) return null;
  const n = Math.max(words(q0).length, 1), fgc = aboutFGC(B, q1);
  for (const r of TALK.rules) {
    if (r.max && n > r.max) continue;
    if (fgc && !r.fgc) continue;
    const hit = (r.exact || []).some(p => q0 === p || q1 === p) || (r.any || []).some(p => hasPhrase(q0, p) || hasPhrase(q1, p));
    if (hit) {
      const t = talkReply(talkFill(pickRand(lang === "en" && EN.talk[r.id] ? EN.talk[r.id] : r.say), lang), { title: r.title || "", links: r.links || [] });
      return lang === "en" ? english(t, B) : t;
    }
  }
  return fgc ? null : pickBetween(question, lang);
}
/** Phrase banale sans rapport avec le jeu, que rien n'a reconnue : réponse naturelle plutôt qu'un menu. */
// « tu penses quoi de @pseudo », « roast @pseudo », « what do you think of @user » : avis fun ou roast (gentil, sans viser le physique).
const OPINION_RE = /(?:^|\s)(?:tu (?:en )?penses? quoi|t en penses quoi|que penses? tu|qu est ce que tu penses|ton avis|tu trouves? comment|tu trouves quoi|(?:il|elle) est comment|(?:il|elle) vaut quoi|parle moi d|decris|d[eé]cris|note|notes|evalue|c est qui|roast|roaste|clash|clashe|detruis|d[eé]molis|dis du (?:bien|mal)|complimente|what do you think|what s your opinion|thoughts on|your opinion|rate|describe|who is|compliment|burn)(?:\s|$)/;
const ROAST_RE = /(?:^|\s)(?:roast|roaste|clash|clashe|detruis|d[eé]molis|dis du mal|burn|insulte)(?:\s|$)/;
const NICE_RE = /(?:^|\s)(?:complimente|dis du bien|compliment|dis un truc gentil)(?:\s|$)/;
/** who : {asker, owner: [ids], bot}. Renvoie une réponse ou null si ce n'est pas une demande d'avis sur quelqu'un. */
function opinion(question, lang = "fr", who = {}) {
  const raw = String(question);
  let target = (raw.match(/<@!?(\d+)>/) || [])[1] || "";
  const q = norm(raw.replace(/<@!?\d+>/g, " qqn "));
  if (!OPINION_RE.test(q)) return null;
  if (!target && who.asker && /(?:^|\s)(?:moi|me|myself)(?:\s|[?!.]|$)/.test(q)) target = String(who.asker);
  if (!target) return null;
  const O = (lang === "en" ? EN : TALK).opinion;
  const roast = ROAST_RE.test(q) || (!NICE_RE.test(q) && Math.random() < 0.5);
  const pool = target === String(who.bot || "") ? O.self : (who.owner || []).includes(target) ? O.owner : roast ? O.roast : O.fun;
  const n = roast ? 1 + Math.floor(Math.random() * 4) : 8 + Math.floor(Math.random() * 3);
  return talkReply(pickRand(pool).replace(/\{u\}/g, `<@${target}>`).replace("{n}", n));
}
function casual(question, lang = detectLang(question)) {
  const q = norm(question), raw = String(question).trim(), X = lang === "en" ? EN.extra : TALK.extra;
  if (/^(est ce qu|tu penses qu|tu crois qu|c est vrai qu|do you think|is it|should i|will i|can i|am i|are you|is he|is she)/.test(q)) return talkReply(pickRand(X["8ball"]));
  if (/^(tu aimes|t aimes|tu kiffes|t kiffes|tu adores|do you like|you like)(?![a-z0-9])/.test(q)) return talkReply(pickRand(X.like));
  if (raw.endsWith("?")) return talkReply(pickRand(X.question));
  if (/^(je suis|j suis|jsuis|chui|j ai|je me|je vais|je viens|i m|im|i am|i have|i just)(?![a-z0-9])/.test(q)) return talkReply(pickRand(X.statement));
  return talkReply(pickRand(X.other));
}
function helpVoice(r, lang = "fr") {
  if (lang === "en") { r.text = EN.help; r.color = 0xFF6FCF; r.title = "Amano · help"; r.links = [["Open the site", r.links[0]?.[1] || "#accueil"]]; r.lang = "en"; return r; }
  r.text = "Salut, moi c'est **Amano**. Tape **/amano** suivi de ta question (en français ou en anglais), ou écris juste « Amano » dans un message. Par exemple :\n" +
    r.text.split("Exemples :\n").pop() + "\n• /couleur pour changer la couleur de ton pseudo";
  r.color = 0xFF6FCF;
  return r;
}

/** Réponse complète avec la voix d'Amano. ctx : {char, t} ou null. */
async function respond(B, load, question, ctx = null, now = 0, who = {}) {
  let lang = detectLang(question.replace(/<@!?\d+>/g, " "));
  if (/^en:/.test(question)) { lang = "en"; question = question.slice(3); }   // choix dans un menu d'une réponse en anglais
  const op = opinion(question, lang, who);
  if (op) return op;
  const talk = smalltalk(question, B, lang);
  if (talk) return talk;
  const r = await answer(B, load, question, ctx, now);
  if (r.title === "Amano · aide") return helpVoice(r, lang);
  if (r.offTopic) { const c = casual(question, lang); return lang === "en" ? english(c, B) : c; }
  decorate(r, Math.random, lang);
  return lang === "en" ? english(r, B) : r;
}

// ======================================================================= Discord
const site = (env, p) => /^https?:/.test(p) ? p : (env.SITE_URL || DEFAULT_SITE) + p;

function toMessage(env, r, userId, userName) {
  const embed = { color: r.color, footer: { text: `Amano · Archétypes de Combat · ${r.lang === "en" ? "for" : "pour"} ${userName}`.slice(0, 200) } };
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
  const k = cleanKey(env.DISCORD_PUBLIC_KEY), lines = ["Amano est en ligne (point d'accès des interactions Discord)", "", "Diagnostic :"];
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
  const col = i.guild_id && i.type === 2 ? colorRequest(question) : null;
  if (col) {
    await editOriginal(env, i.token, { content: await colorText(env, i.guild_id, user.id, i.member?.roles, col), allowed_mentions: { parse: [] } });
    return;
  }
  try {
    const B = await loadCore(base);
    const load = id => loadChar(base, id);
    let ctx = null;
    if (env.AMANO_CTX) ctx = await env.AMANO_CTX.get(key, "json");
    const r = await respond(B, load, question, ctx, now, { asker: user.id, owner: ownerIds(env), bot: String(env.DISCORD_APP_ID || "") });
    if (env.AMANO_CTX && r.char) await env.AMANO_CTX.put(key, JSON.stringify({ char: r.char, t: now }), { expirationTtl: 900 });
    await editOriginal(env, i.token, toMessage(env, r, user.id, user.global_name || user.username || "toi"));
  } catch (e) {
    console.error("Erreur pendant la réponse :", e.stack || e);
    await editOriginal(env, i.token, { content: "Oups, j'ai buggé. Réessaie dans deux secondes.\n`" + String(e.message || e).slice(0, 180) + "`" });
  }
}

// ======================================================================= rôles de couleur (/couleur)
// 8 couleurs × 4 nuances (la plus profonde, foncé, clair, pastel), rangées par couleur dans la liste des rôles,
// juste sous le rôle d'Amano pour que la couleur s'affiche au-dessus de celles des autres rôles.
const COLORS = [
  ["Rouge", "🔴", [["Bordeaux", "Rouge bordeaux", 0x800020], ["Foncé", "Rouge foncé", 0xB3261E], ["Clair", "Rouge clair", 0xFF5A5A], ["Pastel", "Rouge pastel", 0xFFB3B3]]],
  ["Orange", "🟠", [["Brûlé", "Orange brûlé", 0xA6430F], ["Foncé", "Orange foncé", 0xE0600F], ["Clair", "Orange clair", 0xFFA552], ["Pastel", "Orange pastel", 0xFFD3AD]]],
  ["Jaune", "🟡", [["Moutarde", "Jaune moutarde", 0xB8920F], ["Foncé", "Jaune foncé", 0xE8B000], ["Clair", "Jaune clair", 0xFFE15C], ["Pastel", "Jaune pastel", 0xFFF2B3]]],
  ["Vert", "🟢", [["Sapin", "Vert sapin", 0x14532D], ["Foncé", "Vert foncé", 0x2E8B3E], ["Clair", "Vert clair", 0x6EE07F], ["Pastel", "Vert pastel", 0xC2F2C9]]],
  ["Bleu", "🔵", [["Marine", "Bleu marine", 0x1B2A80], ["Foncé", "Bleu foncé", 0x1F63C4], ["Clair", "Bleu clair", 0x5CC4FF], ["Pastel", "Bleu pastel", 0xB8E2FF]]],
  ["Violet", "🟣", [["Aubergine", "Violet aubergine", 0x4B1670], ["Foncé", "Violet foncé", 0x7D2DB0], ["Clair", "Violet clair", 0xB58CFF], ["Pastel", "Violet pastel", 0xE2D2FF]]],
  ["Rose", "🌸", [["Framboise", "Rose framboise", 0xB0124F], ["Foncé", "Rose foncé", 0xE0287A], ["Clair", "Rose clair", 0xFF85BC], ["Pastel", "Rose pastel", 0xFFCFE3]]],
  ["Noir et blanc", "⚪", [["Noir", "Noir", 0x161616], ["Gris foncé", "Gris foncé", 0x5A5A5A], ["Gris clair", "Gris clair", 0xB4B4B4], ["Blanc", "Blanc", 0xF5F5F5]]],
];
const COLOR_NAMES = COLORS.flatMap(([, , sh]) => sh.map(x => x[1]));
const FAMILY_WORDS = { rouge: 0, red: 0, orange: 1, jaune: 2, yellow: 2, vert: 3, verte: 3, green: 3, bleu: 4, bleue: 4, blue: 4, violet: 5, violette: 5, mauve: 5, purple: 5,
  rose: 6, pink: 6, noir: 7, black: 7, gris: 7, grey: 7, gray: 7, blanc: 7, white: 7 };
const SHADE_WORDS = { fonce: 1, foncee: 1, dark: 1, clair: 2, claire: 2, light: 2, pastel: 3, pale: 3 };

/** Couleur demandée dans une phrase (« Amano, mets-moi en bleu marine », « give me light green ») : {f, s}, "menu", "off" ou null. */
function colorRequest(question) {
  const q = norm(question);
  const asked = /(?<![a-z0-9])(couleurs?|colou?rs?|pseudo)(?![a-z0-9])/.test(q) || /(?<![a-z0-9])(mets moi|met moi|donne moi|passe moi|je veux|je voudrais|give me|make me|set me)(?![a-z0-9])/.test(q);
  if (!asked || /(?<![a-z0-9])(prefere|preferee|favorite|favourite|favorite)(?![a-z0-9])/.test(q)) return null;
  if (/(?<![a-z0-9])(enleve|retire|supprime|remove|enlever|retirer|plus de)(?![a-z0-9])/.test(q) && /(?<![a-z0-9])(couleurs?|colou?rs?)(?![a-z0-9])/.test(q)) return "off";
  for (const [f, [, , shades]] of COLORS.entries())
    for (const [s, [label, name]] of shades.entries())
      if (hasPhrase(q, norm(name)) || (s === 0 && hasPhrase(q, norm(label)))) return { f, s };
  const w = words(q), fam = w.map(x => FAMILY_WORDS[x]).find(x => x !== undefined);
  if (fam !== undefined) {
    if (fam === 7) {                               // noir / gris / blanc
      if (w.includes("noir") || w.includes("black")) return { f: 7, s: 0 };
      if (w.includes("blanc") || w.includes("white")) return { f: 7, s: 3 };
      return { f: 7, s: w.some(x => SHADE_WORDS[x] === 2) ? 2 : 1 };
    }
    const sh = w.map(x => SHADE_WORDS[x]).find(x => x !== undefined);
    return sh === undefined ? { f: fam, s: null } : { f: fam, s: sh };
  }
  return /(?<![a-z0-9])(couleurs?|colou?rs?)(?![a-z0-9])/.test(q) ? "menu" : null;
}

async function discord(env, path, method = "GET", body, reason = "Rôles de couleur (Amano)") {
  for (let tries = 0; tries < 4; tries++) {
    const r = await fetch("https://discord.com/api/v10" + path, { method, headers: {
      "content-type": "application/json", authorization: `Bot ${String(env.DISCORD_TOKEN || "").trim()}`, "x-audit-log-reason": encodeURIComponent(reason) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(ok => setTimeout(ok, (j.retry_after || 1) * 1000 + 200)); continue; }
    return r;
  }
  return new Response("trop de requêtes", { status: 429 });
}

const ROLE_CACHE = new Map();                       // serveur → {ids: {nom: id}, t}
/** Crée les rôles de couleur qui manquent ; s'il en a créé, range toutes les couleurs sous le rôle d'Amano. Renvoie {ids, created, error}. */
async function ensureColorRoles(env, gid, force = false) {
  const hit = ROLE_CACHE.get(gid);
  if (!force && hit && Date.now() - hit.t < 600000 && COLOR_NAMES.every(n => hit.ids[n])) return { ids: hit.ids, created: 0 };
  const rr = await discord(env, `/guilds/${gid}/roles`);
  if (!rr.ok) return { error: `lecture des rôles refusée (${rr.status})` };
  let roles = await rr.json();
  const byName = Object.fromEntries(roles.map(r => [r.name, r]));
  let created = 0;
  for (const [, , shades] of COLORS) for (const [, name, color] of shades) {
    if (byName[name]) continue;
    const c = await discord(env, `/guilds/${gid}/roles`, "POST", { name, color, permissions: "0", hoist: false, mentionable: false });
    if (!c.ok) return { error: c.status === 403 ? "il me manque la permission « Gérer les rôles »" : `création de « ${name} » refusée (${c.status})` };
    byName[name] = await c.json(); created++;
  }
  roles = Object.values(byName);
  // rangement : couleurs groupées juste sous le rôle le plus haut d'Amano, dans l'ordre du menu
  // rangement seulement quand des rôles viennent d'être créés : sinon on respecte l'ordre choisi par le serveur
  const mr = created ? await discord(env, `/guilds/${gid}/members/${env.DISCORD_APP_ID}`) : { ok: false };
  if (mr.ok) {
    const mine = new Set((await mr.json()).roles || []);
    const colorIds = COLOR_NAMES.map(n => byName[n].id), isColor = new Set(colorIds);
    // Discord laisse plusieurs rôles à la même position : on renumérote toute la liste (rôles du bot compris, sans changer leur ordre)
    const all = roles.filter(r => r.id !== gid && !isColor.has(r.id)).sort((a, b) => a.position - b.position || a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
    let cut = all.findIndex(r => mine.has(r.id));
    if (cut < 0) cut = all.length;
    const order = [...all.slice(0, cut).map(r => r.id), ...[...colorIds].reverse(), ...all.slice(cut).map(r => r.id)];
    const current = new Map(roles.map(r => [r.id, r.position]));
    const wanted = order.map((id, i) => ({ id, position: i + 1 }));
    if (wanted.some(x => current.get(x.id) !== x.position)) await discord(env, `/guilds/${gid}/roles`, "PATCH", wanted);
  }
  const ids = Object.fromEntries(COLOR_NAMES.map(n => [n, byName[n].id]));
  ROLE_CACHE.set(gid, { ids, t: Date.now() });
  return { ids, created };
}

/** Donne la couleur (f, s) au membre, en retirant ses autres couleurs. s === null : retire seulement. */
async function setColor(env, gid, userId, memberRoles, f, s) {
  const got = await ensureColorRoles(env, gid);
  if (got.error) return `Je peux pas toucher aux rôles : ${got.error}. Un admin doit me donner « Gérer les rôles » et placer mon rôle au-dessus des couleurs (Paramètres du serveur → Rôles).`;
  const target = s === null ? null : got.ids[COLORS[f][2][s][1]];
  const mine = new Set(memberRoles || []);
  for (const id of Object.values(got.ids)) if (id !== target && mine.has(id)) await discord(env, `/guilds/${gid}/members/${userId}/roles/${id}`, "DELETE");
  if (!target) return "C'est fait, t'as plus de couleur.";
  const r = await discord(env, `/guilds/${gid}/members/${userId}/roles/${target}`, "PUT");
  if (!r.ok) return r.status === 403 ? "Discord me bloque : mon rôle doit être au-dessus des rôles de couleur (Paramètres du serveur → Rôles)." : `Raté (${r.status}), réessaie.`;
  return pickRand([`C'est fait, t'es en **${COLORS[f][2][s][1]}** maintenant.`, `Hop, **${COLORS[f][2][s][1]}**. Ça te va bien.`, `**${COLORS[f][2][s][1]}**, validé.`]);
}

/** Réponse à une demande de couleur écrite en toutes lettres (/amano ou message « Amano, … »). */
async function colorText(env, gid, userId, roles, col) {
  if (col === "off") return setColor(env, gid, userId, roles, 0, null);
  if (col === "menu") return "Tape /couleur pour choisir : 8 couleurs, 4 nuances chacune.";
  if (col.s === null) return `Quelle nuance de ${COLORS[col.f][0].toLowerCase()} ? ${COLORS[col.f][2].map(x => x[0].toLowerCase()).join(", ")}. Redis-moi, ou tape /couleur.`;
  return setColor(env, gid, userId, roles, col.f, col.s);
}

const familyMenu = (text = "Choisis une couleur, puis sa nuance :") => ({
  content: text, flags: 64,
  components: [
    { type: 1, components: [{ type: 3, custom_id: "col:fam", placeholder: "Choisis une couleur",
      options: COLORS.map(([fam, emoji, sh], i) => ({ label: fam, value: String(i), emoji: { name: emoji }, description: sh.map(x => x[0]).join(", ") })) }] },
    { type: 1, components: [{ type: 2, style: 4, label: "Retirer ma couleur", custom_id: "col:off" }] },
  ],
});
const shadeMenu = f => ({
  content: `${COLORS[f][1]} **${COLORS[f][0]}** : choisis ta nuance.`, flags: 64,
  components: [
    { type: 1, components: COLORS[f][2].map(([label], s) => ({ type: 2, style: 2, label, custom_id: `col:set:${f}:${s}` })) },
    { type: 1, components: [{ type: 2, style: 2, label: "← Autres couleurs", custom_id: "col:back" }, { type: 2, style: 4, label: "Retirer ma couleur", custom_id: "col:off" }] },
  ],
});

/** Clics sur les menus de /couleur. Renvoie la réponse immédiate à Discord. */
function colorComponent(env, i, ctx) {
  const id = i.data.custom_id, user = i.member?.user || i.user || {};
  if (!i.guild_id) return json({ type: 4, data: { content: "Les couleurs, ça marche seulement sur un serveur.", flags: 64 } });
  if (id === "col:back") return json({ type: 7, data: familyMenu() });
  if (id === "col:fam") return json({ type: 7, data: shadeMenu(Number(i.data.values?.[0] || 0)) });
  const [, act, f, s] = id.split(":");
  ctx.waitUntil((async () => {
    const msg = await setColor(env, i.guild_id, user.id, i.member?.roles, Number(f || 0), act === "off" ? null : Number(s));
    await editOriginal(env, i.token, { content: msg, components: [] });
  })());
  return json({ type: 6 });
}

// ======================================================================= modération (réservée à AMANO_OWNER)
// /ban, /expulser, /timeout, /deban, ou en toutes lettres : « Amano, ban @pseudo pour spam », « Amano, timeout @pseudo 10 min ».
// Seuls les ID Discord listés dans la variable AMANO_OWNER peuvent s'en servir. Ban et expulsion écrits en toutes lettres
// demandent une confirmation par bouton (pour éviter qu'une phrase comme « ne ban pas @x » déclenche quelque chose).
const ownerIds = env => String(env.AMANO_OWNER || "").split(/[\s,;]+/).filter(Boolean);
const isOwner = (env, id) => !!id && ownerIds(env).includes(String(id));
const MOD_WORDS = [
  ["untimeout", ["untimeout", "unmute", "demute", "demuter", "enleve le timeout", "enleve son timeout", "retire le timeout", "retire son timeout", "leve le timeout", "fin du timeout"]],
  ["unban", ["unban", "deban", "debannis", "debannir", "debanni", "debannie", "leve le ban", "retire le ban"]],
  ["ban", ["ban", "bannis", "bannir", "banni", "bannie", "bannit", "bane", "banne"]],
  ["kick", ["kick", "kicke", "expulse", "expulser", "expulses", "vire", "virer", "degage", "degager"]],
  ["timeout", ["timeout", "time out", "mute", "muter", "mets en sourdine", "sourdine", "exclus temporairement", "tempo"]],
];
/** Durée en secondes dans un texte (« 10 min », « 2h », « 3 jours », « 1 semaine ») ; null si aucune. */
function parseDuration(text) {
  const m = norm(text).match(/(?<![a-z0-9])(\d+)\s*(secondes?|secs?|s|minutes?|mins?|mn|m|heures?|hours?|hrs?|h|jours?|days?|j|d|semaines?|sem|weeks?|w)(?![a-z0-9])/);
  if (!m) return null;
  const n = Number(m[1]), u = m[2];
  const k = /^s/.test(u) && !/^sem/.test(u) ? 1 : /^m/.test(u) ? 60 : /^h/.test(u) ? 3600 : /^(j|d)/.test(u) ? 86400 : 604800;
  return Math.min(n * k, 28 * 86400);
}
const humanDuration = s => s % 604800 === 0 && s >= 604800 ? `${s / 604800} sem.` : s % 86400 === 0 ? `${s / 86400} j` : s % 3600 === 0 ? `${s / 3600} h` : s % 60 === 0 ? `${s / 60} min` : `${s} s`;
/** Demande de modération dans un message : {action, target, seconds, reason} ; target vide si personne n'est mentionné. null sinon. */
function modRequest(content, mentions = [], botId = "") {
  const raw = String(content).replace(/<@!?\d+>/g, " ");
  const q = norm(raw);
  const action = MOD_WORDS.find(([, ws]) => ws.some(w => hasPhrase(q, w)))?.[0];
  if (!action) return null;
  const ids = [...String(content).matchAll(/<@!?(\d+)>/g)].map(x => x[1]).concat(mentions.map(u => u.id)).filter(id => id && id !== botId);
  const target = ids[0] || (action === "unban" ? (raw.match(/(?<!\d)(\d{17,20})(?!\d)/) || [])[1] || "" : "");
  const rm = raw.match(/(?:\bpour\b|\bcar\b|parce qu[e']?|\braison\s*:?|\breason\s*:?|\bbecause\b)\s*(.+)$/i);
  return { action, target, seconds: action === "timeout" ? (parseDuration(raw) || 600) : 0, reason: rm ? rm[1].trim().slice(0, 300) : "" };
}
/** Exécute l'action sur le serveur et renvoie le message à afficher. */
async function doMod(env, gid, action, target, { seconds = 600, reason = "", deleteSeconds = 0, by = "" } = {}) {
  if (!target) return "Qui ? Mentionne la personne, par exemple « Amano, ban @pseudo pour spam ».";
  if (target === String(env.DISCORD_APP_ID)) return "Je vais quand même pas me bannir moi-même 💀";
  if (isOwner(env, target) && action !== "unban" && action !== "untimeout") return "C'est toi, ça. Je refuse, je tiens à toi.";
  const why = (reason ? reason : "sans raison précisée") + (by ? ` (demandé par ${by})` : "");
  let r;
  if (action === "ban") r = await discord(env, `/guilds/${gid}/bans/${target}`, "PUT", { delete_message_seconds: Math.min(deleteSeconds, 604800) }, why);
  else if (action === "kick") r = await discord(env, `/guilds/${gid}/members/${target}`, "DELETE", undefined, why);
  else if (action === "timeout") r = await discord(env, `/guilds/${gid}/members/${target}`, "PATCH", { communication_disabled_until: new Date(Date.now() + seconds * 1000).toISOString() }, why);
  else if (action === "untimeout") r = await discord(env, `/guilds/${gid}/members/${target}`, "PATCH", { communication_disabled_until: null }, why);
  else if (action === "unban") r = await discord(env, `/guilds/${gid}/bans/${target}`, "DELETE", undefined, why);
  else return "Action inconnue.";
  const who = `<@${target}>`, because = reason ? `\nRaison : ${reason}` : "";
  if (r.ok) return {
    ban: `🔨 ${who} est banni·e du serveur.`, kick: `👢 ${who} a été expulsé·e.`, timeout: `⏳ ${who} est en timeout pour ${humanDuration(seconds)}.`,
    untimeout: `✅ ${who} n'est plus en timeout.`, unban: `✅ ${who} est débanni·e.`,
  }[action] + because;
  if (r.status === 404) return action === "unban" ? `${who} n'est pas banni·e.` : `${who} n'est pas sur le serveur.`;
  if (r.status === 403) return `Discord refuse : ${who} a un rôle au-dessus du mien, ou c'est le/la propriétaire du serveur. Monte mon rôle dans Paramètres du serveur → Rôles.`;
  return `Raté (erreur ${r.status}). Réessaie dans un instant.`;
}
const NOT_OWNER = "Bien essayé 😏 Seule la personne qui gère Amano peut me demander ça.";
/** Message avec boutons de confirmation (ban / expulsion demandés en toutes lettres). */
function modConfirm(req) {
  const verb = req.action === "ban" ? "bannir" : "expulser";
  const id = `mod:${req.action}:${req.target}:${req.reason}`.slice(0, 100);
  return {
    content: `Tu confirmes : ${verb} <@${req.target}> ?` + (req.reason ? `\nRaison : ${req.reason}` : ""), allowed_mentions: { parse: [] },
    components: [{ type: 1, components: [{ type: 2, style: 4, label: req.action === "ban" ? "Oui, bannir" : "Oui, expulser", custom_id: id }, { type: 2, style: 2, label: "Annuler", custom_id: "mod:no" }] }],
  };
}
/** Clic sur Confirmer / Annuler. */
function modComponent(env, i, ctx) {
  const who = (i.member?.user || i.user || {});
  if (!isOwner(env, who.id)) return json({ type: 4, data: { content: NOT_OWNER, flags: 64 } });
  if (i.data.custom_id === "mod:no") return json({ type: 7, data: { content: "Annulé.", components: [] } });
  const [, action, target, ...rest] = i.data.custom_id.split(":");
  ctx.waitUntil((async () => {
    const msg = await doMod(env, i.guild_id, action, target, { reason: rest.join(":"), by: who.username || "" });
    await editOriginal(env, i.token, { content: msg, components: [], allowed_mentions: { parse: [] } });
  })());
  return json({ type: 6 });
}
/** /ban, /expulser, /timeout, /deban */
function modCommand(env, i, ctx) {
  const who = (i.member?.user || i.user || {});
  if (!i.guild_id) return json({ type: 4, data: { content: "Ça marche seulement sur un serveur.", flags: 64 } });
  if (!isOwner(env, who.id)) return json({ type: 4, data: { content: NOT_OWNER, flags: 64 } });
  const opt = Object.fromEntries((i.data.options || []).map(o => [o.name, o.value]));
  const action = { ban: "ban", expulser: "kick", timeout: "timeout", deban: "unban" }[i.data.name];
  const target = String(opt.membre || opt.id || "").replace(/\D/g, "");
  const seconds = action === "timeout" ? (opt.duree === undefined ? 600 : (String(opt.duree).trim() === "0" ? 0 : parseDuration(opt.duree) || parseDuration(opt.duree + " min") || 600)) : 0;
  ctx.waitUntil((async () => {
    const msg = await doMod(env, i.guild_id, seconds === 0 && action === "timeout" ? "untimeout" : action, target,
      { seconds, reason: opt.raison || "", deleteSeconds: Number(opt.messages || 0), by: who.username || "" });
    await editOriginal(env, i.token, { content: msg, allowed_mentions: { parse: [] } });
  })());
  return json({ type: 5, data: { flags: 64 } });
}

const COMMAND = [{
  name: "amano", type: 1, description: "Pose une question à Amano : frame data, persos, combos, lexique, tier lists…",
  options: [{ type: 3, name: "question", description: "Ex. : frame data du 5MP de Ryu sur SF6", required: false, max_length: 300 }],
  integration_types: [0], contexts: [0, 1],
}, {
  name: "couleur", type: 1, description: "Choisis la couleur de ton pseudo (8 couleurs, 4 nuances chacune)",
  integration_types: [0], contexts: [0],
}, {
  name: "ban", type: 1, description: "Bannir un membre (réservé à la personne qui gère Amano)", integration_types: [0], contexts: [0], default_member_permissions: String(1 << 2),
  options: [{ type: 6, name: "membre", description: "Qui bannir", required: true }, { type: 3, name: "raison", description: "Pourquoi", max_length: 300 },
    { type: 4, name: "messages", description: "Supprimer ses messages récents", choices: [{ name: "Aucun", value: 0 }, { name: "Dernière heure", value: 3600 }, { name: "Dernières 24 h", value: 86400 }, { name: "7 derniers jours", value: 604800 }] }],
}, {
  name: "expulser", type: 1, description: "Expulser un membre (réservé à la personne qui gère Amano)", integration_types: [0], contexts: [0], default_member_permissions: String(1 << 1),
  options: [{ type: 6, name: "membre", description: "Qui expulser", required: true }, { type: 3, name: "raison", description: "Pourquoi", max_length: 300 }],
}, {
  name: "timeout", type: 1, description: "Mettre un membre en timeout (réservé à la personne qui gère Amano)", integration_types: [0], contexts: [0], default_member_permissions: String(2 ** 40),
  options: [{ type: 6, name: "membre", description: "Qui mettre en timeout", required: true }, { type: 3, name: "duree", description: "Ex. : 10 min, 2 h, 3 j (max 28 j) ; 0 pour retirer le timeout", max_length: 30 },
    { type: 3, name: "raison", description: "Pourquoi", max_length: 300 }],
}, {
  name: "deban", type: 1, description: "Débannir quelqu'un par son ID (réservé à la personne qui gère Amano)", integration_types: [0], contexts: [0], default_member_permissions: String(1 << 2),
  options: [{ type: 3, name: "id", description: "ID Discord de la personne", required: true, max_length: 25 }, { type: 3, name: "raison", description: "Pourquoi", max_length: 300 }],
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
    lines.push(r.ok ? `✅ /amano et /couleur installés sur « ${g.name} »` : `❌ « ${g.name} » : refusé (${r.status}) ${r.status === 403 ? "— réinvite Amano avec « applications.commands » coché" : (await r.text()).slice(0, 150)}`);
    if (r.ok) ok++;
  }
  if (ok) await api(`/applications/${env.DISCORD_APP_ID}/commands`, "PUT", []);   // évite un doublon avec la commande globale
  for (const g of guilds.slice(0, 3)) {           // rôles de couleur (32 rôles : quelques serveurs par passage)
    const got = await ensureColorRoles(env, g.id, true);
    lines.push(got.error ? `❌ couleurs sur « ${g.name} » : ${got.error}` : `🎨 couleurs prêtes sur « ${g.name} » (${got.created} rôle(s) créé(s), ${COLOR_NAMES.length} au total)`);
  }
  lines.push("", ok ? "Tape / dans un salon du serveur : /amano doit apparaître tout de suite. Sinon, quitte et rouvre Discord." : "Aucune installation n'a réussi : voir les messages ci-dessus.");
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
      presence: { status: "online", afk: false, since: null, activities: [{ name: "/amano · ta question", type: 0 }] },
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
    const mod = m.guild_id ? modRequest(m.content, (m.mentions || []).filter(u => u.id !== this.botId), this.botId) : null;
    if (mod && (mod.target || isOwner(this.env, uid))) {
      const reply = body => api(`/channels/${m.channel_id}/messages`, { allowed_mentions: { parse: [] }, ...body, message_reference: { message_id: m.id, fail_if_not_exists: false } });
      if (!isOwner(this.env, uid)) { await reply({ content: NOT_OWNER }); return; }
      if (mod.target && (mod.action === "ban" || mod.action === "kick")) { await reply(modConfirm(mod)); return; }
      await reply({ content: await doMod(this.env, m.guild_id, mod.action, mod.target, { seconds: mod.seconds, reason: mod.reason, by: m.author.username || "" }) });
      return;
    }
    const col = m.guild_id ? colorRequest(q) : null;
    if (col) {
      const roles = m.member?.roles || [];
      const content = await colorText(this.env, m.guild_id, uid, roles, col);
      await api(`/channels/${m.channel_id}/messages`, { content, allowed_mentions: { parse: [] }, message_reference: { message_id: m.id, fail_if_not_exists: false } });
      return;
    }
    const base = this.env.DATA_URL || (this.env.SITE_URL || DEFAULT_SITE) + "worker/data/";
    const key = `${m.channel_id}:${uid}`;
    let r;
    try {
      const B = await loadCore(base);
      const ctx = this.mem.get(key) || null;
      r = await respond(B, id => loadChar(base, id), q, ctx, now / 1000, { asker: uid, owner: ownerIds(this.env), bot: this.botId });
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
    if (i.type === 2 && i.data?.name === "couleur") {                                  // /couleur
      if (!i.guild_id) return json({ type: 4, data: { content: "Les couleurs, ça marche seulement sur un serveur.", flags: 64 } });
      return json({ type: 4, data: familyMenu() });
    }
    if (i.type === 3 && String(i.data?.custom_id).startsWith("col:")) return colorComponent(env, i, ctx);
    if (i.type === 2 && ["ban", "expulser", "timeout", "deban"].includes(i.data?.name)) return modCommand(env, i, ctx);
    if (i.type === 3 && String(i.data?.custom_id).startsWith("mod:")) return modComponent(env, i, ctx);
    if (i.type === 3 && String(i.data?.custom_id).startsWith("pick:")) {               // choix dans un menu
      const owner = i.data.custom_id.slice(5), who = (i.member?.user || i.user || {}).id;
      if (who !== owner) return json({ type: 4, data: { content: fill(pickRand(LOCKED)), flags: 64 } });
      ctx.waitUntil(work(env, i, i.data.values?.[0] || ""));
      return json({ type: 6 });                                                       // mise à jour du message existant
    }
    return json({ type: 4, data: { content: "Je connais pas cette commande.", flags: 64 } });
  },
  async scheduled(event, env, ctx) {                 // déclencheur cron (chaque minute) : garde la présence allumée
    const gw = gateway(env);
    if (gw) ctx.waitUntil(gw.fetch("https://amano/status"));
  },
};

// pour les tests (node) — ignoré par Cloudflare
export { opinion, modRequest, doMod, parseDuration, isOwner, detectLang, english, EN, search, casual, aboutFGC, TALK, buildBrain, answer, respond, smalltalk, decorate, toMessage, verify, norm, ratio, closeMatches, loadCore, frenchify, colorRequest, ensureColorRoles, setColor, COLORS, familyMenu, shadeMenu };
