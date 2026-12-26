"""Recherche dans les données du site Archétypes de Combat, sans IA.

Tout vient des fichiers du site : data/roster.json, data/fd-*.json, data/guide-*.json
et bot/site_data.json (exporté de index.html par export_data.js).
`answer(question, ctx)` renvoie une Reply : une réponse, ou un menu de choix quand la question est ambiguë.
Aucune IA externe : correspondances de noms, intentions, mémoire de conversation et recherche BM25.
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
    # noms français officiels (Smash)
    "villager": ["villageois", "villageoise"], "isabelle": ["marie"], "wiifittrainer": ["entraineuse wii fit", "entraineur wii fit", "wii fit"],
    "duckhunt": ["duo duck hunt", "duck hunt"], "toonlink": ["link cartoon", "toon link", "tink"], "darkpit": ["pit malefique", "dark pit"],
    "darksamus": ["samus sombre", "dark samus"], "ptsquirtle": ["carapuce"], "ptivysaur": ["herbizarre"],
    "greninja": ["amphinobi"], "incineroar": ["felinferno"], "piranhaplant": ["plante piranha"],
    "rob": ["robot"], "bowserjr": ["bowser jr", "bowser junior"], "hero": ["heros"], "metaknight": ["meta knight", "metaknight"], "robin": ["daraen"],
    "diddykong": ["diddy"], "littlemac": ["little mac"], "pyra": ["homura"], "mythra": ["hikari"], "megaman": ["mega man"],
}
NICK["ptcharizard"] += ["dresseur de pokemon", "dracaufeu"]
NICK["kingkrool"] += ["roi k rool"]

# français écrit vite (SMS) : remplacé avant l'analyse de la question
SMS = {
    "koi": "quoi", "kwa": "quoi", "kel": "quel", "kele": "quelle", "kelle": "quelle", "kels": "quels", "ke": "que", "kom": "comment", "komen": "comment",
    "koment": "comment", "cmt": "comment", "cmnt": "comment", "coment": "comment", "commant": "comment", "pk": "pourquoi", "pq": "pourquoi", "prk": "pourquoi",
    "pkoi": "pourquoi", "pourkoi": "pourquoi", "jsp": "je sais pas", "jsais": "je sais", "chui": "je suis", "chuis": "je suis", "jsui": "je suis",
    "jsuis": "je suis", "jveux": "je veux", "jvx": "je veux", "jpeux": "je peux", "jcomprend": "je comprends", "jcomprends": "je comprends",
    "jarrive": "j arrive", "bcp": "beaucoup", "mtn": "maintenant", "ds": "dans", "tt": "tout", "pr": "pour", "pa": "pas", "ya": "il y a", "cest": "c est",
    "ckoi": "c est quoi", "cquoi": "c est quoi", "kesk": "qu est ce", "keske": "qu est ce que", "kesske": "qu est ce que", "quesque": "qu est ce que",
    "perssos": "persos", "persso": "perso", "fd": "frame data", "tl": "tier list", "tierliste": "tier list", "tierlist": "tier list", "combau": "combo",
    "balayette": "sweep", "balayage": "sweep", "deb": "debutant", "noobs": "noob",
    "tkt": "", "tqt": "", "jpp": "", "mdr": "", "ptdr": "", "lol": "", "xd": "", "wsh": "", "wesh": "", "frr": "", "frero": "", "frerot": "", "bro": "", "quoicoubeh": "",
}
STRENGTH = {"faible": "l", "leger": "l", "legere": "l", "petit": "l", "petite": "l", "moyen": "m", "moyenne": "m", "fort": "h", "forte": "h", "lourd": "h", "lourde": "h", "gros": "h"}
POSTURE = {"debout": "5", "accroupi": "2", "accroupie": "2", "baisse": "2", "baissee": "2", "bas": "2", "saute": "j", "sautant": "j", "saut": "j", "air": "j"}
_B = r"(?<![a-z0-9])"
_E = r"(?![a-z0-9])"
# anglais : tournures ramenées à leur équivalent français, compris par le reste du moteur (l'ordre compte)
EN = [
    (_B + r"(?:standing|stand|st|s) (light|medium|heavy|lp|mp|hp|lk|mk|hk)", r"debout \1"),
    (_B + r"(?:crouching|crouch|cr) (light|medium|heavy|lp|mp|hp|lk|mk|hk)", r"accroupi \1"),
    (_B + r"(?:jumping|jump) (light|medium|heavy|lp|mp|hp|lk|mk|hk)", r"saut \1"),
    (_B + r"(light|medium|heavy) (punch|kick)" + _E, lambda m: ("poing " if m[2] == "punch" else "pied ") + {"light": "faible", "medium": "moyen", "heavy": "fort"}[m[1]]),
    (_B + r"(up|down|side|neutral) special" + _E, r"\1 b"),
    (_B + r"(?:how (?:do (?:i|you) |to |can i )?(?:beat|fight|play against|deal with)|how to counter|counter play against)" + _E, "comment jouer contre"),
    (_B + r"(?:who should i (?:play|pick|main|start with)|which (?:character|char) should i (?:play|pick|main)|who to (?:play|pick|main)|(?:best |good |easy )?(?:characters?|chars?) for (?:beginners?|new players?|newbies?)|i m new|im new|new player|getting started|where to start|start with|beginners?|easiest characters?|easy characters?)" + _E, "quel perso pour debuter"),
    (_B + r"(?:what s|whats|what is|what are|what does|what do|what)" + _E, "c est quoi"),
    (_B + r"(?:meaning|means|mean|definition|define|stand for|stands for)" + _E, "veut dire"),
    (_B + r"(?:how (?:do (?:i|you) |to |can i |should i )?play(?: as)?|tips|tip|advice|how to get better (?:with|at)|gameplan for)" + _E, "comment jouer"),
    (_B + r"(?:best characters?|best chars?|strongest|top characters?|best in the game|ranking|rankings)" + _E, "meilleurs persos"),
    (_B + r"(?:fastest|quickest)(?: moves?| attacks?| buttons?)?" + _E, "plus rapide"),
    (_B + r"(?:tutorials?|videos?|vods?)" + _E, "tuto"),
    (_B + r"(?:who plays|best players?|pro players?|top players?|players)" + _E, "joueurs"),
    (_B + r"(?:characters? like|chars? like|similar to|similar|same as|alternatives? to)" + _E, "comme"),
    (_B + r"weight" + _E, "poids"), (_B + r"(?:run speed|walk speed|speed)" + _E, "vitesse"),
    (_B + r"(?:against|versus)" + _E, "contre"), (_B + r"(?:difference between|difference)" + _E, "difference entre"),
    (_B + r"(?:random character|random char|pick a character for me|pick for me)" + _E, "perso au hasard"),
    (_B + r"or" + _E, "ou"), (_B + r"(?:is it|is) (safe|punishable|unsafe)", r"\1"),
]
_S = "|".join(STRENGTH)
_P = "|".join(POSTURE)


def frenchify(q: str) -> str:
    """Traduit l'anglais et le français parlé (« c koi », « poing moyen accroupi », « cr mk », « what is a frame trap ») vers ce que le moteur comprend."""
    for pat, to in EN:
        q = re.sub(pat, to, q)
    q = " ".join(x for x in (SMS.get(w, w) for w in q.split()) if x)
    q = re.sub(_B + r"c (quoi|koi)" + _E, "c est quoi", q)
    q = re.sub(_B + r"c qui" + _E, "c est qui", q)
    q = re.sub(_B + r"(?:en l air|en saut)" + _E, "saut", q)
    q = re.sub(_B + r"en bas" + _E, "bas", q)
    q = re.sub(_B + r"vers (?:le |la |l )?(haut|bas|avant|arriere|derriere)" + _E, r"\1", q)
    q = re.sub(_B + r"derriere" + _E, "arriere", q)
    q = re.sub(_B + r"attaques? aeriennes?" + _E, "aerien", q)
    q = re.sub(_B + r"aeriennes?" + _E, "aerien", q)
    q = re.sub(_B + r"attaques? (?:en |de )?cour(?:se|ant)" + _E, "attaque course", q)
    q = re.sub(_B + r"(?:coup|attaque)s? speciale?s?" + _E, "special", q)
    q = re.sub(_B + r"speciale" + _E, "special", q)
    # boutons de Street Fighter dits en français : « poing moyen accroupi » → 2mp, « mp accroupi » → 2mp
    q = re.sub(_B + rf"(?:({_P}) )?(?:coup de )?(poing|pied) ({_S})(?: ({_P}))?" + _E,
               lambda m: POSTURE.get(m[4] or m[1] or "", "5") + STRENGTH[m[3]] + ("p" if m[2] == "poing" else "k"), q)
    q = re.sub(_B + rf"([lmh][pk]) ({_P})" + _E, lambda m: POSTURE[m[2]] + m[1], q)
    q = re.sub(_B + rf"({_P}) ([lmh][pk])" + _E, lambda m: POSTURE[m[1]] + m[2], q)
    q = re.sub(_B + r"j([lmh][pk])" + _E, r"j \1", q)
    return re.sub(" +", " ", q).strip()

