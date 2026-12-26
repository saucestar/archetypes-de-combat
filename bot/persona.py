"""La personnalité d'Amano : 19 ans, française, joue aux jeux de combat depuis le collège.

Elle parle normalement, tutoie et va droit au but. Les références TikTok et l'argot ne sortent que de temps
en temps (OUTRO_CHANCE), quand ça tombe bien, jamais à chaque phrase. Elle répond aux bonjours, mercis et
compliments, en français comme en anglais. Les données (frame data, tableaux, liens) ne sont jamais modifiées :
seul le ton change.
"""
from __future__ import annotations

import random
import re

import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from knowledge import Reply, norm, has_phrase, frenchify, about_fgc

OUTRO_CHANCE = 0.3

INTRO = {
    "frame": ["Voilà ce que ça donne :", "Les chiffres :", "Tiens :", ""],
    "char": ["{name}, bon choix.", "Ok, {name}.", "Alors, {name} :", ""],
    "compare": ["Ok, je te pose les deux côte à côte.", "Le face-à-face :"],
    "lex": ["", "Alors :", "Facile, celle-là."],
    "arch": ["", "Le style de jeu en bref :"],
    "tier": ["Le classement actuel :", ""],
    "beginner": ["Bienvenue dans la FGC !", "Bonne question, et la réponse est plus simple qu'on croit."],
    "choices": ["J'ai pas tout capté, tu parles de quoi ?", "Hmm, j'hésite entre plusieurs trucs.", "Pas sûre d'avoir compris. C'est l'un de ceux-là ?"],
    "ambig": ["Y'en a plusieurs avec ce nom. Lequel ?", "Plusieurs jeux ont ce perso, tu parles duquel ?"],
    "random": [""],
    "other": [""],
}
# lignes de fin rares, choisies selon le contexte : c'est là que sortent les références
OUTRO = {
    "frame": ["Si c'est négatif en garde et que tu le spam, c'est un skill issue, pas un problème de perso.", "Lab ça 10 minutes et c'est validé.",
              "Retiens-le, ça fait +1000 aura quand tu punis au bon moment."],
    "punish": ["Bref, celui-là, en garde, t'es cuit.", "Le spammer en garde ? On est pas là pour souffrir."],
    "char": ["Le training mode t'attend, bon courage.", "Main ça et ton rang va prendre cher. Dans le bon sens.", "Il a cuisiné, ce perso."],
    "compare": ["Spoiler : le gagnant c'est celui qui joue le mieux.", "La tier list, c'est pas une excuse. Enfin, un peu quand même."],
    "lex": ["Maintenant tu peux le placer en soirée. Ou pas.", "Voilà, t'as appris un mot, on applaudit."],
    "tier": ["Ton perso est en bas ? Skill issue, pas tier issue.", "À prendre avec des pincettes, hein. Les joueurs comptent plus que la liste."],
    "beginner": ["Et surtout, prends celui qui te donne envie. Le reste, ça vient.", "Tu vas te faire défoncer au début, c'est normal. Tout le monde est passé par là."],
    "arch": ["Chaque style a ses victimes. Choisis ton camp."],
    "random": ["Le hasard a parlé, on discute pas.", "Pas de remboursement."],
    "other": [],
}

# petite conversation (hors jeux de combat) : mêmes règles que la version Cloudflare, lues dans worker/amano-worker.js
_JS = (Path(__file__).resolve().parent.parent / "worker" / "amano-worker.js").read_text(encoding="utf-8")
TALK = json.loads(_JS[_JS.index("/*TALK*/") + 8:_JS.index("/*FIN TALK*/")])

HELP_INTRO = "Salut, moi c'est **Amano**. Écris « Amano » suivi de ta question (en français ou en anglais). Par exemple :\n"

LOCKED = ["Ce menu, c'est pas le tien 👀 Écris « Amano » avec ta question et je t'en fais un.",
          "Pas touche, c'est le menu de quelqu'un d'autre. Pose ta question et j'en fais un pour toi."]
EXPIRED = "Ce menu a expiré. Repose ta question."
FOOTER = "Amano · Archétypes de Combat · pour {who}"


def _fill(t: str, **kw) -> str:
    return t.replace("{name}", kw.get("name", ""))


def kind_of(r: Reply) -> str:
    t = (r.title or "")
    if r.choices and not r.confident:
        return "choices"
    if r.text.startswith("Ce nom existe") or r.text.startswith("Plusieurs coups"):
        return "ambig"
    if " vs " in t:
        return "compare"
    if t.startswith("Tier list"):
        return "tier"
    if t.startswith("Par quel perso"):
        return "beginner"
    if r.text.startswith("🎲"):
        return "random"
    if r.char and " · " in t and r.fields and t.split(" · ", 1)[0] and not t.endswith(("Melee", "Ultimate", "SF6", "Strive", "Tekken 8")):
        return "frame"
    if r.char:
        return "char"
    if r.color == 0x38C7FF:
        return "lex"
    if r.color == 0xB07CFF:
        return "arch"
    return "other"


