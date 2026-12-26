"""Amano : le bot Discord d'Archétypes de Combat.

Il répond quand un message contient « Amano » (ou le mentionne), en français ou en anglais :
  « Amano, frame data du 5MP de Ryu sur SF6 », « Amano, what is a frame trap? »…
Couleur du pseudo : /couleur (menu privé : 8 couleurs, 4 nuances) ou « Amano, mets-moi en bleu marine ».
Réponses tirées des données du site, avec des liens vers les fiches. Si la question est floue,
il propose un menu de sélection que seul l'auteur de la question peut utiliser.
Tout tourne en local, sans IA externe : il se souvient du dernier perso dont chaque membre a parlé.

Variables d'environnement :
  DISCORD_TOKEN       jeton du bot (obligatoire)
  SITE_URL            adresse du site (par défaut la version GitHub Pages)
"""
from __future__ import annotations

import logging
import os
import random
import re
import time

import discord
from discord import app_commands, ui

import colors
import knowledge
import persona
from knowledge import Reply

log = logging.getLogger("amano")
SITE_URL = os.environ.get("SITE_URL", "https://saucestar.github.io/archetypes-de-combat/").rstrip("/") + "/"
TRIGGER = re.compile(r"(?<![a-z0-9])amano(?![a-z0-9])", re.I)
COOLDOWN = 4.0          # secondes entre deux questions d'un même membre
MENU_TIMEOUT = 300      # durée de vie des menus de choix

intents = discord.Intents.default()
intents.message_content = True   # à activer aussi dans le portail : Bot → Message Content Intent
bot = discord.Client(intents=intents, allowed_mentions=discord.AllowedMentions.none())
tree = app_commands.CommandTree(bot)
_last: dict[int, float] = {}
_ctx: dict[tuple[int, int], knowledge.Ctx] = {}   # (salon, membre) -> dernier perso cité


def site(path: str) -> str:
    return path if path.startswith("http") else SITE_URL + path


def build_embed(r: Reply, author: discord.abc.User) -> discord.Embed:
    e = discord.Embed(title=(r.title or None) and r.title[:256], description=(r.text or None) and r.text[:4000], color=r.color)
    if r.title and r.links:
        e.url = site(r.links[0][1])
    frame = len(r.fields) > 3 and all(len(v) < 30 for _, v in r.fields)
    for name, value in r.fields[:25]:
        e.add_field(name=name[:256], value=value[:1024] or "—", inline=frame)
    if r.thumb:
        e.set_thumbnail(url=site(r.thumb))
    e.set_footer(text=(persona.FOOTER_EN if r.lang == "en" else persona.FOOTER).format(who=author.display_name)[:200])
    return e


class Menu(ui.View):
    """Liens vers le site + menu de choix réservé à l'auteur de la question."""

    def __init__(self, r: Reply, author_id: int):
        super().__init__(timeout=MENU_TIMEOUT)
        self.author_id = author_id
        self.message: discord.Message | None = None
        if r.choices:
            options = [discord.SelectOption(label=c.label[:100] or "?", value=str(i), description=(c.description or None) and c.description[:100])
                       for i, c in enumerate(r.choices[:25])]
            self.queries = [c.query for c in r.choices[:25]]
            select = ui.Select(placeholder=(r.choices_prompt or "Choisis")[:150], options=options, min_values=1, max_values=1)
            select.callback = self.on_select
            self.select = select
            self.add_item(select)
        for label, path in r.links[:4]:
            self.add_item(ui.Button(style=discord.ButtonStyle.link, label=label[:80], url=site(path)))

    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        if interaction.user.id != self.author_id:
            await interaction.response.send_message(persona._fill(random.choice(persona.LOCKED)), ephemeral=True)
            return False
        return True

    async def on_select(self, interaction: discord.Interaction):
        query = self.queries[int(self.select.values[0])]
        await interaction.response.defer()
        r = respond(query, (interaction.channel_id or 0, self.author_id))
        view = Menu(r, self.author_id)
        msg = await interaction.edit_original_response(embed=build_embed(r, interaction.user), view=view)
        view.message = msg
        self.stop()

    async def on_timeout(self):
        if self.message and getattr(self, "select", None):
            self.select.disabled = True
            self.select.placeholder = persona.EXPIRED[:150]
            try:
                await self.message.edit(view=self)
            except discord.HTTPException:
                pass


