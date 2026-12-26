"""Rôles de couleur du pseudo : 8 couleurs × 4 nuances (la plus profonde, foncé, clair, pastel).

Mêmes rôles que la version Cloudflare (worker/amano-worker.js). Ils sont rangés par couleur dans la liste
des rôles, juste sous le rôle d'Amano, pour que la couleur s'affiche par-dessus celles des autres rôles.
"""
from __future__ import annotations

from knowledge import norm, has_phrase

# (couleur, emoji, [(nuance, nom du rôle, couleur)])
COLORS = [
    ("Rouge", "🔴", [("Bordeaux", "Rouge bordeaux", 0x800020), ("Foncé", "Rouge foncé", 0xB3261E), ("Clair", "Rouge clair", 0xFF5A5A), ("Pastel", "Rouge pastel", 0xFFB3B3)]),
    ("Orange", "🟠", [("Brûlé", "Orange brûlé", 0xA6430F), ("Foncé", "Orange foncé", 0xE0600F), ("Clair", "Orange clair", 0xFFA552), ("Pastel", "Orange pastel", 0xFFD3AD)]),
    ("Jaune", "🟡", [("Moutarde", "Jaune moutarde", 0xB8920F), ("Foncé", "Jaune foncé", 0xE8B000), ("Clair", "Jaune clair", 0xFFE15C), ("Pastel", "Jaune pastel", 0xFFF2B3)]),
    ("Vert", "🟢", [("Sapin", "Vert sapin", 0x14532D), ("Foncé", "Vert foncé", 0x2E8B3E), ("Clair", "Vert clair", 0x6EE07F), ("Pastel", "Vert pastel", 0xC2F2C9)]),
    ("Bleu", "🔵", [("Marine", "Bleu marine", 0x1B2A80), ("Foncé", "Bleu foncé", 0x1F63C4), ("Clair", "Bleu clair", 0x5CC4FF), ("Pastel", "Bleu pastel", 0xB8E2FF)]),
    ("Violet", "🟣", [("Aubergine", "Violet aubergine", 0x4B1670), ("Foncé", "Violet foncé", 0x7D2DB0), ("Clair", "Violet clair", 0xB58CFF), ("Pastel", "Violet pastel", 0xE2D2FF)]),
    ("Rose", "🌸", [("Framboise", "Rose framboise", 0xB0124F), ("Foncé", "Rose foncé", 0xE0287A), ("Clair", "Rose clair", 0xFF85BC), ("Pastel", "Rose pastel", 0xFFCFE3)]),
    ("Noir et blanc", "⚪", [("Noir", "Noir", 0x161616), ("Gris foncé", "Gris foncé", 0x5A5A5A), ("Gris clair", "Gris clair", 0xB4B4B4), ("Blanc", "Blanc", 0xF5F5F5)]),
]
COLOR_NAMES = [name for _, _, shades in COLORS for _, name, _ in shades]
FAMILY_WORDS = {"rouge": 0, "red": 0, "orange": 1, "jaune": 2, "yellow": 2, "vert": 3, "verte": 3, "green": 3, "bleu": 4, "bleue": 4, "blue": 4,
                "violet": 5, "violette": 5, "mauve": 5, "purple": 5, "rose": 6, "pink": 6, "noir": 7, "black": 7, "gris": 7, "grey": 7, "gray": 7,
                "blanc": 7, "white": 7}
SHADE_WORDS = {"fonce": 1, "foncee": 1, "dark": 1, "clair": 2, "claire": 2, "light": 2, "pastel": 3, "pale": 3}


def _has(q: str, pattern: str) -> bool:
    import re
    return re.search(rf"(?<![a-z0-9])({pattern})(?![a-z0-9])", q) is not None


def color_request(question: str):
    """Couleur demandée dans une phrase (« mets-moi en bleu marine », « give me light green ») :
    (couleur, nuance), (couleur, None) si la nuance manque, "menu", "off" ou None."""
    q = norm(question)
    color_word = "couleurs?|colou?rs?"
    if not (_has(q, color_word + "|pseudo") or _has(q, "mets moi|met moi|donne moi|passe moi|je veux|je voudrais|give me|make me|set me")):
        return None
    if _has(q, "prefere|preferee|favorite|favourite"):
        return None
    if _has(q, "enleve|retire|supprime|remove|enlever|retirer|plus de") and _has(q, color_word):
        return "off"
    for f, (_, _, shades) in enumerate(COLORS):
        for s, (label, name, _) in enumerate(shades):
            if has_phrase(q, norm(name)) or (s == 0 and has_phrase(q, norm(label))):
                return (f, s)
    w = q.split()
    fam = next((FAMILY_WORDS[x] for x in w if x in FAMILY_WORDS), None)
    if fam is not None:
        if fam == 7:
            if "noir" in w or "black" in w:
                return (7, 0)
            if "blanc" in w or "white" in w:
                return (7, 3)
            return (7, 2 if any(SHADE_WORDS.get(x) == 2 for x in w) else 1)
        return (fam, next((SHADE_WORDS[x] for x in w if x in SHADE_WORDS), None))
    return "menu" if _has(q, color_word) else None


def ordered_positions(roles: list[dict], guild_id: str, bot_role_ids: set[str], color_ids: list[str]) -> list[dict]:
    """Nouvelles positions : rôles de couleur groupés juste sous le rôle le plus bas du bot, dans l'ordre de COLORS.
    Discord laisse plusieurs rôles à la même position : toute la liste est renumérotée (rôles du bot et au-dessus compris,
    sans changer leur ordre), sinon Discord refuse. Renvoie une liste vide si tout est déjà en place."""
    is_color = set(color_ids)
    rest = sorted((r for r in roles if r["id"] != guild_id and r["id"] not in is_color), key=lambda r: (r["position"], int(r["id"]) if str(r["id"]).isdigit() else 0))
    cut = next((i for i, r in enumerate(rest) if r["id"] in bot_role_ids), len(rest))
    order = [r["id"] for r in rest[:cut]] + list(reversed(color_ids)) + [r["id"] for r in rest[cut:]]
    current = {r["id"]: r["position"] for r in roles}
    wanted = [{"id": rid, "position": i + 1} for i, rid in enumerate(order)]
    return wanted if any(current.get(x["id"]) != x["position"] for x in wanted) else []
