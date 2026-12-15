"""Tests du cerveau d'Amano (sans Discord) : python3 test_amano.py"""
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
check("jsuis perdu je sais pas quoi jouer", has("Polyvalent"))
check("un perso au hasard sur strive", has("hasard", "Strive"))
check("iron man", has("Iron Man"))
check("aide", has("Exemples"))
# questions floues : menu de choix
check("un truc qui saute partout avec des projectiles", lambda r, t: bool(r.choices) and not r.confident)

print(f"\n{len(FAILS)} échec(s)" + (" : " + " | ".join(FAILS) if FAILS else ""))
raise SystemExit(1 if FAILS else 0)
