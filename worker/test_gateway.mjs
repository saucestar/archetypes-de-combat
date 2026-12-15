// Test du Durable Object de présence, avec une fausse gateway Discord.
import fs from "node:fs";
import { AmanoGateway } from "./amano-worker.js";
const FAILS = [], ok = (c, m) => { console.log(c ? "OK   " : "ÉCHEC", m); if (!c) FAILS.push(m); };
class Storage { constructor() { this.m = new Map(); this.al = null; }
  async get(k) { return this.m.get(k); } async put(k, v) { this.m.set(k, structuredClone(v)); } async delete(k) { this.m.delete(k); }
  async getAlarm() { return this.al; } async setAlarm(t) { this.al = t; } }
class FakeWS { constructor() { this.sent = []; this.h = {}; } accept() { this.accepted = true; }
  send(s) { this.sent.push(JSON.parse(s)); } addEventListener(t, f) { this.h[t] = f; } close() { this.closed = true; }
  async emit(o) { await this.h.message({ data: JSON.stringify(o) }); await new Promise(r => setTimeout(r, 30)); } }
let sockets = [], posts = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (init.headers?.Upgrade === "websocket") { const ws = new FakeWS(); ws.url = url; sockets.push(ws); return { status: 101, webSocket: ws }; }
  if (url.startsWith("https://site.test/worker/data/")) return new Response(fs.readFileSync(new URL("./data/" + url.split("/worker/data/")[1], import.meta.url)));
  if (url.startsWith("https://discord.com/api/v10/")) { posts.push([url.split("/v10")[1], init.body && JSON.parse(init.body)]); return new Response("{}"); }
  throw new Error("fetch inattendu " + url);
};
const state = { storage: new Storage() };
const env = { DISCORD_TOKEN: "tok", SITE_URL: "https://site.test/" };
const gw = new AmanoGateway(state, env);
let st = await (await gw.fetch(new Request("https://amano/status"))).json();
const ws = sockets[0];
ok(ws && ws.accepted && ws.url.startsWith("https://gateway.discord.gg/?v=10"), "connexion ouverte à la gateway");
await ws.emit({ op: 10, d: { heartbeat_interval: 41250 } });
const ident = ws.sent.find(x => x.op === 2);
ok(ws.sent[0].op === 1 && ident && ident.d.intents === ((1 << 0) | (1 << 9) | (1 << 12) | (1 << 15)) && ident.d.presence.status === "online", "battement + identification avec présence « online » et lecture des messages");
await ws.emit({ op: 0, s: 1, t: "READY", d: { user: { id: "999", username: "Amano" }, session_id: "S1", resume_gateway_url: "wss://resume.discord.gg" } });
ok(gw.ready && (await state.storage.get("session")).id === "S1", "READY : session enregistrée");
// message « Amano, … »
await ws.emit({ op: 0, s: 2, t: "MESSAGE_CREATE", d: { id: "m1", channel_id: "c1", content: "Amano, nair de fox melee", author: { id: "u1", username: "alice" }, mentions: [] } });
let reply = posts.find(p => p[0] === "/channels/c1/messages");
ok(posts.some(p => p[0] === "/channels/c1/typing") && reply && reply[1].embeds[0].title === "Fox · Nair" && reply[1].message_reference.message_id === "m1", "« Amano, nair de fox melee » → réponse « Fox · Nair » en réponse au message");
ok(reply[1].components.some(r => r.components.some(c => c.style === 5)), "bouton de lien vers la fiche");
posts = [];
await ws.emit({ op: 0, s: 3, t: "MESSAGE_CREATE", d: { id: "m2", channel_id: "c1", content: "salut tout le monde", author: { id: "u2" }, mentions: [] } });
await ws.emit({ op: 0, s: 4, t: "MESSAGE_CREATE", d: { id: "m3", channel_id: "c1", content: "Amano salut", author: { id: "b1", bot: true }, mentions: [] } });
ok(posts.length === 0, "ignore les messages sans « Amano » et ceux des bots");
await new Promise(r => setTimeout(r, 4100));
await ws.emit({ op: 0, s: 5, t: "MESSAGE_CREATE", d: { id: "m4", channel_id: "c1", content: "amano et son dair ?", author: { id: "u1", username: "alice" }, mentions: [] } });
reply = posts.find(p => p[0] === "/channels/c1/messages");
ok(reply && reply[1].embeds[0].title.includes("Dair"), "mémoire de conversation : « et son dair ? » → Fox · Dair");
// battement : alarme
ws.sent = [];
await gw.alarm();
ok(ws.sent.some(x => x.op === 1 && x.d === 5), "alarme : battement envoyé avec le dernier numéro");
await gw.alarm();
ok(sockets.length === 2, "pas d'accusé de Discord → reconnexion");
const ws2 = sockets[1];
ok(ws2.url.startsWith("https://resume.discord.gg"), "reconnexion sur l'adresse de reprise");
await ws2.emit({ op: 10, d: { heartbeat_interval: 41250 } });
ok(ws2.sent.some(x => x.op === 6 && x.d.session_id === "S1") && !ws2.sent.some(x => x.op === 2), "reprise de session (pas de nouvelle identification)");
// fermeture 4014 : intent non activé
await ws2.h.close({ code: 4014, reason: "Disallowed intents" });
ok(await state.storage.get("noContent") === true && !(await state.storage.get("session")), "4014 : passe en mode sans lecture des messages");
await gw.alarm();
const ws3 = sockets[2]; await ws3.emit({ op: 10, d: { heartbeat_interval: 41250 } });
ok(ws3.sent.find(x => x.op === 2)?.d.intents === 0, "nouvelle identification sans intents : Amano reste en ligne");
// fermeture 4004 : jeton refusé → arrêt
await ws3.h.close({ code: 4004, reason: "Authentication failed" });
await gw.alarm();
ok(sockets.length === 3 && (await state.storage.get("stop")), "4004 : arrêt (pas de boucle de reconnexion)");
// limite d'identifications
await state.storage.delete("stop");
await state.storage.put("ident", { day: new Date().toISOString().slice(0, 10), n: 900 });
await gw.alarm(); const ws4 = sockets.at(-1); await ws4.emit({ op: 10, d: { heartbeat_interval: 41250 } });
ok(!ws4.sent.some(x => x.op === 2), "limite de 900 identifications par jour respectée");
st = await (await gw.fetch(new Request("https://amano/reset"))).json();
ok(Array.isArray(st.journal) && st.journal.length > 0, "page d'état : " + st.journal.slice(-3).join(" | "));
console.log(`\n${FAILS.length} échec(s)`);
process.exit(FAILS.length ? 1 : 0);
