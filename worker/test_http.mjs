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
  return prevFetch(url, init);
};
let res = await worker.fetch(new Request("https://amano.workers.dev/setup"), { ...env, DISCORD_TOKEN: "tokentest" }, { waitUntil() {} });
console.log("/setup :\n" + await res.text() + "\n  appels : " + JSON.stringify(calls));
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
