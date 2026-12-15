"""Recherche dans les données du site Archétypes de Combat, sans IA.

Tout vient des fichiers du site : data/roster.json, data/fd-*.json, data/guide-*.json
et bot/site_data.json (exporté de index.html par export_data.js).
`answer(question)` renvoie une Reply : une réponse, ou un menu de choix quand la question est ambiguë.
"""
from __future__ import annotations

import difflib
import json
import random
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# ------------------------------------------------------------------ outils texte
def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9+]+", " ", s.lower()).strip()


def squash(s: str) -> str:
    return norm(s).replace(" ", "")


def has_phrase(text: str, phrase: str) -> bool:
    """`phrase` apparaît dans `text` comme mot(s) entier(s) (textes déjà normalisés)."""
    return bool(phrase) and re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", text) is not None


# ------------------------------------------------------------------ données
SITE = json.loads((Path(__file__).parent / "site_data.json").read_text(encoding="utf-8"))
GAMES = SITE["GAMES"]                      # {m: {n, c, src}, ...}
COLS = SITE["COLS"]
ARCH = {a["id"]: a for a in SITE["A"]}
LEX = SITE["LEX"]                          # [terme, catégorie, définition, aussi appelé, voir aussi]
TIERS = SITE["TIERLIST"]
ROSTER = json.loads((DATA / "roster.json").read_text(encoding="utf-8"))
BYID = {c["id"]: c for c in ROSTER}
_FD: dict[str, dict] = {}
_GUIDE: dict[str, dict] = {}


def fd(g: str) -> dict:
    if g not in _FD:
        _FD[g] = json.loads((DATA / f"fd-{g}.json").read_text(encoding="utf-8"))
    return _FD[g]


def guide(g: str) -> dict:
    if g not in _GUIDE:
        _GUIDE[g] = json.loads((DATA / f"guide-{g}.json").read_text(encoding="utf-8"))
    return _GUIDE[g]


GAME_ALIASES = {
    "m": ["melee", "ssbm", "smash melee", "smash bros melee", "super smash bros melee"],
    "u": ["ultimate", "ssbu", "smash ultimate", "smash ult", "smash bros ultimate", "smash u"],
    "s": ["sf6", "sf 6", "street fighter 6", "street fighter", "street"],
    "g": ["strive", "ggst", "guilty gear", "guilty gear strive", "guilty", "gg"],
    "t": ["tekken 8", "tekken8", "t8", "tekken"],
}
GAME_NAMES = {"m": "Smash Melee", "u": "Smash Ultimate", "s": "Street Fighter 6", "g": "Guilty Gear Strive", "t": "Tekken 8"}

# surnoms courants (clé = id sans préfixe de jeu)
NICK = {
    "jigglypuff": ["puff", "jiggs", "rondoudou"], "captainfalcon": ["falcon", "cf", "capitaine falcon"],
    "iceclimbers": ["ics", "ice climbers", "ice climber"], "mrgamewatch": ["gnw", "g&w", "game and watch", "mr game and watch"],
    "mrgameandwatch": ["gnw", "g&w", "game and watch", "mr game and watch"], "donkeykong": ["dk", "donkey kong"],
    "younglink": ["yl", "ylink", "young link", "link enfant"], "drmario": ["doc", "drm", "dr mario", "docteur mario"],
    "zerosuitsamus": ["zss", "samus sans armure"], "kingdedede": ["dedede", "ddd", "roi dadidou"], "kingkrool": ["k rool", "krool"],
    "bayonetta": ["bayo"], "minmin": ["min min"], "rosalinaandluma": ["rosalina", "harmonie"], "pacman": ["pac man", "pac-man"],
    "ptcharizard": ["pt", "dresseur pokemon", "pokemon trainer"], "banjoandkazooie": ["banjo"],
    "nagoriyuki": ["nago"], "potemkin": ["pot", "potemkin"], "ramlethalvalentine": ["ram", "ramlethal"], "giovanna": ["gio"],
    "happychaos": ["hc", "happy chaos"], "goldlewisdickinson": ["goldlewis", "gl"], "kykiske": ["ky"], "solbadguy": ["sol"],
    "queendizzy": ["dizzy"], "ino": ["i no", "i-no"], "chippzanuff": ["chipp"], "milliarage": ["millia"], "anjimito": ["anji"],
    "leowhitefang": ["leo"], "elpheltvalentine": ["elphelt"], "jamkuradoberi": ["jam"], "sinkiske": ["sin"], "asukar": ["asuka"],
    "axllow": ["axl"], "jacko": ["jack o", "jack-o"], "bridget": ["bridget"],
    "deejay": ["dj", "dee jay"], "chunli": ["chun", "chun li"], "ehonda": ["honda", "e honda"], "mbison": ["bison", "dictator"],
    "zangief": ["gief"], "dhalsim": ["sim"], "jp": ["jp"], "cviper": ["viper", "c viper"],
    "deviljin": ["dvj", "devil jin"], "armorking": ["ak", "armor king"], "kunimitsu": ["kuni"], "dragunov": ["drag"],
    "fahkumram": ["fahk"], "miaryzo": ["mary", "miary zo"], "rogerjr": ["roger"], "ganondorf": ["ganon"],
    "miiswordfighter": ["epeiste mii", "mii epeiste"], "miibrawler": ["bagarreur mii", "mii bagarreur"], "miigunner": ["tireur mii", "mii tireur"],
}

