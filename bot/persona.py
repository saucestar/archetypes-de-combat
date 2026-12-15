"""La personnalité d'Amano : une idol des jeux de combat, pétillante et encourageante.

Elle habille les réponses (une phrase d'accroche avant, un encouragement après, des kaomojis),
répond aux bonjours, mercis et compliments, et donne sa voix aux messages du bot.
Les données (frame data, tableaux, liens) ne sont jamais modifiées : seul le ton change.
"""
from __future__ import annotations

import random
import re

from knowledge import Reply, norm, has_phrase

KAO = ["(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "(๑˃ᴗ˂)ﻭ", "(っ˘ω˘ς )", "٩(◕‿◕)۶", "(≧◡≦)", "☆(ゝω・)v", "(｡•̀ᴗ-)✧", "ヽ(>∀<☆)ノ", "(*^▽^*)", "✧٩(ˊᗜˋ*)و✧"]
SHY = ["(〃▽〃)", "(⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)", "(*/ω＼*)", "(〃ω〃)"]
SAD = ["(｡•́︿•̀｡)", "(´；ω；`)", "(＞﹏＜)"]
SPARK = ["✨", "💖", "🌟", "🎀", "⭐", "💫"]

INTRO = {
    "frame": ["Frame data toute fraîche, rien que pour toi~ {k}", "Et voilà les chiffres, servis avec le sourire ! {k}",
              "Amano a sorti son carnet de frames ! {k}", "Tadaa~ ! Le coup est décortiqué {k}"],
    "char": ["Ooh, {name} ! Excellent choix~ {k}", "{name} ? Amano adore ce perso ! {k}", "Voici la fiche de {name}, toute pimpante~ {k}",
             "Présentation spéciale : {name} ! {k}"],
    "compare": ["Un duel au sommet ! Que le meilleur gagne~ {k}", "Face-à-face ! Amano a préparé le comparatif {k}"],
    "lex": ["Petite leçon d'Amano-sensei ! {k}", "Retiens bien celui-là, c'est important~ {k}", "Vocabulaire de la FGC, en avant ! {k}"],
    "arch": ["Parlons style de jeu ! {k}", "Chaque archétype a son charme~ {k}"],
    "tier": ["Le classement officiel ! Mais ton perso préféré reste le meilleur dans ton cœur~ {k}", "Voici la tier list ! Ne la prends pas trop au sérieux, hein ? {k}"],
    "beginner": ["Bienvenue dans la FGC ! Amano va t'accompagner pas à pas~ {k}", "Un nouveau challenger ! Amano est trop contente {k}"],
    "choices": ["Hmm… Amano hésite un peu {s}", "Oups, Amano n'est pas sûre d'avoir compris {s}", "Aide Amano à viser juste~ {s}"],
    "ambig": ["Oh, il y en a plusieurs ! Tu parles duquel ? {k}", "Plusieurs persos portent ce nom~ Lequel veux-tu ? {k}"],
    "random": ["La roulette d'Amano a parlé ! {k}"],
    "other": ["Et voilà~ {k}", "Amano est là pour toi ! {k}"],
}
OUTRO = ["Ganbatte en training mode ! {e}", "Tu vas tout casser, Amano y croit ! {e}", "On se retrouve en ranked~ {e}",
         "Pense à t'hydrater entre deux sets ! {e}", "Fighting ! {e}", "Un set à la fois, et tu vas progresser ! {e}",
         "Amano te soutient depuis les gradins ! {e}"]

GREET = ["Konnichiwa~ ! Ici Amano, ton idol des jeux de combat {k} Pose-moi une question : frame data, persos, combos, lexique…",
         "Coucou ! Amano est en pleine forme aujourd'hui {k} Qu'est-ce que je peux faire pour toi ?",
         "Yahoo~ ! Amano à ton service {k} Demande-moi n'importe quel perso ou coup !"]
THANKS = ["De rien~ ! Amano est toujours là pour toi {k}", "Avec plaisir ! Reviens quand tu veux {k}", "Hehe, merci à toi ! {k}"]
COMPLI = ["Kyaa~ ! Tu vas faire rougir Amano {s}", "Ehehe… merci, Amano est toute gênée {s}", "M-merci ! Amano va donner le meilleur d'elle-même {s}"]
WHO = ("Je suis **Amano**, l'idol officielle d'Archétypes de Combat {k} Mon rêve ? Que tout le monde progresse en jeu de combat ! "
       "Je connais la frame data, les combos, les tier lists et le lexique de Melee, Ultimate, SF6, Strive et Tekken 8.")
LOVE = ["Amano aime tous les persos du roster ! Mais chut… elle a un faible pour les shotos {k}", "Le meilleur perso, c'est celui qui te rend heureux en jeu {k}"]

HELP_INTRO = "Konnichiwa~ ! Ici **Amano**, ton idol des jeux de combat {k}\nÉcris **Amano** suivi de ta question, et je réponds en chantant ! Par exemple :\n"

LOCKED = ["Ce menu est réservé à la personne qui a posé la question~ Écris « Amano » suivi de ta propre question, et je m'occupe de toi aussi ! {k}",
          "Hé hé, pas touche~ Ce menu appartient à quelqu'un d'autre ! Pose-moi ta question et j'en fais un rien que pour toi {k}"]
EXPIRED = "Ce menu s'est endormi… repose ta question à Amano ! (－ω－) zzZ"
FOOTER = "Amano ✧ Archétypes de Combat · pour {who}"


def k() -> str:
    return random.choice(KAO)


def _fill(t: str, **kw) -> str:
    return t.format(k=k(), s=random.choice(SHY), e=random.choice(SPARK), **kw)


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


def decorate(r: Reply) -> Reply:
    """Ajoute la voix d'Amano autour de la réponse, sans toucher aux données."""
    kind = kind_of(r)
    name = r.title.split(" · ")[0] if r.title else "ce perso"
    intro = _fill(random.choice(INTRO.get(kind, INTRO["other"])), name=name)
    # textes neutres de la recherche remplacés par la voix d'Amano
    body = re.sub(r"^(Je ne suis pas sûr d'avoir compris\. |Ce nom existe dans plusieurs jeux\. |Plusieurs coups correspondent[^.]*\. )", "", r.text)
    body = body.replace("Tu cherches l'un de ces sujets ?", "Tu cherches l'un de ces sujets ? Choisis dans le menu juste en dessous~")
    outro = "" if kind in ("choices", "ambig") else "\n\n*" + _fill(random.choice(OUTRO)) + "*"
    r.text = f"{intro}\n{body}".strip() + outro
    if r.choices_prompt:
        r.choices_prompt = r.choices_prompt + " ✧"
    return r


def smalltalk(question: str) -> Reply | None:
    """Bonjours, mercis, compliments… Renvoie None si c'est une vraie question de jeu."""
    q = norm(question)
    words = q.split()
    if not q:
        return None
    if len(words) <= 6 and any(has_phrase(q, w) for w in ("merci", "thanks", "thx", "arigato", "arigatou", "trop bien", "parfait", "genial")):
        return Reply(text=_fill(random.choice(THANKS)), color=0xFF6FCF)
    if len(words) <= 8 and any(has_phrase(q, w) for w in ("mignonne", "belle", "jolie", "adorable", "kawaii", "je t aime", "t es la meilleure", "tu es la meilleure", "trop forte", "best bot")):
        return Reply(text=_fill(random.choice(COMPLI)), color=0xFF6FCF)
    if any(has_phrase(q, w) for w in ("qui es tu", "t es qui", "tu es qui", "presente toi", "c est qui amano")):
        return Reply(title="Amano ✧ idol des jeux de combat", text=_fill(WHO), color=0xFF6FCF, links=[("Le site", "#accueil")])
    if any(has_phrase(q, w) for w in ("ton perso prefere", "ton main", "tu mains qui", "tu joues qui", "ton perso favori")):
        return Reply(text=_fill(random.choice(LOVE)), color=0xFF6FCF)
    if len(words) <= 4 and any(has_phrase(q, w) for w in ("salut", "bonjour", "coucou", "hello", "yo", "hey", "konnichiwa", "bonsoir", "wesh", "cc")):
        return Reply(text=_fill(random.choice(GREET)), color=0xFF6FCF)
    return None


def help_text(examples: str) -> str:
    return _fill(HELP_INTRO) + examples + "\n\n*" + _fill(random.choice(OUTRO)) + "*"