def help_reply(lang: str = "fr") -> Reply:
    r = knowledge.help_reply()
    if lang == "en":
        return Reply(title="Amano · help", text=persona.EN["help"].replace("/amano ", "Amano, "), color=0xFF6FCF, links=[("Open the site", "#accueil")], lang="en")
    r.text = persona.help_text(r.text.split("Exemples :\n", 1)[-1])
    r.color = 0xFF6FCF
    return r


def respond(question: str, key: tuple[int, int] | None = None) -> Reply:
    """Répond avec la voix d'Amano (en anglais si la question est en anglais) : petite conversation, sinon recherche dans les données du site."""
    lang = persona.detect_lang(question)
    if question.startswith("en:"):           # choix dans un menu d'une réponse en anglais
        lang, question = "en", question[3:]
    talk = persona.smalltalk(question, lang)
    if talk:
        return talk
    now = time.monotonic()
    ctx = _ctx.get(key) if key else None
    r = knowledge.answer(question, ctx, now)
    if key and r.char:
        _ctx[key] = knowledge.Ctx(r.char, now)
    if r.title == "Amano · aide":
        return help_reply(lang)
    if r.off_topic:
        c = persona.casual(question, lang)
        return persona.english(c) if lang == "en" else c
    persona.decorate(r, lang=lang)
    return persona.english(r) if lang == "en" else r


# ------------------------------------------------------------------ couleurs du pseudo
async def ensure_color_roles(guild: discord.Guild) -> dict[str, discord.Role]:
    """Crée les rôles de couleur qui manquent ; s'il en a créé, range toutes les couleurs sous le rôle du bot."""
    have = {r.name: r for r in guild.roles}
    created = 0
    for _, _, shades in colors.COLORS:
        for _, name, color in shades:
            if name not in have:
                have[name] = await guild.create_role(name=name, colour=discord.Colour(color), reason="Rôles de couleur (Amano)")
                created += 1
    if not created:                            # rangement seulement à la création : on respecte l'ordre choisi par le serveur
        return {n: have[n] for n in colors.COLOR_NAMES}
    roles = [{"id": str(r.id), "position": r.position} for r in guild.roles]
    me = guild.me
    moves = colors.ordered_positions(roles, str(guild.id), {str(r.id) for r in me.roles}, [str(have[n].id) for n in colors.COLOR_NAMES])
    if moves:
        await guild.edit_role_positions({guild.get_role(int(m["id"])): m["position"] for m in moves if guild.get_role(int(m["id"]))})
    return {n: have[n] for n in colors.COLOR_NAMES}


async def set_color(member: discord.Member, f: int | None, s: int | None) -> str:
    try:
        roles = await ensure_color_roles(member.guild)
        target = roles[colors.COLORS[f][2][s][1]] if f is not None and s is not None else None
        old = [r for r in member.roles if r.name in roles and r != target]
        if old:
            await member.remove_roles(*old, reason="Couleur du pseudo")
        if not target:
            return "C'est fait, t'as plus de couleur."
        await member.add_roles(target, reason="Couleur du pseudo")
    except discord.Forbidden:
        return "Je peux pas toucher aux rôles : il me faut « Gérer les rôles » et mon rôle au-dessus des couleurs (Paramètres du serveur → Rôles)."
    return random.choice([f"C'est fait, t'es en **{target.name}** maintenant.", f"Hop, **{target.name}**. Ça te va bien.", f"**{target.name}**, validé."])


async def color_text(member: discord.Member, req) -> str:
    if req == "off":
        return await set_color(member, None, None)
    if req == "menu":
        return "Tape /couleur pour choisir : 8 couleurs, 4 nuances chacune."
    f, s = req
    if s is None:
        return f"Quelle nuance de {colors.COLORS[f][0].lower()} ? " + ", ".join(x[0].lower() for x in colors.COLORS[f][2]) + ". Redis-moi, ou tape /couleur."
    return await set_color(member, f, s)