_STOP = set(norm("""amano trouve trouver donne donner montre montrer moi la le les de des du un une sur dans pour avec et ou
quel quelle quels quelles est c ce cet cette qui que quoi comment frame data framedata stp svp sil te plait please the of in
perso personnage character fiche infos info jeu sur contre vs il elle a au aux en se son sa ses mon ma mes ton ta tes
jouer joue joues joueur joueurs perdu sais pas quoi meilleur meilleurs persos main mains guide combo combos tier list liste
conseil conseils aide aider bon bonne fort forte nul nulle debut debutant commencer comment pourquoi quand jsuis suis veux
faut faire mieux plus moins rapide rapides coup coups par pour sans chez ici la-bas
what whats is are the a an of for on in to how do does i me my you your with and or which who best character characters char
should play pick can it its his her about tell show give please data move moves attack attacks good bad game list
tu je j t m ai as fait fais mais ce ca cela y va vas aujourd hui toi vous nous on ils elles leur tres trop bien oui non ok alors donc car ni si ne n l d s qu""").split())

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


FGC_RE = re.compile(r"(?<![a-z0-9])(frames?|frame data|combos?|tier|tierlist|hitbox|startup|punish|punir|matchup|perso|persos|personnages?|characters?"
                    r"|lexique|archetypes?|zoner|grappler|rushdown|shoto)(?![a-z0-9])")


