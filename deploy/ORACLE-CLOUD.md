# Faire tourner Amano 24 h/24 sur Oracle Cloud (gratuit)

Oracle Cloud prête gratuitement une petite machine Linux allumée en permanence : c'est l'offre « Always Free ». Amano y tourne en continu. Il redémarre tout seul si la machine redémarre, et il se relance s'il plante.

Tout se fait **dans un navigateur**, même sur téléphone, sans ton PC. Compte environ 30 minutes, dont une bonne partie pour l'inscription.

Avant de commencer, il te faut le bot créé sur Discord, invité sur ton serveur, avec **Message Content Intent** activé, et son **jeton** (voir `bot/README.md`, étape 1).

---

## 1. Créer le compte Oracle Cloud

1. Va sur https://www.oracle.com/cloud/free/ et clique **Start for free**.
2. Remplis le formulaire.
   - **Home region** : choisis une région proche, par exemple France (Paris ou Marseille) ou Allemagne (Frankfurt). **Elle ne pourra plus être changée.**
   - Une **carte bancaire** est demandée pour vérifier ton identité. L'offre Always Free ne débite rien.
3. Valide ton e-mail et attends que le compte soit actif. Ça prend de quelques minutes à quelques heures.

## 2. Préparer une clé de connexion dans Cloud Shell

Cloud Shell est un terminal intégré à la console Oracle, utilisable depuis le navigateur.

1. Connecte-toi à la console : https://cloud.oracle.com
2. En haut à droite, clique l'icône **Cloud Shell** (`>_`) et attends que le terminal s'ouvre en bas de page.
3. Colle cette commande, puis Entrée :

   ```bash
   ssh-keygen -t rsa -b 4096 -N "" -f ~/.ssh/id_rsa <<< y >/dev/null; cat ~/.ssh/id_rsa.pub
   ```

4. Une ligne commençant par `ssh-rsa` s'affiche. **Copie-la en entier.** C'est la clé publique, elle peut être partagée sans risque.

   Cloud Shell fonctionne en « mode FIPS », qui refuse les clés ED25519 : c'est pour ça qu'on crée une clé RSA.

## 3. Créer la machine

1. Menu ☰ → **Compute** → **Instances** → **Create instance**.
2. **Name** : `amano`.
3. **Image and shape** → **Edit**.
   - **Image** : *Canonical Ubuntu*, version **22.04** ou **24.04**.
   - **Shape** : prends une forme marquée **« Always Free-eligible »**, par exemple **VM.Standard.E2.1.Micro**. La forme **Ampere VM.Standard.A1.Flex** convient aussi (1 OCPU, 6 Go). Si Oracle répond « Out of capacity », reprends la E2.1.Micro.
4. **Add SSH keys** : coche **Paste public keys** et colle la ligne copiée à l'étape 2.
5. Laisse le reste par défaut et clique **Create**.
6. Attends que l'état passe à **Running**, puis note l'**adresse IP publique** (*Public IP address*).

Aucun port n'est à ouvrir : Amano ne fait que se connecter à Discord, rien n'entre sur la machine.

## 4. Installer Amano

1. Dans Cloud Shell, connecte-toi à la machine en remplaçant `IP` par l'adresse notée :

   ```bash
   ssh ubuntu@IP
   ```

   Réponds `yes` à la première question.
2. Lance l'installation :

   ```bash
   bash <(curl -fsSL https://raw.githubusercontent.com/saucestar/archetypes-de-combat/main/deploy/install.sh)
   ```

3. Le script installe Python, récupère le bot et te demande le **jeton**. Colle-le : il ne s'affiche pas, c'est normal. Appuie ensuite sur Entrée.
4. À la question « Construire le serveur Discord maintenant ? », réponds **o** la première fois. Le script crée les rôles, les catégories, les salons et les menus de rôles. Les fois suivantes, réponds **N**.
5. Quand « ✅ Amano tourne ! » s'affiche, écris **« Amano, salut »** sur ton serveur Discord.

Tu peux fermer le navigateur : Amano continue de tourner.

## Au quotidien

Pour ces commandes, connecte-toi d'abord à la machine : Cloud Shell, puis `ssh ubuntu@IP`.

| Pour… | Commande |
|---|---|
| voir ce que fait Amano en direct (Ctrl+C pour quitter) | `sudo journalctl -u amano -f` |
| installer la dernière version du dépôt GitHub | `bash ~/archetypes-de-combat/deploy/update.sh` |
| redémarrer Amano | `sudo systemctl restart amano` |
| arrêter Amano | `sudo systemctl stop amano` |
| changer le jeton | `nano ~/archetypes-de-combat/bot/.env`, puis redémarrer |

## À savoir

- **Machine inactive** : sur un compte resté gratuit, Oracle peut récupérer une machine Always Free qu'il juge inactive (processeur presque au repos pendant longtemps), et Amano consomme très peu. Pour l'éviter, passe le compte en **Pay As You Go** (Menu ☰ → Billing → Upgrade). Tant que tu restes dans les ressources Always Free, rien n'est facturé. Vérifie les conditions actuelles dans la documentation d'Oracle avant de le faire.
- **Le jeton** est stocké dans `~/archetypes-de-combat/bot/.env`, lisible seulement par ton utilisateur. S'il fuite, refais *Reset Token* sur Discord et mets le nouveau dans ce fichier.
- **Les mises à jour** : quand le dépôt GitHub change (nouvelles réponses d'Amano, nouvelles données du site), lance `update.sh`.
