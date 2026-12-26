// Test de bout en bout du Worker : requêtes signées comme Discord, données servies depuis le disque.
import fs from "node:fs";
import worker from "./amano-worker.js";
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const pub = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex");
const env = { DISCORD_PUBLIC_KEY: pub, DISCORD_APP_ID: "999", SITE_URL: "https://site.test/" };
const patches = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith("https://site.test/worker/data/")) {
    const f = new URL("./data/" + url.split("/worker/data/")[1], import.meta.url);
    return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response("", { status: 404 });
  }
  if (url.startsWith("https://discord.com/api/v10/webhooks/999/")) { patches.push(JSON.parse(init.body)); return new Response("{}"); }
  throw new Error("fetch inattendu " + url);
};
async function signed(body, ts) {
  const sig = Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, new TextEncoder().encode(ts + body))).toString("hex");
  return new Request("https://amano.workers.dev/", { method: "POST", body, headers: { "x-signature-ed25519": sig, "x-signature-timestamp": ts } });
}
async function call(obj, { sign = true } = {}) {
  const body = JSON.stringify(obj), ts = String(Math.floor(Date.now() / 1000));
  const sig = Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, new TextEncoder().encode(ts + body))).toString("hex");
  const req = new Request("https://amano.workers.dev/", { method: "POST", body, headers: { "x-signature-ed25519": sign ? sig : "00".repeat(64), "x-signature-timestamp": ts } });
  const waits = [];
  const res = await worker.fetch(req, env, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  return [res.status, await res.json().catch(() => null)];
}
const alice = { id: "111", username: "alice", global_name: "Alice" }, bob = { id: "222", username: "bob" };
let [s, j] = await call({ type: 1 }); console.log("PING :", s, JSON.stringify(j));
[s] = await call({ type: 1 }, { sign: false }); console.log("fausse signature :", s);
[s, j] = await call({ type: 2, token: "tok", channel_id: "c1", member: { user: alice }, data: { name: "amano", options: [{ name: "question", value: "frame data du 5MP de Ryu sur SF6" }] } });
let m = patches.at(-1);
console.log("/amano :", s, "réponse différée type", j.type, "| titre :", m.embeds[0].title, "| champs :", m.embeds[0].fields.map(f => f.name + "=" + f.value).join(", "), "| bouton :", m.components.at(-1).components[0].url);
console.log("   texte :", m.embeds[0].description.replace(/\n/g, " / ").slice(0, 160));
[s, j] = await call({ type: 2, token: "tok", channel_id: "c1", member: { user: alice }, data: { name: "amano", options: [{ name: "question", value: "ryu" }] } });
m = patches.at(-1); const sel = m.components[0].components[0];
console.log("menu :", sel.custom_id, sel.options.map(o => o.label + " -> " + o.value).join(" | "));
[s, j] = await call({ type: 3, token: "tok2", member: { user: bob }, data: { custom_id: sel.custom_id, values: [sel.options[0].value] } });
console.log("Bob clique :", j.type, "éphémère =", j.data.flags === 64, "|", j.data.content.slice(0, 70));
const before = patches.length;
[s, j] = await call({ type: 3, token: "tok3", channel_id: "c1", member: { user: alice }, data: { custom_id: sel.custom_id, values: [sel.options[0].value] } });
console.log("Alice clique :", j.type, "(mise à jour) ->", patches.length > before ? patches.at(-1).embeds[0].title : "rien");
[s, j] = await call({ type: 2, token: "tok", member: { user: alice }, data: { name: "amano", options: [] } });
console.log("/amano sans question :", patches.at(-1).embeds[0].description.slice(0, 80).replace(/\n/g, " "));
// page /setup : enregistre la commande sur chaque serveur du bot
const calls = [];
const prevFetch = globalThis.fetch;
let guildsReply = [{ id: "g1", name: "Archétypes de Combat" }];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.endsWith("/users/@me")) return new Response(JSON.stringify({ id: "999", username: "Amano" }));
  if (url.endsWith("/users/@me/guilds")) return new Response(JSON.stringify(guildsReply));
  if (url.includes("/applications/999/")) { calls.push([init.method, url.split("/applications/999")[1], JSON.parse(init.body).length]); return new Response("[]"); }
  return fakeGuild(url, init) || prevFetch(url, init);
};
// faux serveur Discord : rôles, membres, attribution
const G = { roles: [{ id: "g1", name: "@everyone", position: 0 }, { id: "r-ult", name: "Ultimate", position: 1 }, { id: "r-pro", name: "Elle", position: 1 }, { id: "r-amano", name: "Amano", position: 2 }, { id: "r-boss", name: "Shudokan", position: 3 }],
  members: { "999": ["r-amano"], "u1": ["r-ult"] }, next: 100, log: [] };
