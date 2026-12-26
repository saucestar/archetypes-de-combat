"""Construit le serveur Discord « Archétypes de Combat » via l'API, avec le bot Amano.

Le jeton est lu dans la variable d'environnement DISCORD_TOKEN (jamais écrit dans ce fichier).
Le script est idempotent : il réutilise les rôles et salons qui existent déjà (même nom).

Usage : DISCORD_TOKEN=... python3 setup_server.py   (à relancer sans risque : il ne recrée rien)
"""
import json, os, sys, time, urllib.parse, urllib.request, urllib.error

import colors

API = "https://discord.com/api/v10"
DRY = "--dry-run" in sys.argv

# ---------------------------------------------------------------- structure
GAMES = [  # (rôle, couleur, emoji, préfixe des salons)
    ("Melee",    0xE8E8E8, "🟣", "melee"),
    ("Ultimate", 0xFF4B4B, "🔴", "ultimate"),
    ("SF6",      0xF2C14E, "🟡", "sf6"),
    ("Strive",   0x38C7FF, "🔵", "strive"),
    ("Tekken 8", 0xB07CFF, "🟪", "tekken"),
]
PRONOUNS = [("Il/lui", 0x5B8DEF, "🙋‍♂️"), ("Elle", 0xEF5BA1, "🙋‍♀️"), ("Iel", 0x9B7BEA, "🙋")]
AGE = [("Majeur (18+)", 0x5BE08A, "🔞", "J'ai 18 ans ou plus"),
       ("Mineur (-18)", 0x38C7FF, "🧒", "J'ai moins de 18 ans")]
STAFF = [("Admin", 0xFF6F3C, True), ("Modo", 0xF2C14E, True)]

# permissions (bits)
VIEW, SEND, HISTORY, CONNECT, SPEAK, REACT, EMBED, ATTACH = 1 << 10, 1 << 11, 1 << 16, 1 << 20, 1 << 21, 1 << 6, 1 << 14, 1 << 15
THREADS = 1 << 38  # envoyer dans les fils
P_ADMIN = 1 << 3
P_MOD = (1 << 1) | (1 << 2) | (1 << 13) | (1 << 40) | (1 << 22) | (1 << 23)  # kick, ban, gérer messages, timeout, mute, deafen

TEXT, VOICE, CATEGORY, ANNOUNCE, FORUM = 0, 2, 4, 5, 15

ACCUEIL = ("📌 Accueil", [
    ("bienvenue", TEXT, "Bienvenue sur le serveur !", "readonly"),
    ("règles", TEXT, "Les règles du serveur, à lire avant tout.", "readonly"),
    ("annonces", TEXT, "Annonces du staff.", "readonly"),
    ("présentations", TEXT, "Présente-toi : ton pseudo, tes jeux, tes mains.", None),
])
GENERAL = ("💬 Général", [
    ("général", TEXT, "Discussion libre autour des jeux de combat.", None),
    ("médias", TEXT, "Clips, images, VODs.", None),
    ("trouver-un-partenaire", TEXT, "Cherche quelqu'un pour jouer, tous jeux confondus.", None),
    ("questions", TEXT, "Une question sur un perso, la frame data, le lexique ? C'est ici.", None),
    ("amano", TEXT, "Pose tes questions au bot : « Amano, frame data du 5MP de Ryu sur SF6 ».", None),
    ("hors-sujet", TEXT, "Tout ce qui ne parle pas de jeux de combat.", None),
    ("Vocal général", VOICE, None, None),
])
STAFF_CAT = ("🛡️ Staff", [("staff", TEXT, "Discussion du staff.", None), ("logs", TEXT, "Journal de modération.", None)])


def game_channels(prefix, name):
    return [
        (f"{prefix}-général", TEXT, f"Tout sur {name}.", None),
        (f"{prefix}-matchmaking", TEXT, f"Trouve des adversaires sur {name} (code de salon, région, niveau).", None),
        (f"{prefix}-aide", TEXT, f"Questions sur les persos, la frame data et les techniques de {name}.", None),
        (f"{prefix}-clips", TEXT, f"Tes meilleurs moments sur {name}.", None),
        (f"Vocal {name}", VOICE, None, None),
    ]


RULES = """**📜 Règles du serveur**

**1. Respect.** Pas d'insultes, de harcèlement, de discrimination ni de propos haineux. On peut chambrer en jeu, pas humilier.
**2. Pas de contenu NSFW** ni choquant, nulle part. Le serveur accueille des mineurs.
**3. Mineurs.** Discord est interdit aux moins de 13 ans. Les adultes ne contactent pas les membres mineurs en message privé pour autre chose que le jeu, et ne leur demandent jamais d'informations personnelles.
**4. Pas de spam** ni de pub non sollicitée (serveurs, chaînes, liens d'affiliation). Demande au staff avant.
**5. Bons salons.** Chaque jeu a sa catégorie : choisis tes jeux dans **Salons et rôles** pour y accéder.
**6. Pas de triche** : pas de partage de cheats, de comptes boostés ou de méthodes d'exploit en ligne.
**7. Le staff a le dernier mot.** Un souci ? Mentionne @Modo ou écris à un membre du staff.

En restant sur le serveur, tu acceptes ces règles et les [Conditions d'utilisation de Discord](https://discord.com/terms)."""

