"""Amano : le bot Discord d'Archétypes de Combat.

Il répond quand un message contient « Amano » (ou le mentionne) :
  « Amano, frame data du 5MP de Ryu sur SF6 », « Amano, c'est quoi un frame trap ? »…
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
from discord import ui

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
    e.set_footer(text=persona.FOOTER.format(who=author.display_name)[:200])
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


def help_reply() -> Reply:
    r = knowledge.help_reply()
    r.text = persona.help_text(r.text.split("Exemples :\n", 1)[-1])
    r.color = 0xFF6FCF
    return r


def respond(question: str, key: tuple[int, int] | None = None) -> Reply:
    """Répond avec la voix d'Amano : petite conversation, sinon recherche dans les données du site."""
    talk = persona.smalltalk(question)
    if talk:
        return talk
    now = time.monotonic()
    ctx = _ctx.get(key) if key else None
    r = knowledge.answer(question, ctx, now)
    if key and r.char:
        _ctx[key] = knowledge.Ctx(r.char, now)
    if r.title == "Amano · aide":
        return help_reply()
    return persona.decorate(r)


@bot.event
async def on_ready():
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
