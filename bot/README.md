# Amano, le bot Discord

Amano répond dès qu'un message contient « Amano », ou quand on le mentionne.

## Ce qu'il sait faire

| Question | Réponse |
|---|---|
| « Amano, frame data du 5MP de Ryu sur SF6 » | les chiffres du coup, avec un lien vers la fiche |
| « Amano, nair de Fox sur Melee » | idem, avec la notation Smash (nair, fsmash, up b…) |
| « Amano, Ryu » | Ryu existe dans deux jeux : il demande lequel avec un menu |
| « Amano, c'est quoi l'okizeme ? » | la définition du lexique |
| « Amano, persos rushdown sur Tekken » | l'archétype et la liste des persos |
| « Amano, tier list SF6 », « Amano, Steve dans la tier list » | le classement et sa source |
| « Amano, meilleurs joueurs de Puff sur Melee » | les top players du perso |
| « Amano, un perso au hasard sur Strive » | un tirage au sort |
| Question floue | Claude répond à partir des données du site, sinon Amano propose un menu de choix |

**Menus de choix** : seul l'auteur de la question peut s'en servir. Les autres reçoivent un message visible d'eux seuls. Les menus expirent au bout de 5 minutes.

**Liens** : chaque réponse renvoie vers la page du site concernée (`SITE_URL`).

## Installation

1. **Créer le bot** : https://discord.com/developers/applications → New Application « Amano ».
   - Dans **Bot**, mets sa photo de profil et active **Message Content Intent**. Sans cet intent, il ne lit pas les messages.
   - Toujours dans **Bot**, clique **Reset Token** et garde le jeton secret.
2. **L'inviter** : dans OAuth2 → URL Generator, coche `bot` et la permission `Administrator`, puis ouvre l'URL générée.
3. **Installer et lancer** (Python 3.10 ou plus) :

   ```bash
   cd bot
   python3 -m venv .venv && . .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env        # remplis DISCORD_TOKEN
   set -a; . ./.env; set +a
   python3 setup_server.py     # une seule fois : rôles, catégories, salons, menus de rôles
   python3 bot.py              # le bot répond tant que cette commande tourne
   ```

4. **Questions vagues avec Claude** (facultatif) :
   - crée une clé sur https://platform.claude.com et mets-la dans `ANTHROPIC_API_KEY` ;
   - chaque question floue coûte un appel à l'API (modèle Claude Opus 5.5, effort bas) ;
   - sans clé, le bot marche quand même et propose directement un menu de choix ;
   - `AMANO_LLM=0` coupe Claude même si une clé est présente.

## Le faire tourner en continu

Le bot ne répond que tant que `python3 bot.py` tourne. Pour qu'il soit en ligne 24 h/24, il faut une machine allumée en permanence :

- un PC ou un Raspberry Pi chez toi ;
- un petit serveur gratuit ou à quelques euros par mois (Oracle Cloud Free Tier, un VPS…).

Il suffit d'y copier le dépôt et de lancer les mêmes commandes.

## Mettre à jour les données

Après une modification du site, relance `node bot/export_data.js` pour que le bot ait le même lexique, les mêmes archétypes et les mêmes tier lists que le site. Les frame data et les guides sont lus directement dans `data/`.