WELCOME = """**👋 Bienvenue sur Archétypes de Combat !**

Le serveur des joueurs de **Smash Melee, Smash Ultimate, Street Fighter 6, Guilty Gear Strive et Tekken 8**.

➡️ Lis les règles dans #règles
➡️ Choisis tes jeux, tes pronoms et ta tranche d'âge dans **Salons et rôles** (en haut de la liste des salons) : les catégories de tes jeux apparaissent automatiquement
➡️ Présente-toi dans #présentations
➡️ Une question ? Écris **Amano** suivi de ta question, par exemple « Amano, c'est quoi un frame trap ? »

Bon jeu ! 🎮"""


# ---------------------------------------------------------------- API
def api(method, path, body=None, reason="Mise en place par Amano"):
    if DRY and method != "GET":
        print(f"[dry-run] {method} {path} {json.dumps(body, ensure_ascii=False)[:160] if body else ''}")
        return {"id": f"dry{abs(hash(path + json.dumps(body or {}, sort_keys=True))) % 10**17}"}
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(6):
        req = urllib.request.Request(API + path, data=data, method=method, headers={
            "Content-Type": "application/json",
            "User-Agent": "DiscordBot (archetypes-de-combat, 1.0)",
            "X-Audit-Log-Reason": urllib.parse.quote(reason),
            "Authorization": "Bot " + os.environ.get("DISCORD_TOKEN", "placeholder"),
        })
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                txt = r.read().decode()
                return json.loads(txt) if txt else {}
        except urllib.error.HTTPError as e:
            txt = e.read().decode()
            if e.code == 429:
                wait = json.loads(txt).get("retry_after", 2)
                time.sleep(float(wait) + 0.3)
                continue
            raise SystemExit(f"Erreur {e.code} sur {method} {path} : {txt}")
    raise SystemExit(f"Trop de 429 sur {path}")




