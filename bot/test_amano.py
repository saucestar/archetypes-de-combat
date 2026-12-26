"""Tests du cerveau d'Amano (sans Discord) : python3 test_amano.py"""
import re

from knowledge import Ctx, answer

FAILS = []


def check(q, ok, ctx=None, now=0.0, show=False):
    r = answer(q, ctx, now)
    txt = " ".join([r.title, r.text] + [f"{k} {v}" for k, v in r.fields] + [c.label for c in r.choices])
    good = ok(r, txt)
    if not good:
        FAILS.append(q)
    print(("OK  " if good else "ÉCHEC"), q, "→", (r.title or r.text)[:70].replace("\n", " "))
    if show or not good:
        print("     ", txt[:300].replace("\n", " "))
    return r


has = lambda *w: (lambda r, t: all(x.lower() in t.lower() for x in w))
menu = lambda *w: (lambda r, t: r.choices and all(any(x.lower() in c.label.lower() for c in r.choices) for x in w))

# frame data
check("trouve la frame data du 5MP de Ryu sur SF6", has("5MP", "Startup", "-1"))
check("nair de fox melee", has("Nair", "Startup"))
check("fsmash de mario ultimate", has("Forward Smash", "Shield adv"))
check("df1 de jin tekken", has("df+1", "i13"))
check("ramlethal 2S", has("2S", "Startup"))
check("up b de marth ultimate", has("Up B"))
# safe / punissable
check("le 2HP de ryu sf6 est safe ?", has("punissable"))
check("le 5LP de ryu sf6 est safe ?", has("safe"))
check("coups punissables de ken sf6", has("punissables"))
# ambiguïtés et fautes
check("ryu", menu("SF6", "Ultimate"))
check("marht melee", has("Marth"))
check("kazuya", menu("Tekken", "Ultimate"))
# mémoire de conversation
ctx = Ctx()
r = check("5MP de Ryu SF6", has("5MP"))
ctx = Ctx(r.char, 0.0)
check("et son 2MK ?", has("2MK"), ctx, 10)
check("et ses combos ?", has("Combos de **Ryu**"), ctx, 20)
check("et sur Ultimate ?", has("Ryu", "Ultimate"), ctx, 30)
check("et son 2MK ?", lambda r, t: "2MK" not in t, Ctx(r.char, 0.0), 9999)   # mémoire expirée
ctx2 = Ctx("s-ryu", 0.0)   # après une question sur Ryu, une nouvelle question ne doit pas parler de Ryu
check("c'est quoi un frame trap", has("Frame trap"), ctx2, 5)
check("par quel perso commencer", has("Polyvalent"), ctx2, 5)
check("tier list strive", has("Tier list Strive"), ctx2, 5)
# intentions sur un perso
check("combos de sol strive", has("Combos de **Sol"))
check("tutos de jin tekken", has("youtube.com"))
check("comment jouer giovanna strive", has("Points forts"))
check("meilleurs joueurs de puff melee", has("Hungrybox"))
check("poids de bowser ultimate", has("Poids"))
check("persos comme ryu sf6", has("Polyvalent", "Ken"))
check("Steve est où dans la tier list ultimate ?", has("S+", "#1"))
# comparaisons
check("fox ou falco sur melee ?", has("Fox vs Falco", "Contre"))
check("ryu vs zangief sf6", has("Contre Zangief"))
# anglais et français écrit vite
check("what is a frame trap", has("Frame trap"))
check("ryu's cr.mk frame data sf6", has("2MK", "Startup"))
check("is ryu 2HP safe on sf6", has("punissable"))
check("best characters in sf6", has("Tier list SF6"))
check("who should i play in strive", has("Par quel perso", "Strive"))
check("how to beat a zoner", has("Zoner", "contrer"))
check("fox or falco in melee", has("Fox vs Falco"))
check("what does okizeme mean", has("Okizeme"))
check("Mario up special ultimate", has("Up B"))
check("standing heavy kick ken sf6", has("5HK"))
check("jumping medium punch ryu sf6", has("j.MP"))
check("le poing moyen accroupi de ryu sf6", has("2MP"))
check("c koi un frame trap", has("Frame trap"))
check("smash vers le haut de mario ultimate", has("Up Smash"))
check("dracaufeu ultimate", has("Dracaufeu"))
# lexique
check("c'est quoi un frame trap", has("Frame trap", "counter"))
check("c'est quoi l'okizeme", has("Okizeme"))
check("whiff punish ça veut dire quoi", has("Whiff punish"))
check("c'est quoi le neutrall", has("Neutral"))
check("différence entre safe jump et meaty", has("Safe jump", "Meaty"))
# archétypes, tier lists, débutants
check("quels persos rushdown sur tekken", has("Rushdown", "Tekken 8", "contrer"))
check("comment jouer contre un zoner", has("Zoner", "contrer"))
check("tier list sf6", has("Tier list SF6", "Sagat"))
check("meilleurs grapplers sur sf6", has("Grappler"))
check("quel perso pour débuter sur sf6", has("Polyvalent", "SF6"))
check("quel perso pour débuter sur melee", lambda r, t: "Marth" in t and "Fox" in t and not any(x in t for x in ("Yoshi", "Dr. Mario", "Game & Watch")))
def top_half(r, t):
    from knowledge import TIERS, BYID
    ok = True
    for c in r.choices:
        name, game = c.label.rsplit(" (", 1)
        cid = next(i for i, x in BYID.items() if x["n"] == name and TIERS["src"][i[0]] and game.startswith(__import__("knowledge").GAMES[i[0]]["n"]))
        ok &= TIERS["c"][cid][1] <= TIERS["src"][cid[0]][2] / 2
    return ok and bool(r.choices)