class ColorView(ui.View):
    """Menu privé de /couleur : une couleur, puis l'une de ses 4 nuances."""

    def __init__(self, family: int | None = None):
        super().__init__(timeout=MENU_TIMEOUT)
        if family is None:
            sel = ui.Select(placeholder="Choisis une couleur", options=[
                discord.SelectOption(label=fam, value=str(i), emoji=emoji, description=", ".join(x[0] for x in sh)) for i, (fam, emoji, sh) in enumerate(colors.COLORS)])
            sel.callback = lambda it: self.pick_family(it, int(sel.values[0]))
            self.add_item(sel)
        else:
            for s, (label, _, _) in enumerate(colors.COLORS[family][2]):
                b = ui.Button(style=discord.ButtonStyle.secondary, label=label, row=0)
                b.callback = (lambda s_: lambda it: self.pick_shade(it, family, s_))(s)
                self.add_item(b)
            back = ui.Button(style=discord.ButtonStyle.secondary, label="← Autres couleurs", row=1)
            back.callback = lambda it: it.response.edit_message(content="Choisis une couleur, puis sa nuance :", view=ColorView())
            self.add_item(back)
        off = ui.Button(style=discord.ButtonStyle.danger, label="Retirer ma couleur", row=1)
        off.callback = lambda it: self.pick_shade(it, None, None)
        self.add_item(off)

    async def pick_family(self, it: discord.Interaction, f: int):
        fam, emoji, _ = colors.COLORS[f]
        await it.response.edit_message(content=f"{emoji} **{fam}** : choisis ta nuance.", view=ColorView(f))

    async def pick_shade(self, it: discord.Interaction, f, s):
        await it.response.defer()
        await it.edit_original_response(content=await set_color(it.user, f, s), view=None)


@tree.command(name="couleur", description="Choisis la couleur de ton pseudo (8 couleurs, 4 nuances chacune)")
@app_commands.guild_only()
async def couleur(interaction: discord.Interaction):
    await interaction.response.send_message("Choisis une couleur, puis sa nuance :", view=ColorView(), ephemeral=True)


@bot.event
async def on_ready():
    for g in bot.guilds:                       # commande par serveur : visible tout de suite
        tree.copy_global_to(guild=g)
        try:
            await tree.sync(guild=g)
        except discord.HTTPException as e:
            log.warning("/couleur non installée sur %s : %s", g.name, e)
    log.info("Connecté en tant que %s sur %d serveur(s). Site : %s", bot.user, len(bot.guilds), SITE_URL)


@bot.event
async def on_message(message: discord.Message):
    if message.author.bot:
        return
    mentioned = bot.user is not None and bot.user in message.mentions
    if not (TRIGGER.search(message.content) or mentioned):
        return
    now = time.monotonic()
    if now - _last.get(message.author.id, 0) < COOLDOWN:
        return
    _last[message.author.id] = now

    question = TRIGGER.sub(" ", message.content)
    if bot.user:
        question = question.replace(f"<@{bot.user.id}>", " ").replace(f"<@!{bot.user.id}>", " ")
    question = question.strip(" ,:;!?.-\n")
    req = colors.color_request(question) if isinstance(message.author, discord.Member) else None
    if req:
        await message.reply(await color_text(message.author, req), mention_author=False)
        return
    async with message.channel.typing():
        r = respond(question, (message.channel.id, message.author.id)) if question else help_reply()
    view = Menu(r, message.author.id)
    sent = await message.reply(embed=build_embed(r, message.author), view=view, mention_author=False)
    view.message = sent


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
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    token = os.environ.get("DISCORD_TOKEN")
    if not token:
        raise SystemExit("Il manque DISCORD_TOKEN (le jeton du bot, dans le portail développeur Discord → Bot → Reset Token).")
    bot.run(token, log_handler=None)


if __name__ == "__main__":
    main()
