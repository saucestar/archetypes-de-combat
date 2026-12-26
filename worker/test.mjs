// Tests du Worker (sans Discord ni Cloudflare) : node worker/test.mjs
import fs from "node:fs";
import { buildBrain, answer, respond, smalltalk, ratio, closeMatches, toMessage } from "./amano-worker.js";
const D = new URL("./data/", import.meta.url);
const B = buildBrain(JSON.parse(fs.readFileSync(new URL("core.json", D))));
const load = async id => JSON.parse(fs.readFileSync(new URL(`c/${id}.json`, D)));
const FAILS = [];
// valeurs de référence calculées avec difflib (Python) : ratio("marht","marth"), ratio("abcabc","bcab"), ratio("jouer","joker")
for (const [x, y, want] of [["marht", "marth", 0.8], ["abcabc", "bcab", 0.8], ["jouer", "joker", 0.8], ["neutrall", "neutral", 14 / 15]]) {
  const got = ratio(x, y); if (Math.abs(got - want) > 1e-9) FAILS.push(`ratio ${x}/${y}=${got}`);
}
if (JSON.stringify(closeMatches("marht", ["marth", "mario", "martha", "mart", "roy", "march"], 3, 0.6)) !== JSON.stringify(["mart", "marth", "march"])) FAILS.push("closeMatches");
console.log(FAILS.length ? "ÉCHEC calcul de ressemblance" : "OK   calcul de ressemblance identique à Python");

