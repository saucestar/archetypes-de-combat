# Amano sur Cloudflare Workers (gratuit, 24 h/24, sans serveur)

Dans cette version, Amano répond à la commande **`/amano`**, par exemple `/amano question: frame data du 5MP de Ryu sur SF6`. Il garde tout le reste :

- ses réponses (en anglais si on lui écrit en anglais, sinon en français) et sa personnalité (19 ans, française, un peu d'humour) ;
- la commande **`/couleur`** pour la couleur du pseudo : 8 couleurs × 4 nuances, rôles créés à l'ouverture de `/setup` (permission « Gérer les rôles » nécessaire) ;
- les menus réservés à l'auteur de la question ;
- les liens vers le site.

Pas besoin de PC allumé : Cloudflare exécute le bot seulement quand quelqu'un l'appelle, gratuitement (jusqu'à 100 000 requêtes par jour).

Il ne repère plus le mot « Amano » dans les messages : pour ça, il faudrait une connexion permanente, donc un serveur. C'est la version `bot/`.

Tout se fait **dans un navigateur, même sur téléphone**. Compte environ 20 minutes.

---

## 1. Préparer l'application Discord

Sur https://discord.com/developers/applications :

1. **New Application** → nomme-la **Amano**. Si tu l'as déjà créée, ouvre-la.
2. Dans **General Information**, note l'**Application ID** et la **Public Key**. Elles ne sont pas secrètes.
3. Dans **Bot**, mets la photo de profil de ton choix, puis clique **Reset Token** et garde le jeton. **Il est secret.**
4. Dans **OAuth2 → URL Generator**, coche `bot` et `applications.commands`. Côté permissions, coche « Send Messages » et « Embed Links ». Ouvre l'URL générée et invite Amano sur ton serveur.

## 2. Créer le Worker sur Cloudflare

1. Crée un compte gratuit sur https://dash.cloudflare.com/sign-up. Pas besoin de carte bancaire.
2. Menu **Compute (Workers)** → **Workers & Pages** → **Create** → **Create Worker** (modèle « Hello World »). Nomme-le **amano** et clique **Deploy**.
3. Clique **Edit code**. Efface tout le contenu, puis colle celui de [`amano-worker.js`](https://raw.githubusercontent.com/saucestar/archetypes-de-combat/main/worker/amano-worker.js) : ouvre le lien, sélectionne tout et copie. Clique **Deploy**.
4. Retourne sur la page du Worker → **Settings → Variables and Secrets** → **Add** :

   | Type | Nom | Valeur |
   |---|---|---|
   | Text | `DISCORD_APP_ID` | l'Application ID |
   | Text | `DISCORD_PUBLIC_KEY` | la Public Key |
   | Secret | `DISCORD_TOKEN` | le jeton du bot |

   Puis **Deploy**.
5. Note l'adresse du Worker, du type `https://amano.<ton-nom>.workers.dev`.

## 3. Brancher Discord sur le Worker

1. Ouvre `https://amano.<ton-nom>.workers.dev/setup` dans le navigateur. « ✅ Commande /amano enregistrée ! » doit s'afficher.
2. Sur le portail Discord, dans **General Information** → **Interactions Endpoint URL**, colle `https://amano.<ton-nom>.workers.dev` et clique **Save Changes**. Discord teste l'adresse : si c'est accepté, tout est branché.
3. Sur ton serveur, tape **`/amano`** et choisis la commande. Remplis `question`, par exemple « salut ».

La commande peut mettre quelques minutes à apparaître la première fois. Si elle n'apparaît pas, quitte et rouvre Discord.

## Facultatif : la mémoire de conversation

Elle permet de demander « et son 2MK ? » juste après une question sur Ryu.

1. Sur Cloudflare : **Storage & Databases → KV** → **Create** → nom `amano-memoire`.
2. Sur le Worker : **Settings → Bindings → Add → KV namespace**. Variable : `AMANO_CTX`, espace : `amano-memoire`. Puis **Deploy**.

## Mettre à jour

Quand le dépôt change, recopie `amano-worker.js` dans l'éditeur du Worker et clique **Deploy**. Les données (frame data, guides, lexique, tier lists) n'ont pas besoin d'être recopiées : le Worker les lit directement sur le site, dans le dossier `worker/data/`. Après une modification du site, régénère-les avec `node bot/export_data.js && node worker/build_data.js`.

## Tests (sur un ordinateur)

```bash
node worker/test.mjs        # moteur : les mêmes questions que la version Python
node worker/test_http.mjs   # bout en bout : requêtes signées comme Discord
```

## Construire le serveur Discord (rôles, catégories, salons)

Le script `bot/setup_server.py` crée les rôles (jeux, pronoms, âge), les catégories par jeu et les menus de rôles. Il se lance une seule fois, avec Python et le jeton du bot.

## Modération (réservée au propriétaire)

`/ban`, `/expulser`, `/timeout` (durée : « 10 min », « 2 h », « 3 j », max 28 j ; « 0 » retire le timeout) et `/deban` (par ID).
On peut aussi l'écrire : « Amano, ban @pseudo pour spam », « Amano, timeout @pseudo 1h », « Amano, enlève le timeout de @pseudo ».
Ban et expulsion écrits en toutes lettres demandent une confirmation par bouton. Seuls les ID Discord listés dans la variable
`AMANO_OWNER` (posée au déploiement : `AMANO_OWNER=<ID> CF_API_TOKEN=... python3 worker/deploy_api.py`) peuvent s'en servir ;
les autres reçoivent un refus. La raison est inscrite dans le journal d'audit du serveur.

## Avis fun / roast

« Amano, tu penses quoi de @pseudo ? », « Amano, roast @pseudo », « Amano, complimente @pseudo », « what do you think of @user » :
elle répond une phrase fun ou un roast gentil (jeu de combat, jamais le physique). « roast moi » vise la personne qui demande.
Elle ne roaste ni le propriétaire (`AMANO_OWNER`) ni elle-même. Les phrases sont dans le bloc `TALK` (clé `opinion`) et `LANG_EN`.