def outro_for(kind: str, r: Reply, rand=random.random) -> str:
    if rand() >= OUTRO_CHANCE:
        return ""
    pool = OUTRO["punish"] if kind == "frame" and "**punissable**" in r.text else OUTRO.get(kind, [])
    return "\n\n*" + random.choice(pool) + "*" if pool else ""


def decorate(r: Reply, rand=random.random) -> Reply:
    """Ajoute la voix d'Amano autour de la réponse, sans toucher aux données."""
    kind = kind_of(r)
    name = r.title.split(" · ")[0] if r.title else "ce perso"
    intro = _fill(random.choice(INTRO.get(kind, INTRO["other"])), name=name)
    body = re.sub(r"^(Je ne suis pas sûr d'avoir compris\. |Ce nom existe dans plusieurs jeux\. |Plusieurs coups correspondent[^.]*\. )", "", r.text)
    body = body.replace("Tu cherches l'un de ces sujets ?", "Choisis dans le menu juste en dessous.")
    outro = "" if kind in ("choices", "ambig") else outro_for(kind, r, rand)
    r.text = f"{intro}\n{body}".strip() + outro
    return r


def _talk_fill(t: str) -> str:
    now = datetime.now(ZoneInfo("Europe/Paris"))
    days = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
    months = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"]
    return (t.replace("{time}", f"{now.hour} h {now.minute:02d}")
             .replace("{date}", f"{days[now.weekday()]} {now.day} {months[now.month - 1]} {now.year}")
             .replace("{coin}", random.choice(["Pile", "Face"])).replace("{dice}", str(random.randint(1, 6))))


def _talk(text: str, **kw) -> Reply:
    return Reply(text=text, color=0xFF6FCF, **kw)


def pick_between(question: str) -> Reply | None:
    """« choisis entre X et Y », « tu préfères X ou Y ? », « pick X or Y » : Amano tranche."""
    m = re.search(r"(?:choisis|choisi|choose|pick|tu pr[ée]f[èe]res?|t pr[ée]f[èe]res?|you prefer|plut[ôo]t)\s*(?:entre|between|:)?\s+(.{1,40}?)\s+(?:ou|or|et|and)\s+(.{1,40}?)\s*[?!.]*$",
                  question.strip(), re.I)
    if not m:
        return None
    x = re.sub(r"^(?:le|la|les|l'|un|une|des|du|the|a|an)\s+", "", random.choice([m[1], m[2]]), flags=re.I).strip()
    t = random.choice(TALK["extra"]["pick"]).replace("{x}", x)
    return _talk(t[0].upper() + t[1:])


def smalltalk(question: str) -> Reply | None:
    """Bonjours, mercis, blagues, heure, humeur… (français ou anglais). None si c'est une vraie question de jeu."""
    q0 = norm(question)
    q1 = frenchify(q0)
    if not q0:
        return None
    n = max(len(q0.split()), 1)
    fgc = about_fgc(q1)
    for r in TALK["rules"]:
        if r.get("max") and n > r["max"]:
            continue
        if fgc and not r.get("fgc"):
            continue
        if any(q0 == p or q1 == p for p in r.get("exact", [])) or any(has_phrase(q0, p) or has_phrase(q1, p) for p in r.get("any", [])):
            return _talk(_talk_fill(random.choice(r["say"])), title=r.get("title", ""), links=[tuple(x) for x in r.get("links", [])])
    return None if fgc else pick_between(question)


def casual(question: str) -> Reply:
    """Phrase banale sans rapport avec le jeu, que rien n'a reconnue : réponse naturelle plutôt qu'un menu."""
    q, raw, ex = norm(question), question.strip(), TALK["extra"]
    if re.match(r"(est ce qu|tu penses qu|tu crois qu|c est vrai qu|do you think|is it|should i|will i|can i|am i|are you|is he|is she)", q):
        return _talk(random.choice(ex["8ball"]))
    if re.match(r"(tu aimes|t aimes|tu kiffes|t kiffes|tu adores|do you like|you like)(?![a-z0-9])", q):
        return _talk(random.choice(ex["like"]))
    if raw.endswith("?"):
        return _talk(random.choice(ex["question"]))
    if re.match(r"(je suis|j suis|jsuis|chui|j ai|je me|je vais|je viens|i m|im|i am|i have|i just)(?![a-z0-9])", q):
        return _talk(random.choice(ex["statement"]))
    return _talk(random.choice(ex["other"]))


def help_text(examples: str) -> str:
    return HELP_INTRO + examples + "\n• « Amano, mets-moi en bleu marine » ou /couleur pour la couleur de ton pseudo"
