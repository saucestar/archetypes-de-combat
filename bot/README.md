# Amano, le bot Discord

Amano répond dès qu'un message contient « Amano », ou quand on le mentionne.

Il tourne entièrement en local, sans IA externe ni clé d'API. Ses réponses viennent des données du site, et il comprend les questions grâce à :

- la reconnaissance des noms de persos, des surnoms et des notations de coups ;
- la détection de l'intention de la question ;
- une mémoire de conversation ;
- une recherche par pertinence (BM25) pour les questions floues.

> **Pas de machine allumée en permanence ?** La version [`worker/`](../worker/README.md) tourne gratuitement sur Cloudflare, sans serveur, avec la commande `/amano`.

## Ce qu'il sait faire

| Question | Réponse |
|---|---|
| « Amano, frame data du 5MP de Ryu sur SF6 » | les chiffres du coup, s'il est safe ou punissable, et le lien vers la fiche |
| … puis « et son 2MK ? », « et ses combos ? », « et sur Ultimate ? » | il se souvient du perso, pendant 10 minutes, pour chaque membre et chaque salon |
| « Amano, le f-smash de Mario sur Ultimate est safe ? » | le verdict, d'après l'avantage au bouclier ou en garde |
| « Amano, coups punissables de Ken » | ses coups les plus risqués en garde |
| « Amano, combos de Sol sur Strive » / « tutos de Jin » | les combos du plus simple au plus dur, et les vidéos YouTube de la fiche |
| « Amano, comment jouer Giovanna » | son style, ses points forts et faibles, ses coups rapides, le guide du wiki |
| « Amano, Fox ou Falco sur Melee ? » | une comparaison (tier, vitesse, style) et comment jouer contre chacun |
| « Amano, comment jouer contre un zoner ? » | les conseils contre cet archétype, et ses persos |
| « Amano, par quel perso commencer sur SF6 ? » | des persos simples pour apprendre, triés par tier list |
| « Amano, persos comme Ryu » | les persos du même archétype, dans chaque jeu |
| « Amano, poids de Bowser sur Ultimate » | les stats du perso |
| « Amano, c'est quoi l'okizeme ? » / « différence entre safe jump et meaty » | les définitions du lexique, fautes de frappe comprises |
| « Amano, tier list SF6 » / « meilleurs grapplers sur SF6 » | le classement, filtrable par archétype |
| « Amano, Ryu » | Ryu existe dans deux jeux : il demande lequel avec un menu |
| Question floue | un menu des sujets les plus proches |

**Personnalité** (`persona.py`) : Amano a 19 ans, elle est française et parle normalement : elle tutoie, va droit au but et a un peu d'humour. Les références TikTok (« skill issue », « +1000 aura », « quoicoubeh »…) ne sortent que de temps en temps, quand ça tombe bien : une réponse sur trois environ a une petite phrase de fin. Elle répond aussi aux bonjours, aux mercis, aux compliments et à « t'es qui ? ». Seul le ton change : les chiffres, les tableaux et les liens restent exacts. Pour ajuster sa façon de parler, modifie les listes de phrases au début de `persona.py`.

**Conversation** : en dehors des jeux de combat, elle répond aussi aux phrases de tous les jours : « ça va ? », « tu fais quoi ? », « raconte une blague », « j'ai faim », « bonne nuit », l'heure et la date, pile ou face, un dé, « choisis entre pizza et sushi », les coups de blues (avec le 3114 si quelqu'un parle de suicide)… Pour une phrase qu'elle ne connaît pas et qui n'a rien à voir avec le jeu, elle répond naturellement au lieu d'afficher un menu. Dès qu'un perso, un jeu ou du vocabulaire de jeu apparaît, c'est la réponse de jeu qui passe en premier. Les phrases sont dans la liste `TALK` de `worker/amano-worker.js`, utilisée par les deux versions.

**Langues** : elle comprend les questions en anglais (« what is a frame trap », « ryu's cr.mk », « who should I play in Strive ») et le français écrit vite (« c koi », « jsp qui jouer »), les boutons dits en toutes lettres (« poing moyen accroupi » = 2MP) et les noms français des persos (Rondoudou, Dracaufeu, Villageois…). Si la question est en anglais, elle répond en anglais : ses phrases et les libellés (frame data, conseils, tier lists, menus) sont traduits. Les contenus du site (définitions du lexique, descriptions des persos et des archétypes) n'existent qu'en français, et une petite note le signale. Les traductions sont dans le bloc `LANG_EN` de `worker/amano-worker.js`, utilisé par les deux versions.

**Couleur du pseudo** (`colors.py`) : 8 couleurs (rouge, orange, jaune, vert, bleu, violet, rose, noir et blanc), chacune en 4 nuances (la plus profonde, foncé, clair, pastel ; par exemple rouge bordeaux, rouge foncé, rouge clair, rouge pastel). La commande `/couleur` ouvre un menu visible de toi seul : tu choisis la couleur, puis la nuance. Tu peux aussi écrire « Amano, mets-moi en bleu marine » ou « Amano, enlève ma couleur ». Les 32 rôles sont créés au besoin et rangés par couleur juste sous le rôle d'Amano. Il faut donner à Amano la permission « Gérer les rôles ».

**Menus de choix** : seul l'auteur de la question peut s'en servir. Les autres reçoivent un message visible d'eux seuls. Les menus expirent au bout de 5 minutes.

**Liens** : chaque réponse renvoie vers la page du site concernée (`SITE_URL`).

## Installation

1. **Créer le bot** : https://discord.com/developers/applications → New Application « Amano ».
   - Dans **Bot**, mets sa photo de profil et active **Message Content Intent**. Sans cet intent, il ne lit pas les messages.
   - Toujours dans **Bot**, clique **Reset Token** et garde le jeton secret.
2. **L'inviter** : dans OAuth2 → URL Generator, coche `bot` et la permission `Administrator`, puis ouvre l'URL générée.
3. **Installer et lancer** : voir les instructions pas à pas plus bas, ou en résumé (Python 3.10 ou plus) :

   ```bash
   cd bot
   python -m venv .venv
   # Windows : .venv\Scripts\activate     Mac / Linux : source .venv/bin/activate
   pip install -r requirements.txt
   # copie .env.example en .env et colle le jeton après DISCORD_TOKEN=
   python setup_server.py     # une seule fois : rôles, catégories, salons, menus de rôles
   python bot.py              # le bot répond tant que cette commande tourne
   ```

**Tests** : `python3 test_amano.py` vérifie une quarantaine de questions types, sans Discord.

## Le faire tourner en continu

Le bot ne répond que tant que `python3 bot.py` tourne. Pour qu'il soit en ligne 24 h/24, il faut une machine allumée en permanence :

- un PC ou un Raspberry Pi chez toi ;
- un petit serveur gratuit ou à quelques euros par mois (Oracle Cloud Free Tier, un VPS…).

**Guide pas à pas pour Oracle Cloud (gratuit)** : [`deploy/ORACLE-CLOUD.md`](../deploy/ORACLE-CLOUD.md). Une seule commande installe le bot et le lance en service, avec démarrage automatique et relance en cas de plantage. Sur un autre serveur Linux, la même commande marche.

## Mettre à jour les données

Après une modification du site, relance `node bot/export_data.js` pour que le bot ait le même lexique, les mêmes archétypes et les mêmes tier lists que le site. Les frame data et les guides sont lus directement dans `data/`.