def about_fgc(q: str) -> bool:
    """La phrase (normalisée) parle-t-elle de jeux de combat ? (jeu, perso cité par son nom, vocabulaire)"""
    return bool(FGC_RE.search(q) or find_games(q) or any(len(k) > 2 and has_phrase(q, k) for k in _ALL_KEYS))


def find_games(q: str) -> list[str]:
    found = []
    for g, al in GAME_ALIASES.items():
        if any(has_phrase(q, norm(a)) for a in al):
            found.append(g)
    if "m" in found and "u" in found and not any(has_phrase(q, a) for a in ("ultimate", "ssbu", "smash ult", "smash u")):
        found.remove("u")
    return found


def find_chars(q: str, games: list[str] | None = None) -> list[dict]:
    """Persos cités dans la question (plusieurs possibles : « Fox ou Falco »), fautes de frappe comprises."""
    spans: list[tuple[int, int, str]] = []
    for k, cid in _CHAR_KEYS:
        if games and cid[0] not in games:
            continue
        for m in re.finditer(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", q):
            spans.append((m.start(), m.end(), cid))
    # « dr mario » cache « mario » : on retire une correspondance incluse dans une plus longue
    keep = [x for x in spans if not any(o[0] <= x[0] and x[1] <= o[1] and (o[1] - o[0]) > (x[1] - x[0]) for o in spans)]
    hits = sorted({cid for _, _, cid in keep}, key=lambda cid: min(a for a, _, c in keep if c == cid))
    if not hits:  # fautes de frappe (les mots courants sont ignorés : « jouer » n'est pas « Joker »)
        words = [w for w in q.split() if w not in _STOP and len(w) > 2]
        grams = words + [a + b for a, b in zip(words, words[1:])]
        for w in grams:
            for k in difflib.get_close_matches(w, [k.replace(" ", "") for k in _ALL_KEYS], n=3, cutoff=0.78):
                for kk, cid in _CHAR_KEYS:
                    if kk.replace(" ", "") == k and (not games or cid[0] in games) and cid not in hits:
                        hits.append(cid)
    return [BYID[cid] for cid in hits]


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
    for al in sorted(GAME_ALIASES[c["g"]], key=len, reverse=True):
        raw = re.sub(rf"(?<![a-z0-9]){re.escape(norm(al))}(?![a-z0-9])", " ", raw)
    words = [w for w in raw.split() if w not in _STOP]
    if not words:
        return []
    cands = set(words) | {a + b for a, b in zip(words, words[1:])} | {"".join(words)}
    cands = {move_key(w) for w in cands if len(w) >= 2}
    scored = []
    for row in moves:
        labels = [row[0]] + ([row[1]] if c["g"] in "sgt" and len(row) > 1 else [])
        labels += [l.split("(")[0].strip() for l in labels if "(" in l]   # « Up B (Dolphin Slash) » -> « Up B »
        best = 0.0
        for lab in labels:
            lk = move_key(lab)
            for w in cands:
                if not w:
                    continue
                if w == lk:
                    best = max(best, 1.0)
                elif len(w) >= 4 and (w in lk.split() or lk.startswith(w)):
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
    links: list[tuple[str, str]] = field(default_factory=list)   # (libellé, chemin sur le site « #… » ou URL https)
    color: int = 0xF2C14E
    thumb: str | None = None            # chemin d'image sur le site (assets/…)
    choices: list[Choice] = field(default_factory=list)
    choices_prompt: str = ""
    confident: bool = True
    char: str | None = None             # perso dont parle la réponse (mémoire de conversation)
    lang: str = "fr"                    # langue de la réponse ("en" : persona.english l'a traduite)
    off_topic: bool = False             # phrase banale sans rapport avec le jeu : persona.casual répond à la place du menu


@dataclass
class Ctx:
    """Mémoire courte d'une conversation (par membre et par salon) : permet « et son 2MK ? »."""
    char: str | None = None
    t: float = 0.0


INTENTS = {
    "frame": ["frame", "framedata", "demarrage", "sur garde", "en garde", "a la garde", "combien de frames", "damage", "frame advantage", "startup", "on block", "onblock", "on hit", "frames", "active", "recovery", "degats", "hitbox", "donnees"],
    "fast": ["plus rapide", "plus rapides", "fastest", "le plus vite", "coup rapide"],
    "safe": ["safe", "punissable", "punishable", "unsafe", "punir", "punish", "risque", "safe en garde", "safe on block"],
    "tier": ["tier", "tierlist", "tier list", "classement", "rang", "meilleur perso", "meilleurs persos", "top tier", "broken", "le plus fort", "les plus forts", "fort", "nul", "meilleur", "meilleurs", "meilleure", "meilleures", "op", "pete", "petes", "cheate", "cheat", "abuse", "trop fort"],
    "guide": ["guide", "comment jouer", "gameplan", "conseil", "conseils", "apprendre", "strategie", "jouer"],
    "combo": ["combo", "combos", "combo routes", "bnbs", "bnb", "bread and butter", "enchainement", "enchainements"],
    "video": ["video", "videos", "tuto", "tutos", "tutoriel", "youtube", "vod", "regarder"],
    "players": ["joueur", "joueurs", "pro", "pros", "top player", "top players", "qui joue", "mains"],
    "stats": ["poids", "vitesse", "vitalite", "vie", "taille", "saut", "stats", "statistiques", "chute", "course", "marche", "dash"],
    "similar": ["comme", "ressemble", "similaire", "similaires", "pareil", "equivalent", "si j aime", "proche de"],
    "compare": ["vs", "contre", "versus", "ou", "entre", "compare", "comparer", "difference", "mieux que", "matchup", "mu"],
    "beginner": ["debuter", "debutant", "debutants", "commencer", "quel perso", "quel personnage", "quoi jouer", "qui jouer", "premier perso", "noob", "nouveau", "facile", "simple", "debute", "je commence", "quel perso prendre", "qui prendre", "je joue qui", "qui main", "par qui commencer"],
    "define": ["c est quoi", "cest quoi", "definition", "definir", "veut dire", "signifie", "ca veut dire", "explique", "qu est ce", "quest ce", "kesako", "ca veut dire quoi", "c est qui"],
    "random": ["au hasard", "random", "aleatoire", "au pif", "tire un perso"],
    "ironman": ["iron man", "ironman", "randomizer"],
    "help": ["aide", "help", "que sais tu", "tu sais faire", "commandes", "comment ca marche", "qui es tu"],
    "site": ["site", "lien", "url"],
}
FOLLOW = {"et", "son", "sa", "ses", "lui", "elle", "il", "aussi", "pareil", "meme", "his", "her", "its", "and", "also", "about"}
PUN = {"s": 4, "g": 5, "t": 10, "u": 5}     # frames : en dessous de -PUN, le coup est punissable en garde

VS_TIPS = {
    "poly": "Pas de grosse faiblesse : joue tes forces et punis ses projectiles et ses anti-airs ratés.",
    "rush": "Reste calme en défense, repère ses coups punissables en garde et casse son rythme avec tes coups rapides ; ne lui laisse pas enchaîner.",
    "zone": "Avance pas à pas sans sauter n'importe comment, apprends à passer ses projectiles : une fois collé, il souffre.",
    "grap": "Reste à mi-distance, respecte sa portée de chope, punis ses approches ; collé à lui, saute ou recule quand il veut choper.",
    "foot": "Ne lance pas de coups dans le vide à sa portée : c'est lui qui veut te punir. Casse la distance ou punis-le à ton tour.",
    "heavy": "Il est lent : harcèle-le, punis ses gros coups ratés, mais méfie-toi, il gagne vite sur une seule ouverture.",
    "set": "Ne le laisse pas poser ses pièges, reste agressif et évite de tomber : son point fort, c'est l'attaque sur ton relevé.",
    "pup": "Frappe le perso quand son compagnon est loin et méfie-toi des attaques des deux côtés à la fois.",
    "stance": "Repère quel mode ou quelle posture est active et ses ouvertures ; attends la fin d'un install avant de prendre des risques.",
}


def intents(q: str) -> set[str]:
    return {k for k, al in INTENTS.items() if any(has_phrase(q, norm(a)) for a in al)}


# ------------------------------------------------------------------ recherche par pertinence (questions floues)
def _stem(w: str) -> str:
    return w[:-1] if len(w) > 4 and w[-1] in "sx" else w


def _toks(s: str) -> list[str]:
    return [_stem(w) for w in norm(s).split() if w not in _STOP and len(w) > 1]


_DOCS: list[tuple[str, str, list[str]]] = []   # (type, clé, mots)
for c in ROSTER:
    _DOCS.append(("char", c["id"], _toks(f"{c['n']} {c['id'][2:]} {c['w']} {ARCH[c['a']]['fr']} {GAMES[c['g']]['n']}")))
for e in LEX:
    _DOCS.append(("lex", e[0], _toks(f"{e[0]} {e[0]} {e[3] or ''} {e[2]}")))
for a in ARCH.values():
    _DOCS.append(("arch", a["id"], _toks(f"{a['fr']} {a['fr']} {a['en']} {a['desc']}")))
_DF: dict[str, int] = {}
for _, _, ws in _DOCS:
    for w in set(ws):
        _DF[w] = _DF.get(w, 0) + 1
_AVG = sum(len(ws) for _, _, ws in _DOCS) / len(_DOCS)


def search(q: str, n: int = 8) -> list[tuple[float, str, str]]:
    """BM25 sur les persos, le lexique et les archétypes. Renvoie [(score, type, clé)]."""
    import math
    qs = set(_toks(q))
    out = []
    for typ, key, ws in _DOCS:
        if not ws:
            continue
        s = 0.0
        for w in qs:
            tf = ws.count(w)
            if tf:
                idf = math.log(1 + (len(_DOCS) - _DF[w] + 0.5) / (_DF[w] + 0.5))
                s += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * len(ws) / _AVG))
        if s > 0:
            out.append((s, typ, key))
    out.sort(key=lambda x: -x[0])
    return out[:n]