check("par quel perso commencer", top_half)
check("jsuis perdu je sais pas quoi jouer", has("Polyvalent"))
check("un perso au hasard sur strive", has("hasard", "Strive"))
check("iron man", has("Iron Man"))
check("aide", has("Exemples"))
# questions floues : menu de choix
check("un truc qui saute partout avec des projectiles", lambda r, t: bool(r.choices) and not r.confident)

# personnalité (persona.py) : petite conversation et voix d'Amano autour des données
import persona
for q, want in [("salut", ""), ("hello", ""), ("merci !", ""), ("thanks", ""), ("t'es trop mignonne", ""), ("t'es qui ?", "19 ans"),
                ("who are you", "19"), ("quoi ?", "Quoicoubeh"), ("t'es nulle", "")]:
    r = persona.smalltalk(q)
    good = bool(r) and want in r.text and not re.search(r"idol|~|ω|✧", r.text)
    FAILS.extend([] if good else [q]); print(("OK  " if good else "ÉCHEC"), q, "→", r.text[:60] if r else None)
for q in ("frame data de ryu", "le perso le plus nul de sf6", "fox ou falco"):
    good = persona.smalltalk(q) is None
    FAILS.extend([] if good else ["bavardage " + q]); print(("OK  " if good else "ÉCHEC"), "pas du bavardage :", q)
plain = persona.decorate(answer("5MP de Ryu SF6"), rand=lambda: 0.99)
ref = persona.decorate(answer("2HP de Ryu SF6"), rand=lambda: 0)
good = "\n\n*" not in plain.text and re.search(r"\n\n\*.+\*$", ref.text) and "-1" in plain.text
FAILS.extend([] if good else ["références rares"]); print(("OK  " if good else "ÉCHEC"), "références rares :", ref.text.splitlines()[-1])
# phrases banales
import bot as _bot
for q, want in [("ça va ?", None), ("raconte moi une blague", None), ("il est quelle heure", " h "), ("pile ou face", None),
                ("choisis entre pizza et sushi", None), ("ma copine m'a quitté", None), ("je veux mourir", "3114"), ("how are you", None)]:
    r = persona.smalltalk(q)
    good = bool(r) and (not want or want in r.text)
    FAILS.extend([] if good else ["banal " + q]); print(("OK  " if good else "ÉCHEC"), q, "→", r.text[:50] if r else None)
for q in ("je suis nul sur sf6 quel perso prendre", "yo ryu sf6", "tu préfères Fox ou Falco ?"):
    r = _bot.respond(q)
    good = bool(r.char or r.title)
    FAILS.extend([] if good else ["jeu " + q]); print(("OK  " if good else "ÉCHEC"), "le jeu d'abord :", q)
for q in ("tu connais Angèle ?", "il fait beau aujourd'hui", "mon chat est malade"):
    r = _bot.respond(q)
    good = not r.choices and r.color == 0xFF6FCF
    FAILS.extend([] if good else ["hors sujet " + q]); print(("OK  " if good else "ÉCHEC"), "hors sujet sans menu :", q, "→", r.text[:50])
# réponses en anglais
for q, want in [("how are you", None), ("is ryu 2HP safe in sf6", "punishable"), ("who should i play in melee", "Which character"), ("do you know Taylor Swift?", None)]:
    r = _bot.respond(q)
    t = " ".join([r.title, r.text] + [f"{k} {v}" for k, v in r.fields])
    good = r.lang == "en" and (not want or want in t) and "en garde" not in t
    FAILS.extend([] if good else ["anglais " + q]); print(("OK  " if good else "ÉCHEC"), "en anglais :", q, "→", t[:60].replace(chr(10), " "))
r = _bot.respond("en:guide Marth Smash Melee")
good = r.lang == "en" and r.title.startswith("Marth") and "Several moves" not in r.text
FAILS.extend([] if good else ["menu anglais"]); print(("OK  " if good else "ÉCHEC"), "choix d'un menu anglais →", r.title)
good = _bot.respond("le 2HP de ryu sf6 est safe ?").lang == "fr"
FAILS.extend([] if good else ["reste en français"]); print(("OK  " if good else "ÉCHEC"), "une question en français reste en français")
# couleurs du pseudo
import colors
for q, want in [("mets moi en bleu marine", (4, 0)), ("je veux la couleur rouge pastel", (0, 3)), ("give me light green color", (3, 2)),
                ("couleur", "menu"), ("enlève ma couleur", "off"), ("je veux du rose", (6, None)), ("frame data de ryu", None), ("je veux jouer ryu", None)]:
    good = colors.color_request(q) == want
    FAILS.extend([] if good else ["couleur " + q]); print(("OK  " if good else "ÉCHEC"), "couleur :", q, "→", colors.color_request(q))
good = len(colors.COLOR_NAMES) == 32 and all(len(sh) == 4 for _, _, sh in colors.COLORS)
FAILS.extend([] if good else ["32 couleurs"]); print(("OK  " if good else "ÉCHEC"), "8 couleurs × 4 nuances")
r = persona.decorate(answer("5MP de Ryu SF6"))
good = "-1" in r.text and r.fields[0][0] == "Startup"     # les données restent intactes
FAILS.extend([] if good else ["decorate"]); print(("OK  " if good else "ÉCHEC"), "decorate garde la frame data")
good = persona.smalltalk("frame data de ryu") is None
FAILS.extend([] if good else ["smalltalk faux positif"]); print(("OK  " if good else "ÉCHEC"), "une vraie question n'est pas du bavardage")

print(f"\n{len(FAILS)} échec(s)" + (" : " + " | ".join(FAILS) if FAILS else ""))
raise SystemExit(1 if FAILS else 0)
