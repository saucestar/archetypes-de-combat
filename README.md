# Archétypes de Combat

Site de fan (en français) sur les archétypes des jeux de combat. Il couvre 224 personnages de Smash Melee, Smash Ultimate, Street Fighter 6, Guilty Gear Strive et Tekken 8 :

- frame data, guides, combos, vidéos, joueurs ;
- lexique de la FGC ;
- jeu de cartes à collectionner.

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
- Ne marchent pas sans connexion : les vidéos YouTube, les animations de hitbox (environ 100 Mo, non préchargées) et la sauvegarde des cartes.

**Mettre à jour l'app :** change `VERSION` dans `sw.js` (par exemple `ac-v2`) à chaque mise en ligne d'une nouvelle version. Les téléphones récupèrent alors les nouveaux fichiers.

**Limite connue :** sur iPhone, la connexion Discord ouvre une fenêtre Safari. Si la session ne revient pas dans l'app après connexion, connecte-toi depuis Safari ; la collection est la même puisqu'elle est stockée sur ton compte. À vérifier sur un vrai iPhone une fois le site en ligne.

## Le jeu de cartes et la connexion Discord

L'onglet **Cartes** est un jeu de collection : boosters, 6 raretés, album et revente des doublons.

- **Sans connexion**, on joue en *mode invité*, mais la progression est perdue en quittant la page.
- **Avec « Se connecter avec Discord »**, la collection est sauvegardée sur le compte et se retrouve sur tous les appareils.

La connexion et la sauvegarde passent par **[Supabase](https://supabase.com)**, gratuit pour un projet de cette taille. Supabase gère la connexion Discord et stocke la progression : il n'y a aucun serveur à écrire ni à héberger.

Si la première connexion a lieu après une partie en mode invité, la collection de cette partie est gardée. Si le compte avait déjà une collection, c'est celle du compte qui est gardée.

## Mise en ligne, étape par étape

### 1. Héberger le site avec GitHub Pages

1. Dépôt GitHub → **Settings → Pages**.
2. *Source* : **Deploy from a branch**, branche `main`, dossier `/ (root)` → **Save**.
3. Au bout d'une minute, le site est en ligne sur `https://<ton-pseudo>.github.io/<nom-du-dépôt>/`. Note cette adresse.

### 2. Créer le projet Supabase

1. Crée un compte sur https://supabase.com, puis **New project** (la région Europe convient très bien).
2. Dans **SQL Editor → New query**, colle le contenu de [`supabase/schema.sql`](supabase/schema.sql) puis clique **Run**. Ça crée la table `card_progress` ; chaque joueur ne peut lire et modifier que sa propre ligne.
3. Dans **Authentication → Sign In / Providers** (section *Configuration*), ouvre **Discord** et active « Enable Sign in with Discord ». Copie l'adresse **Callback URL** affichée (`https://xxxx.supabase.co/auth/v1/callback`).

### 3. Créer l'application Discord

1. Va sur https://discord.com/developers/applications → **New Application**, et donne-lui le nom du site.
2. Menu **OAuth2** :
   - copie le **Client ID** ;
   - clique **Reset Secret** et copie le **Client Secret** ;
   - dans **Redirects**, ajoute la *Callback URL* de Supabase (étape 2.3) et enregistre.
3. Retourne dans Supabase → **Authentication → Sign In / Providers → Discord** : colle le Client ID et le Client Secret, puis **Save**.

### 4. Autoriser l'adresse du site dans Supabase

Dans **Authentication → URL Configuration** :

- **Site URL** : l'adresse GitHub Pages de l'étape 1, par exemple `https://ton-pseudo.github.io/archetypes-de-combat/`.
- **Redirect URLs** : ajoute cette même adresse. Pour tester en local, ajoute aussi `http://localhost:8000/`.

### 5. Brancher le site sur Supabase

Dans Supabase → **Project Settings → API**, copie la **Project URL** et la clé **anon public**. Colle-les dans [`config.js`](config.js) :

```js
window.AC_CONFIG = {
  supabaseUrl: "https://abcdefghijkl.supabase.co",
  supabaseAnonKey: "eyJhbGciOi..."
};
```

Commit, push, et c'est en ligne.

> La clé **anon** est faite pour être publique : ce sont les règles de sécurité de la table qui protègent les données. Ne mets **jamais** dans le dépôt la clé `service_role` de Supabase ni le *Client Secret* Discord. Le secret Discord ne va que dans le tableau de bord Supabase.

## Tester en local

```bash
python3 -m http.server 8000
```

Ouvre ensuite http://localhost:8000/. La connexion Discord ne fonctionne en local que si `http://localhost:8000/` est dans les *Redirect URLs* de Supabase (étape 4).

## Limites à connaître

- **La progression est calculée dans le navigateur**, qui l'envoie ensuite à Supabase. Un joueur qui bidouille la console peut donc tricher sur *sa propre* collection, sans pouvoir toucher à celle des autres. C'est sans conséquence pour un jeu de collection sans classement ni échanges. S'il y a un jour des échanges ou un classement, il faudra déplacer la logique des boosters côté serveur, par exemple avec une Edge Function Supabase.
- Le site utilise des portraits, des illustrations et des miniatures de jeux appartenant à leurs éditeurs (Nintendo, Capcom, Arc System Works, Bandai Namco). Il s'agit d'un projet de fan, non commercial.

## Organisation des fichiers

| Chemin | Contenu |
|---|---|
| `index.html` | toute l'application (HTML, CSS, JS) |
| `config.js` | configuration Supabase (à remplir) |
| `manifest.webmanifest`, `sw.js`, `assets/icons/` | web app iPhone : manifeste, service worker (hors ligne), icônes |
| `assets/` | portraits, illustrations de coups, miniatures, animations, polices, `three.min.js`, `supabase.min.js` |
| `data/` | roster, frame data (`fd-*.json`), guides (`guide-*.json`) |
| `supabase/schema.sql` | table et règles de sécurité pour la sauvegarde |