# ------------------------------------------------------------------ lexique et archétypes
def find_lex(q: str, fuzzy: bool = False) -> list[list]:
    hits = []
    for e in LEX:
        names = [e[0]] + [x.strip() for x in str(e[3] or "").split(",") if x.strip()]
        for n in names:
            nn = norm(n)
            if len(nn) >= 2 and nn not in _STOP and has_phrase(q, nn):
                hits.append((len(nn), e))
                break
    if not hits and fuzzy:
        words = [w for w in q.split() if w not in _STOP and len(w) > 3]
        grams = words + [a + " " + b for a, b in zip(words, words[1:])]
        for e in LEX:
            for g_ in grams:
                if difflib.SequenceMatcher(None, g_, norm(e[0])).ratio() >= 0.84:
                    hits.append((len(e[0]) - 1, e))
                    break
    hits.sort(key=lambda x: -x[0])
    return [e for _, e in hits]


def find_arch(q: str) -> list[dict]:
    out = []
    for a in ARCH.values():
        names = [a["fr"], a["en"], a["id"]] + a["fr"].split("/") + a["en"].replace("·", "/").split("/")
        if any(has_phrase(q, norm(n)) or has_phrase(q, norm(n) + "s") for n in names if len(norm(n)) > 2):
            out.append(a)
    return out