_STOP = set(norm("""amano trouve trouver donne donner montre montrer moi la le les de des du un une sur dans pour avec et ou
quel quelle quels quelles est c ce cet cette qui que quoi comment frame data framedata stp svp sil te plait please the of in
perso personnage character fiche infos info jeu sur contre vs il elle a au aux en se son sa ses mon ma mes ton ta tes
jouer joue joues joueur joueurs perdu sais pas quoi meilleur meilleurs persos main mains guide combo combos tier list liste
conseil conseils aide aider bon bonne fort forte nul nulle debut debutant commencer comment pourquoi quand jsuis suis veux
faut faire mieux plus moins rapide rapides coup coups""").split())

# ------------------------------------------------------------------ index des persos
_CHAR_KEYS: list[tuple[str, str]] = []      # (clé normalisée, id)
for c in ROSTER:
    slug = c["id"][2:]
    keys = {norm(c["n"]), slug}
    keys.update(norm(x) for x in NICK.get(slug, []))
    for k in keys:
        if k:
            _CHAR_KEYS.append((k, c["id"]))
_ALL_KEYS = sorted({k for k, _ in _CHAR_KEYS}, key=len, reverse=True)


def find_games(q: str) -> list[str]:
    found = []
    for g, al in GAME_ALIASES.items():
        if any(has_phrase(q, norm(a)) for a in al):
            found.append(g)
    if "m" in found and "u" in found and not any(has_phrase(q, a) for a in ("ultimate", "ssbu", "smash ult", "smash u")):
        found.remove("u")
    return found


def find_chars(q: str, games: list[str] | None = None) -> list[dict]:
    """Persos cités dans la question (correspondance exacte, puis fautes de frappe)."""
    hits: dict[str, int] = {}
    for k, cid in _CHAR_KEYS:
        if games and cid[0] not in games:
            continue
        if has_phrase(q, k):
            hits[cid] = max(hits.get(cid, 0), len(k))
    if not hits:  # fautes de frappe (les mots courants sont ignorés : « jouer » n'est pas « Joker ») : on compare chaque mot (ou paire de mots) aux noms connus
        words = [w for w in q.split() if w not in _STOP and len(w) > 2]
        grams = words + [a + b for a, b in zip(words, words[1:])]
        for w in grams:
            for k in difflib.get_close_matches(w, [k.replace(" ", "") for k in _ALL_KEYS], n=3, cutoff=0.78):
                for kk, cid in _CHAR_KEYS:
                    if kk.replace(" ", "") == k and (not games or cid[0] in games):
                        hits[cid] = max(hits.get(cid, 0), len(k) - 1)
    if not hits:
        return []
    best = max(hits.values())
    # garde les correspondances les plus longues (« dr mario » plutôt que « mario »)
    keep = [cid for cid, n in hits.items() if n >= best - 0]
    return [BYID[cid] for cid in sorted(keep)]


