"""La personnalité d'Amano : 19 ans, française, joue aux jeux de combat depuis le collège.

Elle parle normalement, tutoie et va droit au but. Les références TikTok et l'argot ne sortent que de temps
en temps (OUTRO_CHANCE), quand ça tombe bien, jamais à chaque phrase. Elle répond aux bonjours, mercis et
compliments, en français comme en anglais. Les données (frame data, tableaux, liens) ne sont jamais modifiées :
seul le ton change.
"""
from __future__ import annotations

import random
import re

from knowledge import Reply, norm, has_phrase, frenchify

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

GREET = ["Salut ! Dis-moi ce que tu cherches : un perso, un coup, une tier list…", "Coucou, ça dit quoi ? Pose ta question.", "Yo. Je t'écoute."]
THANKS = ["Avec plaisir !", "De rien, reviens quand tu veux.", "Pas de souci 🫡"]
COMPLI = ["Arrête, tu vas me faire rougir. Bon, t'avais une question ?", "Merci, je prends. +100 aura pour toi.", "C'est gentil. Je le note quelque part."]
WHO = ("Moi c'est **Amano**, 19 ans, je traîne sur Archétypes de Combat. Je connais la frame data, les combos, les tier lists et le lexique "
       "de Melee, Ultimate, SF6, Strive et Tekken 8. Oui, j'ai peut-être un peu trop de temps libre.")
LOVE = ["Team shotos, je l'assume. Ryu c'est la base.", "Mon cœur dit Ryu, ma tier list dit autre chose. On fait avec."]
INSULT = ["Ratio. Bon, plus sérieusement, dis-moi ce qui va pas.", "Ok. Tu veux une réponse ou juste un câlin ?"]
QUOI = "Quoicoubeh. Pardon, j'ai pas pu m'en empêcher. Tu voulais savoir quoi ?"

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


def smalltalk(question: str) -> Reply | None:
    """Bonjours, mercis, compliments… (français ou anglais). Renvoie None si c'est une vraie question de jeu."""
    q = frenchify(norm(question))
    n = len(q.split())
    if not q:
        return None
    say = lambda t: Reply(text=t, color=0xFF6FCF)
    any_ = lambda ws: any(has_phrase(q, w) for w in ws)
    if q in ("quoi", "hein quoi", "c est quoi"):
        return say(QUOI)
    if n <= 6 and any_(("merci", "thanks", "thank you", "thx", "ty", "trop bien", "parfait", "genial", "nickel")):
        return say(random.choice(THANKS))
    if n <= 6 and any_(("t es nulle", "tu es nulle", "t es nul", "t es bete", "useless", "you suck", "sers a rien", "tu sers a rien")):
        return say(random.choice(INSULT))
    if n <= 8 and any_(("mignonne", "belle", "jolie", "adorable", "je t aime", "t es la meilleure", "tu es la meilleure", "trop forte", "best bot",
                        "you re the best", "love you", "cute")):
        return say(random.choice(COMPLI))
    if any_(("qui es tu", "t es qui", "tu es qui", "presente toi", "c est qui amano", "c est quoi amano", "who are you", "who r u")):
        return Reply(title="Amano", text=WHO, color=0xFF6FCF, links=[("Le site", "#accueil")])
    if any_(("ton perso prefere", "ton main", "tu mains qui", "tu joues qui", "ton perso favori", "your main", "who do you main")):
        return say(random.choice(LOVE))
    if n <= 4 and any_(("salut", "bonjour", "coucou", "hello", "yo", "hey", "hi", "bonsoir", "slt", "cc", "ca dit quoi", "wesh")):
        return say(random.choice(GREET))
    return None


def help_text(examples: str) -> str:
    return HELP_INTRO + examples + "\n• « Amano, mets-moi en bleu marine » ou /couleur pour la couleur de ton pseudo"
