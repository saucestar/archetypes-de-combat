// Extrait de index.html les données dont le bot a besoin (archétypes, lexique, colonnes de frame data,
// tier lists, jeux) et les écrit dans bot/site_data.json. À relancer après chaque mise à jour du site :
//   node bot/export_data.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
function grab(name) {
  const start = html.indexOf(`const ${name}=`);
  if (start < 0) throw new Error(`constante ${name} introuvable dans index.html`);
  let i = html.indexOf("=", start) + 1, depth = 0, str = null;
  for (; i < html.length; i++) {
    const c = html[i];
    if (str) { if (c === "\\") { i++; continue } if (c === str) str = null; continue }
    if (c === '"' || c === "'" || c === "`") { str = c; continue }
    if ("[{(".includes(c)) depth++;
    else if ("]})".includes(c)) depth--;
    else if (c === ";" && depth === 0) break;
  }
  return html.slice(start, i + 1);
}
const names = ["GAMES", "COLS", "A", "LEXCAT", "LEX", "GDESC", "TIERLIST"];
const ctx = {};
vm.runInNewContext(names.map(grab).join("\n") + `\n__out={${names.join(",")}};`, ctx);
const o = ctx.__out;
o.A = o.A.map(({ id, fr, en, desc }) => ({ id, fr, en, desc }));
fs.writeFileSync(path.join(__dirname, "site_data.json"), JSON.stringify(o));
console.log("site_data.json :", Object.fromEntries(names.map(n => [n, Array.isArray(o[n]) ? o[n].length : Object.keys(o[n]).length])));
