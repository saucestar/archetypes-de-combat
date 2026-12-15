#!/usr/bin/env bash
# Met Amano à jour avec la dernière version du dépôt GitHub, puis le redémarre.
set -euo pipefail
DIR="$HOME/archetypes-de-combat"
git -C "$DIR" pull --ff-only
"$DIR/bot/.venv/bin/pip" install -q -r "$DIR/bot/requirements.txt"
sudo systemctl restart amano
sleep 3
systemctl is-active -q amano && echo "✅ Amano est à jour et tourne." || sudo journalctl -u amano -n 20 --no-pager