def tier_rank(c: dict) -> int:
    x = TIERS["c"].get(c["id"])
    return x[1] if x else 999


def lex_reply(e: list) -> Reply:
    r = Reply(title=e[0], text=e[2], color=0x38C7FF, links=[("Lexique complet", "#lexique")])
    if e[3]:
        r.fields.append(("Aussi appelé", str(e[3])))
    if e[4]:
        r.fields.append(("Voir aussi", ", ".join(e[4][:6])))
        r.choices = [Choice(f"C'est quoi : {t}"[:100], f"c'est quoi {t}") for t in e[4][:8]]
        r.choices_prompt = "Voir une notion liée"
    return r


# ------------------------------------------------------------------ réponses sur un perso
def _head(c: dict) -> Reply:
    g = c["g"]
    return Reply(title=f"{c['n']} · {GAMES[g]['n']}", color=int(GAMES[g]["c"].lstrip("#"), 16),
                 thumb=f"assets/{c['id']}.webp", links=[(f"Fiche de {c['n']}", f"#c-{c['id']}")], char=c["id"])


def safety(g: str, row: list[str]) -> str | None:
    i = COLS[g]["adv"]
    if i < 0 or i >= len(row) or num(row[i]) is None:
        return None
    v, p = num(row[i]), PUN.get(g, 5)
    what = "au bouclier" if g == "u" else "en garde"
    if v >= 0:
        return f"**{row[i]}** {what} : c'est toi qui as l'avantage, l'adversaire doit respecter."
    if v > -p:
        return f"**{row[i]}** {what} : léger désavantage mais **safe**, rien de garanti ne le punit."
    return f"**{row[i]}** {what} : **punissable**, un coup de {int(-v)}f ou moins le punit à coup sûr."