# ------------------------------------------------------------------ coups
SMASH_MOVES = {
    "ftilt": ["f tilt", "forward tilt", "tilt avant"], "utilt": ["up tilt", "u tilt", "tilt haut"],
    "dtilt": ["down tilt", "d tilt", "tilt bas"], "fsmash": ["forward smash", "f smash", "smash avant"],
    "usmash": ["up smash", "u smash", "smash haut"], "dsmash": ["down smash", "d smash", "smash bas"],
    "nair": ["neutral air", "aerien neutre"], "fair": ["forward air", "aerien avant"], "bair": ["back air", "aerien arriere"],
    "uair": ["up air", "aerien haut"], "dair": ["down air", "aerien bas"], "jab": ["jab", "jab 1"],
    "dashattack": ["dash attack", "attaque course"], "grab": ["grab", "chope", "saisie"],
    "neutralb": ["neutral b", "special neutre", "b neutre"], "sideb": ["side b", "special cote", "b cote"],
    "upb": ["up b", "special haut", "b haut", "recovery"], "downb": ["down b", "special bas", "b bas"],
}


def move_key(s: str) -> str:
    k = re.sub(r"[^a-z0-9]", "", squash(s))
    for canon, al in SMASH_MOVES.items():
        if k == canon or k in (squash(a) for a in al):
            return canon
    return k