async function check(q, ok, ctx = null, now = 0) {
  const r = await answer(B, load, q, ctx, now);
  const t = [r.title, r.text, ...r.fields.map(([k, v]) => k + " " + v), ...r.choices.map(c => c.label)].join(" ");
  const good = ok(r, t);
  if (!good) FAILS.push(q);
  console.log((good ? "OK   " : "ÉCHEC"), q, "→", (r.title || r.text).slice(0, 60).replace(/\n/g, " "));
  if (!good) console.log("      ", t.slice(0, 260).replace(/\n/g, " "));
  return r;
}
const has = (...w) => (r, t) => w.every(x => t.toLowerCase().includes(x.toLowerCase()));
const menu = (...w) => r => r.choices.length && w.every(x => r.choices.some(c => c.label.toLowerCase().includes(x.toLowerCase())));
await check("trouve la frame data du 5MP de Ryu sur SF6", has("5MP", "Startup", "-1"));
await check("nair de fox melee", has("Nair", "Startup"));
await check("fsmash de mario ultimate", has("Forward Smash", "Shield adv"));
await check("df1 de jin tekken", has("df+1", "i13"));
await check("ramlethal 2S", has("2S", "Startup"));
await check("up b de marth ultimate", has("Up B"));
await check("le 2HP de ryu sf6 est safe ?", has("punissable"));
await check("le 5LP de ryu sf6 est safe ?", has("safe"));
await check("coups punissables de ken sf6", has("punissables"));
await check("ryu", menu("SF6", "Ultimate"));
await check("marht melee", has("Marth"));
await check("kazuya", menu("Tekken", "Ultimate"));
let r = await check("5MP de Ryu SF6", has("5MP"));
let ctx = { char: r.char, t: 0 };
await check("et son 2MK ?", has("2MK"), ctx, 10);
await check("et ses combos ?", has("Combos de **Ryu**"), ctx, 20);
await check("et sur Ultimate ?", has("Ryu", "Ultimate"), ctx, 30);
await check("et son 2MK ?", (r, t) => !t.includes("2MK"), ctx, 9999);
const ctx2 = { char: "s-ryu", t: 0 };
await check("c'est quoi un frame trap", has("Frame trap"), ctx2, 5);
await check("par quel perso commencer", has("Polyvalent"), ctx2, 5);
await check("tier list strive", has("Tier list Strive"), ctx2, 5);
await check("combos de sol strive", has("Combos de **Sol"));
await check("tutos de jin tekken", has("youtube.com"));
await check("comment jouer giovanna strive", has("Points forts"));
await check("meilleurs joueurs de puff melee", has("Hungrybox"));
await check("poids de bowser ultimate", has("Poids"));
await check("persos comme ryu sf6", has("Polyvalent", "Ken"));
await check("Steve est où dans la tier list ultimate ?", has("S+", "#1"));
await check("fox ou falco sur melee ?", has("Fox vs Falco", "Contre"));
await check("ryu vs zangief sf6", has("Contre Zangief"));
await check("c'est quoi un frame trap", has("Frame trap", "counter"));
await check("c'est quoi l'okizeme", has("Okizeme"));
await check("whiff punish ça veut dire quoi", has("Whiff punish"));
await check("c'est quoi le neutrall", has("Neutral"));
await check("différence entre safe jump et meaty", has("Safe jump", "Meaty"));
await check("quels persos rushdown sur tekken", has("Rushdown", "Tekken 8", "contrer"));
await check("comment jouer contre un zoner", has("Zoner", "contrer"));
await check("tier list sf6", has("Tier list SF6", "Sagat"));
await check("meilleurs grapplers sur sf6", has("Grappler"));
await check("quel perso pour débuter sur sf6", has("Polyvalent", "SF6"));
await check("quel perso pour débuter sur melee", (r, t) => t.includes("Marth") && t.includes("Fox") && !["Yoshi", "Dr. Mario", "Game & Watch"].some(x => t.includes(x)));
await check("par quel perso commencer", r => r.choices.length > 0 && r.choices.every(c => { const [name, game] = c.label.split(" ("); const ch = B.ROSTER.find(x => x.n === name && game.startsWith(B.GAMES[x.g].n)); return ch && B.TIERLIST.c[ch.id][1] <= B.TIERLIST.src[ch.g][2] / 2; }));
await check("jsuis perdu je sais pas quoi jouer", has("Polyvalent"));
await check("un perso au hasard sur strive", has("hasard", "Strive"));
await check("iron man", has("Iron Man"));
await check("aide", has("Exemples"));
await check("un truc qui saute partout avec des projectiles", r => r.choices.length && !r.confident);
// anglais (et français écrit vite) : mêmes réponses qu'en français
await check("what is a frame trap", has("Frame trap"));
await check("ryu's cr.mk frame data sf6", has("2MK", "Startup"));
await check("is ryu 2HP safe on sf6", has("punissable"));
await check("best characters in sf6", has("Tier list SF6"));
await check("who should i play in strive", has("Par quel perso", "Strive"));
await check("how to beat a zoner", has("Zoner", "contrer"));
await check("fox or falco in melee", has("Fox vs Falco"));
await check("characters like ryu sf6", has("Terry"));
await check("what does okizeme mean", has("Okizeme"));
await check("Mario up special ultimate", has("Up B"));
await check("standing heavy kick ken sf6", has("5HK"));
await check("jumping medium punch ryu sf6", has("j.MP"));
await check("weight of bowser ultimate", has("Poids"));
await check("le poing moyen accroupi de ryu sf6", has("2MP"));
await check("c koi un frame trap", has("Frame trap"));
await check("jsp qui jouer sur sf6", has("Par quel perso"));
await check("smash vers le haut de mario ultimate", has("Up Smash"));
await check("dracaufeu ultimate", has("Dracaufeu"));
// personnalité : 19 ans, sans kaomojis ni « idol »
for (const [q, w] of [["salut", ""], ["hello", ""], ["merci !", ""], ["thanks", ""], ["t'es trop mignonne", ""], ["t'es qui ?", "19 ans"], ["who are you", "19"], ["quoi ?", "Quoicoubeh"], ["t'es nulle", ""]]) {
  const s = smalltalk(q); const good = !!s && s.text.includes(w) && !/idol|~|ω|✧/.test(s.text); if (!good) FAILS.push(q);
  console.log(good ? "OK   " : "ÉCHEC", q, "→", s?.text.slice(0, 50));
}
// phrases banales : vraie réponse (pas de menu), et le jeu garde la priorité dès qu'on en parle
{
  const { casual } = await import("./amano-worker.js");
  for (const [q, want] of [["ça va ?", null], ["raconte moi une blague", null], ["j'ai faim", null], ["il est quelle heure", " h "], ["on est quel jour", "202"],
    ["pile ou face", null], ["choisis entre pizza et sushi", null], ["bonne nuit", "nuit"], ["ma copine m'a quitté", null], ["je veux mourir", "3114"], ["how are you", null]]) {
    const s = smalltalk(q, B); const good = !!s && (!want || s.text.includes(want)); if (!good) FAILS.push("banal " + q);
    console.log(good ? "OK   " : "ÉCHEC", q, "→", s?.text.slice(0, 50));
  }
  for (const q of ["je suis nul sur sf6 quel perso prendre", "yo ryu sf6", "tu préfères Fox ou Falco ?", "j'ai perdu contre un zoner"]) {
    const r = await respond(B, load, q); const good = !!r.char || r.title.length > 0 || r.color !== 0xFF6FCF; if (!good) FAILS.push("jeu " + q);
    console.log(good ? "OK   " : "ÉCHEC", "le jeu d'abord :", q, "→", (r.title || r.text).slice(0, 40));
  }
  for (const q of ["tu connais Angèle ?", "il fait beau aujourd'hui", "mon chat est malade", "est-ce que je devrais dormir ?"]) {
    const r = await respond(B, load, q); const good = !r.choices.length && r.color === 0xFF6FCF; if (!good) FAILS.push("hors sujet " + q);
    console.log(good ? "OK   " : "ÉCHEC", "hors sujet sans menu :", q, "→", r.text.slice(0, 50));
  }
  await check("un truc qui saute partout avec des projectiles", r => r.choices.length && !r.offTopic);
}
// avis fun / roast sur quelqu'un
{
  const { opinion } = await import("./amano-worker.js");
  const w = { asker: "5", owner: ["9"], bot: "7" };
  for (const [q, want] of [["tu penses quoi de <@123>", "<@123>"], ["roast <@123>", "<@123>"], ["what do you think of <@123>", "<@123>"], ["roast moi", "<@5>"],
    ["tu penses quoi de <@9>", "<@9>"], ["tu penses quoi de ryu", null], ["<@123> a gagné", null]]) {
    const r = opinion(q, "fr", w); const good = want === null ? r === null : !!r && r.text.includes(want);
    if (!good) FAILS.push("avis " + q); console.log(good ? "OK   " : "ÉCHEC", "avis :", q, "→", r?.text);
  }
  const boss = opinion("roast <@9>", "fr", w).text, me = opinion("roast <@7>", "fr", w).text;
  const g = /boss|gère|débrancher|Aura/.test(boss) && /Moi|moi-même/.test(me); if (!g) FAILS.push("avis propriétaire / elle-même");
  console.log(g ? "OK   " : "ÉCHEC", "pas de roast du propriétaire ni d'elle-même");
}
// modération : lecture des demandes écrites (l'exécution est réservée à AMANO_OWNER)
{
  const { modRequest, isOwner } = await import("./amano-worker.js");
  const T = "<@123456789012345678>";
  for (const [q, a, sec] of [[`ban ${T} pour spam`, "ban", 0], [`expulse ${T}`, "kick", 0], [`timeout ${T} 2h`, "timeout", 7200], [`mute ${T}`, "timeout", 600],
    [`enlève le timeout de ${T}`, "untimeout", 0], ["deban 123456789012345678", "unban", 0], ["frame data de ryu", null, 0], ["mets moi en bleu", null, 0]]) {
    const r = modRequest(q, [], "999"); const good = a === null ? r === null : r && r.action === a && r.seconds === sec && r.target === "123456789012345678";
    if (!good) FAILS.push("modération " + q); console.log(good ? "OK   " : "ÉCHEC", "modération :", q, "→", JSON.stringify(r));
  }
  const g = isOwner({ AMANO_OWNER: "111111111111111111" }, "111111111111111111") && !isOwner({ AMANO_OWNER: "111111111111111111" }, "1") && !isOwner({}, "1");
  if (!g) FAILS.push("propriétaire"); console.log(g ? "OK   " : "ÉCHEC", "seul le propriétaire peut modérer");
}
// réponses en anglais quand on écrit en anglais (et le français reste en français)
{
  const { detectLang } = await import("./amano-worker.js");
  for (const [q, lang] of [["how are you", "en"], ["what is a frame trap", "en"], ["ryu sf6", "fr"], ["ça va ?", "fr"], ["c'est quoi un frame trap", "fr"], ["who should i play in strive", "en"], ["tier list sf6", "fr"]]) {
    const good = detectLang(q) === lang; if (!good) FAILS.push("langue " + q); console.log(good ? "OK   " : "ÉCHEC", "langue :", q, "→", detectLang(q));
  }
  const en = async (q, ...want) => {
    const r = await respond(B, load, q); const t = [r.title, r.text, ...r.fields.flat(), r.choicesPrompt, ...r.choices.map(c => c.label)].join(" ");
    const good = want.every(w => t.includes(w)) && !/ en garde|Coups les plus|punissable\b|Par quel perso|Choisis/.test(t) && r.choices.every(c => c.query.startsWith("en:"));
    if (!good) FAILS.push("anglais " + q); console.log(good ? "OK   " : "ÉCHEC", "en anglais :", q, "→", t.replace(/\n/g, " ").slice(0, 70));
  };
  await en("how are you");
  await en("is ryu 2HP safe in sf6", "on block", "punishable");
  await en("who should i play in melee", "Which character", "Marth");
  await en("fox or falco in melee", "ranks higher", "Against");
  await en("best characters in sf6", "Source:", "Sagat");
  await en("what is a frame trap", "Frame trap", "See also");
  await en("Bowser weight in ultimate", "Weight");
  await en("do you know Taylor Swift?");
  const fr = await respond(B, load, "le 2HP de ryu sf6 est safe ?");
  const good = fr.text.includes("punissable") && fr.lang !== "en"; if (!good) FAILS.push("reste en français"); console.log(good ? "OK   " : "ÉCHEC", "une question en français reste en français");
  const pick = await respond(B, load, "en:guide Marth Smash Melee");
  const g2 = pick.lang === "en" && pick.title.startsWith("Marth") && !pick.text.includes("Several moves"); if (!g2) FAILS.push("menu en anglais"); console.log(g2 ? "OK   " : "ÉCHEC", "un choix dans un menu anglais reste en anglais →", pick.title);
}
for (const q of ["frame data de ryu", "le perso le plus nul de sf6", "fox ou falco"]) { const good = smalltalk(q) === null; if (!good) FAILS.push("bavardage " + q); console.log(good ? "OK   " : "ÉCHEC", "pas du bavardage :", q); }
{
  const { decorate } = await import("./amano-worker.js");
  const plain = decorate(await answer(B, load, "5MP de Ryu SF6"), () => 0.99), ref = decorate(await answer(B, load, "2HP de Ryu SF6"), () => 0);
  const good = !plain.text.includes("\n\n*") && /\n\n\*.+\*$/.test(ref.text) && plain.text.includes("-1");
  console.log(good ? "OK   " : "ÉCHEC", "références rares (pas de phrase de fin la plupart du temps) :", ref.text.split("\n").pop()); if (!good) FAILS.push("outro");
}
r = await respond(B, load, "5MP de Ryu SF6");
const msg = toMessage({}, r, "111", "Alice");
const good = msg.embeds[0].fields[0].name === "Startup" && msg.components.at(-1).components[0].url.endsWith("#c-s-ryu") && r.text.includes("-1");
console.log(good ? "OK   " : "ÉCHEC", "message Discord (embed, bouton de lien, voix d'Amano)"); if (!good) FAILS.push("toMessage");
r = await respond(B, load, "ryu");
const sel = toMessage({}, r, "111", "Alice").components[0].components[0];
const g2 = sel.type === 3 && sel.custom_id === "pick:111" && sel.options.length === 2;
console.log(g2 ? "OK   " : "ÉCHEC", "menu réservé à l'auteur (custom_id pick:111)"); if (!g2) FAILS.push("menu");
console.log(`\n${FAILS.length} échec(s)` + (FAILS.length ? " : " + FAILS.join(" | ") : ""));
process.exit(FAILS.length ? 1 : 0);