def char_reply(c: dict, q: str, it: set[str]) -> Reply:
    g = c["g"]
    a = ARCH[c["a"]]
    gd = guide(g).get(c["id"], {})
    r = _head(c)
    moves = find_moves(c, q)
    if moves:
        if len(moves) > 1:
            r.text = f"Plusieurs coups correspondent pour **{c['n']}**. Lequel ?"
            r.choices_prompt = "Choisis le coup"
            r.choices = [Choice(move_label(g, m)[:100], f"{c['n']} {GAME_NAMES[g]} {m[0]}" + (" safe" if "safe" in it else ""),
                                ", ".join(f"{k} {v}" for k, v in move_fields(g, m)[:3])[:100]) for m in moves]
            return r
        row = moves[0]
        r.title = f"{c['n']} · {move_label(g, row)}"
        r.fields = move_fields(g, row)
        verdict = safety(g, row)
        r.text = (verdict if "safe" in it and verdict else f"Frame data de **{move_label(g, row)}** ({GAMES[g]['n']}).") + \
                 ("" if "safe" in it or not verdict else "\n" + verdict)
        return r
    if "combo" in it:
        combos = gd.get("combos") or []
        if combos:
            easy = sorted(combos, key=lambda x: ["Très facile", "Facile", "Moyen", "Difficile", "Très difficile"].index(x["dif"]) if x.get("dif") in ["Très facile", "Facile", "Moyen", "Difficile", "Très difficile"] else 5)
            r.text = f"Combos de **{c['n']}**, du plus simple au plus dur :"
            for x in easy[:5]:
                info = " · ".join(v for v in (x.get("dif"), x.get("pos"), x.get("dmg") and f"{x['dmg']} dégâts") if v)
                r.fields.append(((x.get("n") or info or "Combo")[:256], f"`{x['r'][:200]}`" + (f"\n{info}" if x.get("n") and info else "")))
            if gd.get("combosPage"):
                r.links.append(("Tous les combos (wiki)", gd["combosPage"]))
        else:
            r.text = f"Pas de combos référencés pour **{c['n']}** sur le site. Regarde les vidéos de sa fiche."
            vids = (gd.get("vid") or {}).get("combo") or []
            if vids:
                r.links.append(("Vidéo de combos", f"https://www.youtube.com/watch?v={vids[0]['id']}"))
        return r
    if "video" in it:
        vid = gd.get("vid") or {}
        lines = []
        for key, lab in (("tuto", "Tuto"), ("combo", "Combos"), ("show", "Showcase")):
            for v in (vid.get(key) or [])[:2]:
                lines.append(f"**{lab}** · [{v['t'][:80]}](https://www.youtube.com/watch?v={v['id']}) — {v.get('ch', '').strip()}")
        r.text = "\n".join(lines) or "Pas de vidéos référencées."
        return r
    if "stats" in it:
        stats = fd(g).get(c["id"], {}).get("stats", [])
        want = [s for s in stats if any(has_phrase(norm(s[0]), w) or has_phrase(q, norm(s[0])) for w in q.split() if len(w) > 3)]
        r.fields = (want or stats)[:10]
        r.text = f"Stats de **{c['n']}**." if r.fields else "Pas de stats pour ce perso."
        return r
    if "similar" in it:
        same = sorted((x for x in ROSTER if x["a"] == c["a"] and x["id"] != c["id"]), key=lambda x: (x["g"] != g, tier_rank(x)))
        r.text = f"**{c['n']}** est un perso **{a['fr']}**. D'autres persos du même style :"
        for gg in [g] + [x for x in "musgt" if x != g]:
            names = [x["n"] for x in same if x["g"] == gg][:6]
            if names:
                r.fields.append((GAMES[gg]["n"], ", ".join(names)))
        r.links.append((f"Archétype {a['fr']}", f"#a-{a['id']}"))
        return r
    if "safe" in it:
        i = COLS[g]["adv"]
        rows = [m for m in fd(g).get(c["id"], {}).get("moves", []) if i >= 0 and len(m) > i and num(m[i]) is not None]
        bad = sorted(rows, key=lambda m: num(m[i]))[:6]
        r.text = f"Les coups de **{c['n']}** les plus punissables en garde :" if bad else "Pas de données de garde pour ce jeu."
        r.fields = [(move_label(g, m)[:256], str(m[i])) for m in bad]
        return r
    if "players" in it:
        pl = gd.get("pl") or []
        r.text = "\n".join(f"• **{p['n']}** ({p.get('cc', '')}) — {p.get('fr', '')}" for p in pl[:6]) or "Pas de joueurs référencés."
        return r
    if "tier" in it:
        r.text = tier_text(c) or "Pas de tier list pour ce jeu."
        return r
    if "guide" in it:
        r.text = f"*{c['w']}*\nArchétype **{a['fr']}** : {a['desc'].split('. ')[0]}."
        if gd.get("pick"):
            r.fields.append(("Points forts (d'après " + gd.get("wiki", "le wiki") + ")", "\n".join(f"• {p[:150]}" for p in gd["pick"][:3])))
        if gd.get("avoid"):
            r.fields.append(("Points faibles", "\n".join(f"• {p[:150]}" for p in gd["avoid"][:3])))
        fast = fastest(c, 2)
        if fast:
            r.fields.append(("Coups les plus rapides", ", ".join(f"{move_label(g, m)} ({m[COLS[g]['start']]}f)" for m in fast)))
        if gd.get("page"):
            r.links.append((f"Guide {gd.get('wiki', 'wiki')}", gd["page"]))
        tuto = ((gd.get("vid") or {}).get("tuto") or [])[:1]
        if tuto:
            r.links.append(("Tuto vidéo", f"https://www.youtube.com/watch?v={tuto[0]['id']}"))
        return r
    # par défaut : résumé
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
    r.choices_prompt = f"Plus sur {c['n']}"
    r.choices = [Choice("Comment le jouer", f"guide {c['n']} {GAME_NAMES[g]}"), Choice("Ses combos", f"combos {c['n']} {GAME_NAMES[g]}"),
                 Choice("Tutos vidéo", f"tutos {c['n']} {GAME_NAMES[g]}"), Choice("Ses top players", f"joueurs {c['n']} {GAME_NAMES[g]}"),
                 Choice("Ses coups punissables", f"coups punissables {c['n']} {GAME_NAMES[g]}"), Choice("Persos similaires", f"persos comme {c['n']} {GAME_NAMES[g]}")]
    return r


def compare_reply(a_: dict, b_: dict) -> Reply:
    r = Reply(title=f"{a_['n']} vs {b_['n']}", color=0xB07CFF, links=[(f"Fiche de {a_['n']}", f"#c-{a_['id']}"), (f"Fiche de {b_['n']}", f"#c-{b_['id']}")])
    for c in (a_, b_):
        f = fastest(c, 1)
        bits = [f"{GAMES[c['g']]['n']} · {ARCH[c['a']]['fr']}", tier_text(c) or ""]
        if f:
            bits.append(f"Coup le plus rapide : {move_label(c['g'], f[0])} ({f[0][COLS[c['g']]['start']]}f)")
        r.fields.append((c["n"], "\n".join(x for x in bits if x)[:1024]))
    if a_["g"] == b_["g"]:
        ra, rb = tier_rank(a_), tier_rank(b_)
        if ra != rb and min(ra, rb) < 999:
            best = a_ if ra < rb else b_
            r.text = f"Selon la tier list, **{best['n']}** est mieux classé. Mais un matchup se joue surtout à la maîtrise."
    r.fields.append((f"Contre {b_['n']} ({ARCH[b_['a']]['fr']})", VS_TIPS[b_["a"]]))
    r.fields.append((f"Contre {a_['n']} ({ARCH[a_['a']]['fr']})", VS_TIPS[a_["a"]]))
    return r