def find_moves(c: dict, q: str) -> list[list[str]]:
    """Coups du perso cités dans la question."""
    moves = fd(c["g"]).get(c["id"], {}).get("moves", [])
    if not moves:
        return []
    raw = q
    for k, cid in _CHAR_KEYS:  # retire le nom du perso et du jeu pour ne garder que le coup
        if cid == c["id"]:
            raw = re.sub(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", " ", raw)
    for al in GAME_ALIASES[c["g"]]:
        raw = re.sub(rf"(?<![a-z0-9]){re.escape(norm(al))}(?![a-z0-9])", " ", raw)
    words = [w for w in raw.split() if w not in _STOP]
    if not words:
        return []
    cands = set(words) | {a + b for a, b in zip(words, words[1:])} | {"".join(words)}
    cands = {move_key(w) for w in cands if len(w) >= 2}
    scored = []
    for row in moves:
        labels = [row[0]] + ([row[1]] if c["g"] in "sgt" and len(row) > 1 else [])
        best = 0.0
        for lab in labels:
            lk = move_key(lab)
            for w in cands:
                if not w:
                    continue
                if w == lk:
                    best = max(best, 1.0)
                elif len(w) >= 3 and (w in lk.split() or lk.startswith(w)):
                    best = max(best, 0.85)
                else:
                    best = max(best, difflib.SequenceMatcher(None, w, lk).ratio() * 0.9)
        if best >= 0.8:
            scored.append((best, row))
    scored.sort(key=lambda x: -x[0])
    if not scored:
        return []
    top = scored[0][0]
    return [r for s, r in scored if s >= top - 0.02][:8]


def move_label(g: str, row: list[str]) -> str:
    return f"{row[0]} · {row[1]}" if g in "sgt" and len(row) > 1 and row[1] else row[0]


def move_fields(g: str, row: list[str]) -> list[tuple[str, str]]:
    h = COLS[g]["h"]
    out = []
    for i, name in enumerate(h):
        if i < len(row) and row[i] not in ("", None) and i not in ((0, 1) if g in "sgt" else (0,)):
            out.append((name, str(row[i])))
    return out


def num(v: str) -> float | None:
    m = re.search(r"-?\d+(\.\d+)?", str(v or ""))
    return float(m.group()) if m else None


def fastest(c: dict, n: int = 3) -> list[list[str]]:
    g = c["g"]
    i = COLS[g]["start"]
    rows = [r for r in fd(g).get(c["id"], {}).get("moves", []) if len(r) > i and num(r[i]) is not None]
    return sorted(rows, key=lambda r: num(r[i]))[:n]


def safest(c: dict, n: int = 3) -> list[list[str]]:
    g = c["g"]
    i = COLS[g]["adv"]
    if i < 0:
        return []
    rows = [r for r in fd(g).get(c["id"], {}).get("moves", []) if len(r) > i and num(r[i]) is not None]
    return sorted(rows, key=lambda r: -num(r[i]))[:n]


# ------------------------------------------------------------------ tier lists
TCOL = {"S": 0xFF4B4B, "A": 0xFF9F43, "B": 0xF2C14E, "C": 0x5BE08A, "D": 0x38C7FF, "E": 0x9AA0B8, "F": 0x9AA0B8}


def tier_text(c: dict) -> str | None:
    x = TIERS["c"].get(c["id"])
    src = TIERS["src"].get(c["g"])
    if not src:
        return None
    if not x:
        return f"Non classé dans la {src[0]} ({src[1]})."
    t, r = x[0], x[1]
    n = src[2]
    head = f"Tier **{t}**, #{r} sur {n}" if t else f"#{r} sur {n}" + (f" (score {x[2]:.1f}, {x[3]} votes)" if len(x) > 3 else "")
    return f"{head} — {src[0]}, {src[1]}."


# ------------------------------------------------------------------ réponse
@dataclass
class Choice:
    label: str
    query: str
    description: str = ""


@dataclass
class Reply:
    title: str = ""
    text: str = ""
    fields: list[tuple[str, str]] = field(default_factory=list)
    links: list[tuple[str, str]] = field(default_factory=list)   # (libellé, chemin sur le site, ex. "#c-s-ryu")
    color: int = 0xF2C14E
    thumb: str | None = None            # chemin d'image sur le site (assets/…)
    choices: list[Choice] = field(default_factory=list)
    choices_prompt: str = ""
    confident: bool = True


INTENTS = {
    "frame": ["frame", "framedata", "startup", "on block", "onblock", "on hit", "safe", "punish", "plus", "frames", "active", "recovery", "degats", "hitbox"],
    "fast": ["plus rapide", "fastest", "rapide"],
    "tier": ["tier", "tierlist", "tier list", "classement", "rang", "meilleur perso", "fort", "top tier", "nul", "broken"],
    "guide": ["guide", "jouer", "comment jouer", "gameplan", "conseil", "conseils", "apprendre", "debuter", "combo", "combos", "strategie"],
    "players": ["joueur", "joueurs", "pro", "pros", "top player", "qui joue", "main"],
    "define": ["c est quoi", "cest quoi", "definition", "veut dire", "signifie", "ca veut dire", "explique", "qu est ce"],
    "random": ["au hasard", "random", "aleatoire", "quel perso jouer", "perso au pif"],
    "ironman": ["iron man", "ironman", "randomizer"],
    "cards": ["cartes", "booster", "collection"],
    "site": ["site", "lien", "url"],
}


def intents(q: str) -> set[str]:
    return {k for k, al in INTENTS.items() if any(has_phrase(q, norm(a)) for a in al)}


def find_lex(q: str) -> list[list]:
    hits = []
    for e in LEX:
        names = [e[0]] + [x.strip() for x in str(e[3] or "").split(",") if x.strip()]
        for n in names:
            if has_phrase(q, norm(n)) and len(norm(n)) >= 2:
                hits.append((len(norm(n)), e))
                break
    hits.sort(key=lambda x: -x[0])
    return [e for _, e in hits]


def find_arch(q: str) -> list[dict]:
    out = []
    for a in ARCH.values():
        names = [a["fr"], a["en"], a["id"]] + a["fr"].split("/") + a["en"].replace("·", "/").split("/")
        if any(has_phrase(q, norm(n)) for n in names if len(norm(n)) > 2):
            out.append(a)
    return out


def char_reply(c: dict, q: str, it: set[str]) -> Reply:
    g = c["g"]
    a = ARCH[c["a"]]
    r = Reply(title=f"{c['n']} · {GAMES[g]['n']}", color=int(GAMES[g]["c"].lstrip("#"), 16), thumb=f"assets/{c['id']}.webp")
    r.links = [(f"Fiche de {c['n']}", f"#c-{c['id']}")]
    moves = find_moves(c, q)
    if moves:
        if len(moves) == 1:
            row = moves[0]
            r.title = f"{c['n']} · {move_label(g, row)}"
            r.fields = move_fields(g, row)
            r.text = f"Frame data de **{move_label(g, row)}** ({GAMES[g]['n']})."
        else:
            r.text = f"Plusieurs coups correspondent pour **{c['n']}**. Lequel ?"
            r.choices_prompt = "Choisis le coup"
            r.choices = [Choice(move_label(g, m)[:100], f"{c['n']} {GAMES[g]['n']} {m[0]}", ", ".join(f"{k} {v}" for k, v in move_fields(g, m)[:3])[:100]) for m in moves]
        return r
    if "tier" in it:
        r.text = tier_text(c) or "Pas de tier list pour ce jeu."
        return r
    if "players" in it:
        pl = guide(g).get(c["id"], {}).get("pl") or []
        r.text = "\n".join(f"• **{p['n']}** ({p.get('cc', '')}) — {p.get('fr', '')}" for p in pl[:5]) or "Pas de joueurs référencés."
        r.links = [(f"Joueurs de {c['n']}", f"#c-{c['id']}")]
        return r
    if "guide" in it:
        gd = guide(g).get(c["id"], {})
        ov = (gd.get("ov") or [""])[0]
        r.text = f"*{c['w']}*\n\nArchétype **{a['fr']}**. " + (ov[:260].rsplit(" ", 1)[0] + "… *(extrait en anglais, " + gd.get("wiki", "wiki") + ")*" if ov else "")
        if gd.get("page"):
            r.links.append((f"Guide {gd.get('wiki', 'wiki')}", gd["page"]))
        return r
    # par défaut : résumé + frame data clé
    r.text = f"*{c['w']}*\nArchétype **{a['fr']}**."
    fast = fastest(c)
    if fast:
        i = COLS[g]["start"]
        r.fields.append(("Coups les plus rapides", "\n".join(f"{move_label(g, m)} : {m[i]}f" for m in fast)))
    safe = safest(c)
    if safe:
        i = COLS[g]["adv"]
        r.fields.append(("Les plus sûrs " + ("au bouclier" if g == "u" else "en garde"), "\n".join(f"{move_label(g, m)} : {m[i]}" for m in safe)))
    tt = tier_text(c)
    if tt:
        r.fields.append(("Tier list", tt))
    stats = fd(g).get(c["id"], {}).get("stats", [])[:4]
    if stats:
        r.fields.append(("Stats", " · ".join(f"{k} {v}" for k, v in stats)))
    if "frame" in it or "fast" in it:
        r.text += "\nPour un coup précis : « Amano, frame data du 5MP de Ryu sur SF6 »."
    return r


def answer(question: str) -> Reply:
    q = norm(question)
    it = intents(q)
    games = find_games(q)

    if not q:
        return help_reply()
    if "ironman" in it:
        return Reply("Iron Man Randomizer", "Choisis un format (BO3, BO5, FT3 à FT10) et un jeu : une roulette tire le perso de chaque joueur à chaque partie.", links=[("Lancer un set", "#ironman")])
    if "cards" in it and not find_chars(q, games):
        return Reply("Jeu de cartes", "Ouvre des boosters et collectionne les 378 cartes (persos, archétypes, lexique).", links=[("Jouer", "#cartes")])

    chars = find_chars(q, games or None)
    if len(chars) == 1:
        return char_reply(chars[0], q, it)
    if len(chars) > 1:
        r = Reply(text="Ce nom existe dans plusieurs jeux. Lequel ?", choices_prompt="Choisis le jeu ou le perso")
        r.choices = [Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"{question} {GAME_NAMES[c['g']]}" if len({x['n'] for x in chars}) == 1 else f"{c['n']} {GAME_NAMES[c['g']]} {question}", ARCH[c["a"]]["fr"]) for c in chars[:25]]
        return r

    if "tier" in it and games:
        g = games[0]
        src = TIERS["src"][g]
        top = sorted(((v[1], BYID[k]["n"], v[0]) for k, v in TIERS["c"].items() if k[0] == g), key=lambda x: x[0])[:10]
        return Reply(f"Tier list {GAMES[g]['n']}", "\n".join(f"{r}. **{n}**" + (f" ({t})" if t else "") for r, n, t in top) + f"\n\nSource : {src[0]}, {src[1]}.", links=[("Toutes les fiches", "#archetypes")])

    lex = find_lex(q)
    if lex and ("define" in it or len(q.split()) <= 4 or not games):
        e = lex[0]
        r = Reply(title=e[0], text=e[2], color=0x38C7FF, links=[("Lexique complet", "#lexique")])
        if e[3]:
            r.fields.append(("Aussi appelé", str(e[3])))
        if e[4]:
            r.fields.append(("Voir aussi", ", ".join(e[4][:6])))
        return r

    arch = find_arch(q)
    if arch:
        a = arch[0]
        pool = [c for c in ROSTER if c["a"] == a["id"] and (not games or c["g"] in games)]
        r = Reply(title=a["fr"], text=a["desc"][:700], color=0xB07CFF, links=[(f"Archétype {a['fr']}", f"#a-{a['id']}")])
        for g in (games or list("musgt")):
            names = [c["n"] for c in pool if c["g"] == g]
            if names:
                r.fields.append((GAMES[g]["n"], ", ".join(names[:15]) + ("…" if len(names) > 15 else "")))
        return r

    if "random" in it:
        c = random.choice([c for c in ROSTER if not games or c["g"] in games])
        r = char_reply(c, "", set())
        r.text = f"🎲 Le hasard a choisi **{c['n']}** ({GAMES[c['g']]['n']}).\n" + r.text
        return r

    if games and not chars and ("site" in it or len(q.split()) <= 2):
        g = games[0]
        return Reply(GAMES[g]["n"], SITE["GDESC"][g], links=[(f"Les persos de {GAMES[g]['n']}", "#archetypes")])

    # rien de sûr : on propose ce qui ressemble le plus
    r = Reply(text="Je n'ai pas trouvé de réponse précise. Tu voulais dire… ?", choices_prompt="Choisis ce que tu cherches", confident=False)
    words = [w for w in q.split() if w not in _STOP and len(w) > 2]
    seen = set()
    for w in words:
        for k in difflib.get_close_matches(w, [k.replace(" ", "") for k in _ALL_KEYS], n=4, cutoff=0.72):
            for kk, cid in _CHAR_KEYS:
                if kk.replace(" ", "") == k and cid not in seen:
                    seen.add(cid)
                    c = BYID[cid]
                    r.choices.append(Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"{c['n']} {GAME_NAMES[c['g']]}", ARCH[c["a"]]["fr"]))
        for e in LEX:
            if difflib.SequenceMatcher(None, w, norm(e[0])).ratio() > 0.75 and e[0] not in seen:
                seen.add(e[0])
                r.choices.append(Choice(f"Lexique : {e[0]}", f"c'est quoi {e[0]}", e[2][:90]))
    r.choices = r.choices[:20]
    r.choices += [Choice("Les archétypes", "archétypes rushdown zoner grappler", "Les 9 familles de persos"),
                  Choice("Le guide de la frame data", "c'est quoi la frame data", "Startup, on block, plus/minus"),
                  Choice("Un perso au hasard", "perso au hasard", "Laisse le hasard choisir")]
    r.links = [("Ouvrir le site", "#accueil")]
    return r