def load_env(path=None):
    """Lit le fichier .env à côté du script (KEY=valeur), sans écraser les variables déjà définies."""
    from pathlib import Path
    p = Path(path) if path else Path(__file__).resolve().parent / ".env"
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main():
    load_env()
    if not os.environ.get("DISCORD_TOKEN"):
        raise SystemExit("Il manque DISCORD_TOKEN : copie .env.example en .env et colle le jeton du bot.")
    guilds = api("GET", "/users/@me/guilds")
    if len(guilds) != 1:
        raise SystemExit(f"Le bot doit être sur exactement 1 serveur, il est sur {len(guilds)} : {[g['name'] for g in guilds]}")
    gid = guilds[0]["id"]
    guild = api("GET", f"/guilds/{gid}")
    print("Serveur :", guild["name"], "| communauté :", "COMMUNITY" in guild.get("features", []))

    me = api("GET", "/users/@me")
    bot_roles = [r for r in api("GET", f"/guilds/{gid}/members/{me['id']}").get("roles", [])]

    # ---- rôles
    roles = {r["name"]: r for r in api("GET", f"/guilds/{gid}/roles")}
    everyone = gid  # l'id du rôle @everyone est celui du serveur

    def role(name, color, perms=0, hoist=False):
        if name in roles:
            return roles[name]["id"]
        r = api("POST", f"/guilds/{gid}/roles", {"name": name, "color": color, "permissions": str(perms),
                                                 "hoist": hoist, "mentionable": False})
        roles[name] = r
        print("  rôle créé :", name)
        return r["id"]

    rid = {}
    for name, color, hoist in STAFF:
        rid[name] = role(name, color, P_ADMIN if name == "Admin" else P_MOD, hoist)
    for name, color, *_ in GAMES:
        rid[name] = role(name, color)
    for name, color, _ in PRONOUNS:
        rid[name] = role(name, color)
    for name, color, *_ in AGE:
        rid[name] = role(name, color)

    # ---- rôles de couleur du pseudo (8 couleurs × 4 nuances), rangés par couleur sous le rôle du bot
    for _, _, shades in colors.COLORS:
        for _, name, color in shades:
            rid[name] = role(name, color)
    moves = colors.ordered_positions(api("GET", f"/guilds/{gid}/roles"), gid, set(bot_roles), [rid[n] for n in colors.COLOR_NAMES])
    if moves:
        api("PATCH", f"/guilds/{gid}/roles", moves)
        print("  rôles de couleur rangés par couleur")

    # ---- salons
    chans = api("GET", f"/guilds/{gid}/channels")
    byname = {(c["name"], c.get("parent_id")): c for c in chans}
    cats = {c["name"]: c for c in chans if c["type"] == CATEGORY}

    def ow_public(readonly=False):
        if not readonly:
            return []
        return [{"id": everyone, "type": 0, "allow": str(VIEW | HISTORY | REACT), "deny": str(SEND | THREADS)}]

    def ow_private(role_ids):
        o = [{"id": everyone, "type": 0, "allow": "0", "deny": str(VIEW | CONNECT)}]
        for r in list(role_ids) + bot_roles:
            o.append({"id": r, "type": 0, "allow": str(VIEW | SEND | HISTORY | CONNECT | SPEAK | REACT | EMBED | ATTACH | THREADS), "deny": "0"})
        return o

    def category(name, overwrites, pos):
        if name in cats:
            return cats[name]["id"]
        c = api("POST", f"/guilds/{gid}/channels", {"name": name, "type": CATEGORY, "permission_overwrites": overwrites, "position": pos})
        cats[name] = c
        print("catégorie créée :", name)
        return c["id"]

    def channel(name, ctype, topic, parent, overwrites):
        key = (name, parent)
        if key in byname:
            return byname[key]["id"]
        body = {"name": name, "type": ctype, "parent_id": parent, "permission_overwrites": overwrites}
        if topic and ctype == TEXT:
            body["topic"] = topic
        c = api("POST", f"/guilds/{gid}/channels", body)
        byname[key] = c
        print("  salon créé :", name)
        return c["id"]

    ids = {}
    pos = 0
    for cname, items in (ACCUEIL, GENERAL):
        cid = category(cname, [], pos); pos += 1
        for name, t, topic, mode in items:
            ids[name] = channel(name, t, topic, cid, ow_public(mode == "readonly"))
    for gname, color, emoji, prefix in GAMES:
        ow = ow_private([rid[gname], rid["Modo"], rid["Admin"]])
        cid = category(f"{emoji} {gname}", ow, pos); pos += 1
        for name, t, topic, _ in game_channels(prefix, gname):
            ids[name] = channel(name, t, topic, cid, ow)
    sow = ow_private([rid["Modo"], rid["Admin"]])
    cid = category(STAFF_CAT[0], sow, pos)
    for name, t, topic, _ in STAFF_CAT[1]:
        ids[name] = channel(name, t, topic, cid, sow)

    # ---- messages d'accueil (une seule fois)
    for chan, text in (("règles", RULES), ("bienvenue", WELCOME)):
        msgs = api("GET", f"/channels/{ids[chan]}/messages?limit=5")
        if not any(m.get("author", {}).get("bot") for m in msgs):
            api("POST", f"/channels/{ids[chan]}/messages", {"content": text, "allowed_mentions": {"parse": []}})
            print("message posté dans #" + chan)

    # ---- communauté : salon des règles et des mises à jour
    if "COMMUNITY" in guild.get("features", []):
        api("PATCH", f"/guilds/{gid}", {"rules_channel_id": ids["règles"], "public_updates_channel_id": ids["staff"]})

        # ---- menus de sélection de rôles (Onboarding : « Salons et rôles »)
        seq = int(time.time() * 1000) << 22

        def snow():
            nonlocal seq
            seq += 1
            return str(seq)

        def opt(title, desc, emoji, roles_, chans_=()):
            return {"id": snow(), "title": title, "description": desc, "emoji": {"name": emoji},
                    "role_ids": list(roles_), "channel_ids": list(chans_)}

        prompts = [
            {"id": snow(), "type": 0, "title": "À quels jeux tu joues ?", "single_select": False, "required": True,
             "in_onboarding": True,
             "options": [opt(g, f"Accès à la catégorie {g}", e, [rid[g]],
                             [ids[f"{p}-général"], ids[f"{p}-matchmaking"]]) for g, _, e, p in GAMES]},
            {"id": snow(), "type": 0, "title": "Tes pronoms ?", "single_select": True, "required": False,
             "in_onboarding": True,
             "options": [opt(n, "Affiché sur ton profil du serveur", e, [rid[n]]) for n, _, e in PRONOUNS]},
            {"id": snow(), "type": 0, "title": "Quel âge as-tu ?", "single_select": True, "required": True,
             "in_onboarding": True,
             "options": [opt(n, d, e, [rid[n]]) for n, _, e, d in AGE]},
        ]
        default = [ids[n] for n in ("bienvenue", "règles", "annonces", "présentations", "général", "médias",
                                    "trouver-un-partenaire", "questions", "amano", "hors-sujet")]
        api("PUT", f"/guilds/{gid}/onboarding", {"prompts": prompts, "default_channel_ids": default,
                                                  "enabled": True, "mode": 0})
        print("menus de sélection de rôles configurés (Onboarding)")
    else:
        print("!! La communauté n'est pas activée : les menus de rôles seront créés au prochain lancement.")
    print("Terminé.")


if __name__ == "__main__":
    main()