# Melee se joue beaucoup à la tier list : persos du haut du classement réputés accessibles, puis les plus exigeants
MELEE_EASY = ["m-marth", "m-sheik", "m-peach", "m-captainfalcon", "m-jigglypuff"]
MELEE_HARD = ["m-fox", "m-falco"]


def beginner_picks(g: str, n: int = 4) -> list[dict]:
    """Persos conseillés pour débuter : seulement la moitié haute de la tier list, polyvalents d'abord."""
    if g == "m":
        return [BYID[i] for i in MELEE_EASY][:n]
    size = (TIERS["src"].get(g) or [None, None, 999])[2]
    top = sorted((c for c in ROSTER if c["g"] == g and tier_rank(c) <= size / 2), key=tier_rank)
    poly = [c for c in top if c["a"] == "poly"]
    return (poly + [c for c in top if c["a"] != "poly"])[:n]


def beginner_reply(games: list[str]) -> Reply:
    r = Reply(title="Par quel perso commencer ?", color=0x5BE08A, links=[("Les archétypes", "#archetypes"), ("Le guide de la frame data", "#guide")])
    r.text = ("Prends un perso du **haut de la tier list** : tu progresses sans te battre contre ton propre perso. "
              "Parmi eux, un **Polyvalent / Shoto** est idéal pour apprendre les bases (neutral, anti-air, punish). "
              "Et surtout, choisis un perso qui te plaît !")
    gg = games or list("musgt")
    for g in gg:
        picks = beginner_picks(g)
        if picks:
            r.fields.append((GAMES[g]["n"], ", ".join(f"{c['n']} ({(TIERS['c'].get(c['id']) or ['', ''])[0] or '#' + str(tier_rank(c))})" for c in picks)))
        if g == "m":
            r.fields.append(("Melee : à savoir", "Le jeu se joue beaucoup à la tier list. **Fox** et **Falco** sont les meilleurs, "
                             "mais aussi les plus exigeants techniquement : vise-les une fois les bases acquises."))
    r.choices_prompt = "Voir un de ces persos"
    r.choices = [Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"guide {c['n']} {GAME_NAMES[c['g']]}", ARCH[c["a"]]["fr"])
                 for g in gg for c in beginner_picks(g, 3)][:25]
    return r


def arch_reply(a: dict, games: list[str]) -> Reply:
    pool = sorted((c for c in ROSTER if c["a"] == a["id"] and (not games or c["g"] in games)), key=tier_rank)
    r = Reply(title=a["fr"], text=a["desc"][:700], color=0xB07CFF, links=[(f"Archétype {a['fr']}", f"#a-{a['id']}")])
    r.fields.append(("Comment le contrer", VS_TIPS[a["id"]]))
    for g in (games or list("musgt")):
        names = [c["n"] for c in pool if c["g"] == g]
        if names:
            r.fields.append((GAMES[g]["n"], ", ".join(names[:15]) + ("…" if len(names) > 15 else "")))
    return r


# ------------------------------------------------------------------ point d'entrée
def answer(question: str, ctx: Ctx | None = None, now: float = 0.0) -> Reply:
    q = frenchify(norm(question))
    if not q:
        return help_reply()
    it = intents(q)
    games = find_games(q)
    if "help" in it and len(q.split()) <= 5:
        return help_reply()
    if "ironman" in it:
        return Reply("Iron Man Randomizer", "Choisis un format (BO3, BO5, FT3 à FT10) et un jeu : une roulette tire le perso de chaque joueur à chaque partie.", links=[("Lancer un set", "#ironman")])

    chars = find_chars(q, games or None)

    # suite de conversation : « et son 2MK ? », « et sur Ultimate ? »
    if not chars and ctx and ctx.char and (now - ctx.t) < 600:
        prev = BYID[ctx.char]
        if games and prev["g"] not in games:
            chars = [c for c in ROSTER if c["g"] in games and squash(c["n"]) == squash(prev["n"])]
        elif (set(q.split()) & FOLLOW) or (len(q.split()) <= 3 and find_moves(prev, q)):
            # vraie suite (« et son 2MK ? », « 2MK ? ») et rien d'autre de plus précis dans la question
            if not (find_lex(q) or find_arch(q) or "beginner" in it or "define" in it):
                chars = [prev]

    distinct = {c["id"][2:] for c in chars}
    if len(chars) >= 2 and len(distinct) >= 2:
        if len(chars) == 2 or "compare" in it:
            a_, b_ = chars[0], chars[1]
            if len(chars) > 2:  # garde un perso par nom, dans le jeu demandé si possible
                byname = {}
                for c in chars:
                    byname.setdefault(c["id"][2:], c)
                a_, b_ = list(byname.values())[:2]
            return compare_reply(a_, b_)
    if len(chars) == 1:
        return char_reply(chars[0], q, it)
    if len(chars) > 1:
        r = Reply(text="Ce nom existe dans plusieurs jeux. Lequel ?", choices_prompt="Choisis le jeu")
        r.choices = [Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"{question} {GAME_NAMES[c['g']]}", ARCH[c["a"]]["fr"]) for c in chars[:25]]
        return r

    if "beginner" in it:
        return beginner_reply(games)

    if "tier" in it and games:
        g = games[0]
        src = TIERS["src"][g]
        arch = find_arch(q)
        pool = [(v[1], BYID[k], v[0]) for k, v in TIERS["c"].items() if k[0] == g and (not arch or BYID[k]["a"] == arch[0]["id"])]
        top = sorted(pool, key=lambda x: x[0])[:10]
        title = f"Tier list {GAMES[g]['n']}" + (f" · {arch[0]['fr']}" if arch else "")
        r = Reply(title, "\n".join(f"{rk}. **{c['n']}**" + (f" ({t})" if t else "") for rk, c, t in top) + f"\n\nSource : {src[0]}, {src[1]}.", links=[("Toutes les fiches", "#archetypes")], color=0xFF4B4B)
        r.choices_prompt = "Voir un perso"
        r.choices = [Choice(c["n"], f"{c['n']} {GAME_NAMES[g]}", f"#{rk}") for rk, c, _ in top]
        return r

    arch = find_arch(q)
    if arch and "define" not in it:
        return arch_reply(arch[0], games)

    lex = find_lex(q, fuzzy="define" in it)
    if len(lex) >= 2 and "compare" in it:
        r = Reply(title=f"{lex[0][0]} ou {lex[1][0]} ?", color=0x38C7FF, links=[("Lexique complet", "#lexique")])
        r.fields = [(e[0], e[2][:1024]) for e in lex[:3]]
        return r
    if lex and ("define" in it or len(q.split()) <= 4 or not games):
        return lex_reply(lex[0])

    if arch:
        return arch_reply(arch[0], games)

    if "random" in it:
        c = random.choice([c for c in ROSTER if not games or c["g"] in games])
        r = char_reply(c, "", set())
        r.text = f"🎲 Le hasard a choisi **{c['n']}** ({GAMES[c['g']]['n']}).\n" + r.text
        return r

    if games and ("site" in it or len(q.split()) <= 2):
        g = games[0]
        return Reply(GAMES[g]["n"], SITE["GDESC"][g], links=[(f"Les persos de {GAMES[g]['n']}", "#archetypes")])

    return fallback(question, q, games)