def help_reply() -> Reply:
    return Reply(
        "Amano · aide",
        "Écris **Amano** suivi de ta question. Exemples :\n"
        "• Amano, frame data du 5MP de Ryu sur SF6\n• Amano, les coups les plus rapides de Fox sur Melee\n"
        "• Amano, Steve est où dans la tier list ?\n• Amano, c'est quoi un frame trap ?\n"
        "• Amano, quels persos rushdown sur Tekken ?\n• Amano, un perso au hasard sur Strive",
        links=[("Ouvrir le site", "#accueil")],
    )


def context_for_llm(question: str) -> str:
    """Contexte compact tiré du site, pour les questions vagues traitées par Claude."""
    q = norm(question)
    parts = ["Jeux : " + ", ".join(f"{GAMES[g]['n']} ({len([c for c in ROSTER if c['g'] == g])} persos)" for g in "musgt"),
             "Archétypes : " + " | ".join(f"{a['fr']} (#a-{a['id']}) : {a['desc'][:160]}" for a in ARCH.values())]
    for c in find_chars(q)[:4]:
        parts.append(f"Perso {c['n']} ({GAMES[c['g']]['n']}, lien #c-{c['id']}) : {c['w']} Archétype {ARCH[c['a']]['fr']}. "
                     f"Coup le plus rapide {c.get('fast')}f. {tier_text(c) or ''}")
    words = set(q.split())
    lex = sorted(LEX, key=lambda e: -len(words & set(norm(e[0] + ' ' + e[2]).split())))[:8]
    parts.append("Lexique (#lexique) : " + " | ".join(f"{e[0]} : {e[2]}" for e in lex))
    for g in (find_games(q) or []):
        top = sorted(((v[1], BYID[k]["n"]) for k, v in TIERS["c"].items() if k[0] == g))[:8]
        parts.append(f"Haut de la tier list {GAMES[g]['n']} ({TIERS['src'][g][0]}) : " + ", ".join(n for _, n in top))
    return "\n".join(parts)