function fakeGuild(url, init) {
  const m = url.match(/\/api\/v10\/guilds\/g1(\/.*)$/); if (!m) return null;
  const path = m[1], method = init.method || "GET", body = init.body ? JSON.parse(init.body) : null;
  G.log.push(method + " " + path);
  if (path === "/roles" && method === "GET") return new Response(JSON.stringify(G.roles));
  if (path === "/roles" && method === "POST") { const r = { id: String(G.next++), name: body.name, color: body.color, position: 1 }; G.roles.push(r); return new Response(JSON.stringify(r)); }
  if (path === "/roles" && method === "PATCH") { if (!body.some(x => x.id === "r-amano")) return new Response('{"code":50013}', { status: 400 }); for (const { id, position } of body) G.roles.find(r => r.id === id).position = position; return new Response("[]"); }
  let mm = path.match(/^\/members\/(\w+)$/); if (mm) return new Response(JSON.stringify({ roles: G.members[mm[1]] || [] }));
  mm = path.match(/^\/members\/(\w+)\/roles\/(\w+)$/);
  if (mm) { const list = G.members[mm[1]] ||= []; if (method === "PUT") list.push(mm[2]); else G.members[mm[1]] = list.filter(x => x !== mm[2]); return new Response(null, { status: 204 }); }
  return new Response("{}", { status: 404 });
}
let res = await worker.fetch(new Request("https://amano.workers.dev/setup"), { ...env, DISCORD_TOKEN: "tokentest" }, { waitUntil() {} });
console.log("/setup :\n" + await res.text() + "\n  appels : " + JSON.stringify(calls));
{
  const pos = Object.fromEntries(G.roles.map(r => [r.name, r.position]));
  const colors = G.roles.filter(r => /^\d+$/.test(r.id)).sort((a, b) => b.position - a.position).map(r => r.name);
  const okRoles = colors.length === 32 && colors[0] === "Rouge bordeaux" && colors[3] === "Rouge pastel" && colors[4] === "Orange brûlé" && colors.at(-1) === "Blanc"
    && pos["Amano"] === pos["Rouge bordeaux"] + 1 && pos["Shudokan"] > pos["Amano"] && pos["Ultimate"] < pos["Blanc"];
  console.log(okRoles ? "OK    32 rôles de couleur créés et rangés par couleur sous Amano" : "ÉCHEC rôles de couleur : " + colors.slice(0, 6).join(", ") + " " + JSON.stringify(pos));
  if (!okRoles) process.exitCode = 1;
  // /couleur : menu des couleurs (privé), puis nuances, puis attribution
  const envC = { ...env, DISCORD_TOKEN: "tokentest" };
  const ctxC = { waits: [], waitUntil(p) { this.waits.push(p); } };
  const post = async i => { const b = JSON.stringify(i), ts = String(Math.floor(Date.now() / 1000)); const r = await worker.fetch(await signed(b, ts), envC, ctxC); return r.json(); };
  let j1 = await post({ type: 2, token: "tc", guild_id: "g1", member: { user: { id: "u1" }, roles: ["r-ult"] }, data: { name: "couleur" } });
  let j2 = await post({ type: 3, token: "tc", guild_id: "g1", member: { user: { id: "u1" }, roles: ["r-ult"] }, data: { custom_id: "col:fam", values: ["4"] } });
  const before = patches.length;
  let j3 = await post({ type: 3, token: "tc", guild_id: "g1", member: { user: { id: "u1" }, roles: ["r-ult"] }, data: { custom_id: "col:set:4:3" } });
  await Promise.all(ctxC.waits);
  const pastel = G.roles.find(r => r.name === "Bleu pastel").id;
  let j4 = await post({ type: 3, token: "tc", guild_id: "g1", member: { user: { id: "u1" }, roles: ["r-ult", pastel] }, data: { custom_id: "col:set:0:0" } });
  await Promise.all(ctxC.waits);
  const bord = G.roles.find(r => r.name === "Rouge bordeaux").id;
  const okC = j1.data.flags === 64 && j1.data.components[0].components[0].options.length === 8 && j2.type === 7 && j2.data.components[0].components.length === 4
    && j2.data.components[0].components.map(b => b.label).join() === "Marine,Foncé,Clair,Pastel" && j3.type === 6 && j4.type === 6
    && G.members.u1.includes(bord) && !G.members.u1.includes(pastel) && G.members.u1.includes("r-ult") && patches.length > before;
  console.log(okC ? "OK    /couleur : menu privé, 4 nuances, couleur donnée et l'ancienne retirée → " + patches.at(-1).content : "ÉCHEC /couleur " + JSON.stringify([j1.type, j2.type, j3.type, G.members.u1]));
  if (!okC) process.exitCode = 1;
}
guildsReply = [];
res = await worker.fetch(new Request("https://amano.workers.dev/setup"), { ...env, DISCORD_TOKEN: "tokentest" }, { waitUntil() {} });
console.log("/setup sans serveur :", (await res.text()).split("\n")[2].slice(0, 60));
res = await worker.fetch(new Request("https://amano.workers.dev/setup"), { ...env, DISCORD_TOKEN: "tokentest", DISCORD_APP_ID: "123" }, { waitUntil() {} });
console.log("/setup mauvais APP_ID :", (await res.text()).slice(0, 80));
res = await worker.fetch(new Request("https://amano.workers.dev/setup"), env, { waitUntil() {} });
console.log("/setup sans jeton :", (await res.text()).slice(0, 60));
res = await worker.fetch(new Request("https://amano.workers.dev/"), env, { waitUntil() {} });
console.log("diagnostic :\n" + await res.text());
res = await worker.fetch(new Request("https://amano.workers.dev/"), { DISCORD_PUBLIC_KEY: " " + pub + "\n" }, { waitUntil() {} });
console.log("clé avec espaces :", (await res.text()).split("\n").slice(3, 5).join(" / "));

res = await worker.fetch(new Request("https://amano.workers.dev/test?q=" + encodeURIComponent("nair de fox melee")), env, { waitUntil() {} });
console.log("/test :\n" + (await res.text()).split("\n").slice(0, 6).join("\n"));