def fallback(question: str, q: str, games: list[str]) -> Reply:
    """Rien de sûr : propose les résultats les plus pertinents, dans un menu réservé à l'auteur."""
    r = Reply(text="Je ne suis pas sûr d'avoir compris. Tu cherches l'un de ces sujets ?", choices_prompt="Choisis ce que tu cherches", confident=False)
    seen = set()
    hits = search(q, 12)
    fuzzy_char = False
    for score, typ, key in hits:
        if key in seen:
            continue
        seen.add(key)
        if typ == "char":
            c = BYID[key]
            if games and c["g"] not in games:
                continue
            r.choices.append(Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"{c['n']} {GAME_NAMES[c['g']]}", c["w"][:100]))
        elif typ == "lex":
            e = next(x for x in LEX if x[0] == key)
            r.choices.append(Choice(f"Lexique : {e[0]}", f"c'est quoi {e[0]}", e[2][:100]))
        else:
            a = ARCH[key]
            r.choices.append(Choice(f"Archétype : {a['fr']}", f"archétype {a['fr']}", a["desc"][:100]))
    words = [w for w in q.split() if w not in _STOP and len(w) > 2]
    for w in words:  # fautes de frappe sur un nom de perso
        for k in difflib.get_close_matches(w, [k.replace(" ", "") for k in _ALL_KEYS], n=3, cutoff=0.72):
            for kk, cid in _CHAR_KEYS:
                if kk.replace(" ", "") == k and cid not in seen:
                    seen.add(cid)
                    fuzzy_char = fuzzy_char or difflib.SequenceMatcher(None, k, w).ratio() >= 0.8
                    c = BYID[cid]
                    r.choices.insert(0, Choice(f"{c['n']} ({GAMES[c['g']]['n']})", f"{c['n']} {GAME_NAMES[c['g']]}", ARCH[c["a"]]["fr"]))
    r.choices = r.choices[:20]
    r.choices += [Choice("Par quel perso commencer ?", "quel perso pour débuter", "Conseils pour débuter"),
                  Choice("Les archétypes", "archétype polyvalent", "Les 9 familles de persos"),
                  Choice("Un perso au hasard", "perso au hasard", "Laisse le hasard choisir")]
    r.links = [("Ouvrir le site", "#accueil")]
    # rien qui touche au jeu : phrase banale, Amano répondra normalement (persona.casual) au lieu du menu
    r.off_topic = not games and not fuzzy_char and not about_fgc(q) and (not hits or hits[0][0] < 4.6)
    return r


def help_reply() -> Reply:
    return Reply(
        "Amano · aide",
        "Écris **Amano** suivi de ta question. Exemples :\n"
        "• Amano, frame data du 5MP de Ryu sur SF6 — puis « et son 2MK ? »\n"
        "• Amano, le f-smash de Mario sur Ultimate est safe ?\n"
        "• Amano, combos de Sol sur Strive · tutos de Jin sur Tekken\n"
        "• Amano, Fox ou Falco sur Melee ? · Amano, comment jouer contre un zoner ?\n"
        "• Amano, par quel perso commencer sur SF6 ?\n"
        "• Amano, persos comme Ryu · Amano, poids de Bowser sur Ultimate\n"
        "• Amano, c'est quoi un frame trap ? · Amano, tier list SF6",
        links=[("Ouvrir le site", "#accueil")],
    )
