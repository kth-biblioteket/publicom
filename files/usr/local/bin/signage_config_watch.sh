#!/bin/bash
################################################
####                                        ####
####    Skylt: ändrade inställningar         ####
####    slår igenom inom en minut            ####
####                                        ####
################################################
# Körs av signage-config-watch.timer (aktiveras av deploy.sh bara på skyltar). Frågar publicomtools
# vilken version av inställningarna skylten ska ha (samma anrop som init.sh, med ?format=json) och startar
# publicom-reload.service om den skiljer sig från den skylten kör (/var/lib/publicom/config-version, skriven av init.sh).
# Ingen sitter vid en skylt, så reload_config.sh väntar inte på att den ska bli ledig.
# Ändras ingenting, eller går det inte att nå publicomtools, händer ingenting.

ENV_FILE="/usr/local/bin/config/.config"
SECRET_FILE="/usr/local/bin/secrets/.secrets"
VERSION_FILE="/var/lib/publicom/config-version"
TRIED_FILE="/run/publicom/signage-watch-tried"
RETRY_AFTER=600     # samma version försöks hämtas om högst så här ofta (skyddar mot omstart varje minut om hämtningen inte lyckas)

source "$(dirname "$(readlink -f "$0")")/config_lib.sh"
load_config "$ENV_FILE"
load_config "$SECRET_FILE"

# Bara skyltar
[ "$COMPUTER_TYPE" == "signage" ] || exit 0

token="${PUBLICOM_DEVICE_TOKEN:-$HEARTBEAT_TOKEN}"
case "$REMOTE_CONFIG_URL" in
    https://*/api/device/config\?*) ;;   # bara publicomtools, inte GitHub-filer
    *) exit 0 ;;
esac
[ -n "$token" ] || exit 0

remote=$(curl -fsS --max-time 15 -H "Authorization: Bearer $token" -H "Accept: application/json" \
    "$REMOTE_CONFIG_URL&format=json&watch=1" 2>/dev/null | jq -r '.version // empty' 2>/dev/null | tr -dc 'a-zA-Z0-9')
[ -n "$remote" ] || exit 0

local_version=$(head -c 64 "$VERSION_FILE" 2>/dev/null | tr -dc 'a-zA-Z0-9')
[ "$remote" != "$local_version" ] || { rm -f "$TRIED_FILE"; exit 0; }

# Samma version har nyss försökts utan att det blev lokalt: vänta
if [ -f "$TRIED_FILE" ] && [ "$(cut -d' ' -f1 "$TRIED_FILE")" == "$remote" ] \
   && [ $(( $(date +%s) - $(cut -d' ' -f2 "$TRIED_FILE") )) -lt "$RETRY_AFTER" ]; then
    exit 0
fi

mkdir -p /run/publicom
echo "$remote $(date +%s)" > "$TRIED_FILE"
logger -t publicom-signage "Nya inställningar ($local_version -> $remote), hämtar"
systemctl start --no-block publicom-reload.service
