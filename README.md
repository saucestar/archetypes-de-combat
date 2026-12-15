# Archétypes de Combat

Site de fan (en français) sur les archétypes des jeux de combat. Il couvre 224 personnages de Smash Melee, Smash Ultimate, Street Fighter 6, Guilty Gear Strive et Tekken 8 :

- frame data, guides, combos, vidéos, joueurs ;
- lexique de la FGC ;
- mini-jeux : Iron Man Randomizer (une roulette tire vos persos pour un set) ;
- bot Discord « Amano » : version Cloudflare Workers gratuite et sans serveur, avec la commande `/amano` (dossier `worker/`), ou version serveur, qui réagit au mot « Amano » (dossier `bot/`).

C'est un site statique : `index.html` et les dossiers `assets/` et `data/`. Il n'y a ni build ni dépendance à installer.

## App iPhone (web app)

Le site est une **web app installable** : manifeste, icônes, service worker et mode hors ligne.

**Installer sur iPhone :**

1. Mets le site en ligne (voir « Mise en ligne » plus bas). Il doit être servi en HTTPS : GitHub Pages le fait.
2. Ouvre l'adresse dans **Safari**, touche **Partager** puis **Sur l'écran d'accueil**. Une bulle l'explique aussi aux visiteurs sur iPhone.
3. L'app s'ouvre en plein écran avec son icône, sans barre Safari.

**Hors ligne :**

- Ce qui a déjà été consulté reste disponible sans connexion.
- Sur l'accueil, le bouton « Rendre l'app disponible hors ligne » télécharge en une fois environ 58 Mo : portraits, frame data, guides, miniatures et joueurs.
- Ne marchent pas sans connexion : les vidéos YouTube, les animations de hitbox (environ 100 Mo, non préchargées).

**Mettre à jour l'app :** change `VERSION` dans `sw.js` (par exemple `ac-v2`) à chaque mise en ligne d'une nouvelle version. Les téléphones récupèrent alors les nouveaux fichiers.

## Mise en ligne

Le site est servi par **GitHub Pages** depuis la branche `main` (Settings → Pages → *Deploy from a branch*, `main`, `/ (root)`), à l'adresse https://saucestar.github.io/archetypes-de-combat/. Chaque `git push` sur `main` le met à jour en une ou deux minutes.

## Tester en local

```bash
python3 -m http.server 8000
```

Ouvre ensuite http://localhost:8000/.

## Limites à connaître

- Le site utilise des portraits, des illustrations et des miniatures de jeux appartenant à leurs éditeurs (Nintendo, Capcom, Arc System Works, Bandai Namco). Il s'agit d'un projet de fan, non commercial.

## Organisation des fichiers

| Chemin | Contenu |
|---|---|
| `index.html` | toute l'application (HTML, CSS, JS) |
| `manifest.webmanifest`, `sw.js`, `assets/icons/` | web app iPhone : manifeste, service worker (hors ligne), icônes |
| `assets/` | portraits, illustrations de coups, miniatures, animations, polices, `three.min.js` |
| `data/` | roster, frame data (`fd-*.json`), guides (`guide-*.json`) |
