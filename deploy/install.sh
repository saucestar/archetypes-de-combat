#!/usr/bin/env bash
# Installe Amano sur un serveur Linux (Oracle Cloud, Ubuntu ou Oracle Linux) et le lance en service :
# démarrage automatique au boot, redémarrage s'il plante.
#   bash <(curl -fsSL https://raw.githubusercontent.com/saucestar/archetypes-de-combat/main/deploy/install.sh)
set -euo pipefail

REPO="https://github.com/saucestar/archetypes-de-combat.git"
DIR="$HOME/archetypes-de-combat"
SERVICE=amano
RUN_AS="${USER:-$(id -un)}"

echo "==> Installation des paquets (git, Python)…"
if command -v apt-get >/dev/null; then
  sudo apt-get update -y -qq
  sudo apt-get install -y -qq git python3 python3-venv python3-pip >/dev/null
elif command -v dnf >/dev/null; then
  sudo dnf install -y -q git python3 python3-pip >/dev/null
else
  echo "Système non reconnu : installe git et python3 (3.10 ou plus) à la main, puis relance." >&2; exit 1
fi
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' || {
  echo "Python 3.10 ou plus est nécessaire (version actuelle : $(python3 --version)). Choisis une image Ubuntu 22.04 ou plus récente." >&2; exit 1; }

echo "==> Récupération du code…"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only -q
else
  git clone --depth 1 -q "$REPO" "$DIR"
fi

echo "==> Environnement Python…"
python3 -m venv "$DIR/bot/.venv"
"$DIR/bot/.venv/bin/pip" install -q --upgrade pip
"$DIR/bot/.venv/bin/pip" install -q -r "$DIR/bot/requirements.txt"

ENV="$DIR/bot/.env"
if ! grep -qs '^DISCORD_TOKEN=.\+' "$ENV"; then
  echo
  echo "Colle le jeton du bot (portail développeur Discord → Bot → Reset Token)."
  echo "Il ne s'affiche pas pendant la saisie, c'est normal. Puis appuie sur Entrée."
  read -rs -p "Jeton : " TOKEN < /dev/tty; echo
  [ -n "$TOKEN" ] || { echo "Aucun jeton saisi, arrêt." >&2; exit 1; }
  umask 077
  printf 'DISCORD_TOKEN=%s\nSITE_URL=https://saucestar.github.io/archetypes-de-combat/\n' "$TOKEN" > "$ENV"
  chmod 600 "$ENV"
fi

echo "==> Service système (démarrage automatique)…"
sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<UNIT
[Unit]
Description=Amano, bot Discord d'Archetypes de Combat
After=network-online.target
Wants=network-online.target

[Service]
User=$RUN_AS
WorkingDirectory=$DIR/bot
ExecStart=$DIR/bot/.venv/bin/python bot.py
Restart=always
RestartSec=10
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable -q $SERVICE

echo
read -r -p "Construire le serveur Discord maintenant (rôles, catégories, salons) ? À faire une seule fois. [o/N] " SETUP < /dev/tty
if [[ "$SETUP" =~ ^[oOyY] ]]; then
  (cd "$DIR/bot" && .venv/bin/python setup_server.py)
fi

sudo systemctl restart $SERVICE
sleep 5
if systemctl is-active -q $SERVICE; then
  echo
  echo "✅ Amano tourne ! Écris « Amano, salut » sur ton serveur Discord."
  echo "   Journal en direct : sudo journalctl -u $SERVICE -f"
  echo "   Mettre à jour     : bash $DIR/deploy/update.sh"
else
  echo "❌ Le bot ne démarre pas. Dernières lignes du journal :"
  sudo journalctl -u $SERVICE -n 20 --no-pager
  exit 1
fi
