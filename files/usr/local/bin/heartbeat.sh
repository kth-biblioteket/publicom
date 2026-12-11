#!/bin/bash
################################################
####                                        ####
####    Heartbeat till publicomtools        ####
####                                        ####
################################################
# Skickar datorns status till statussidan (publicomtools) var 5:e minut, eller med
# intervallet i HEARTBEAT_INTERVAL (heartbeat.timer, satt av init.sh).
# Körs av heartbeat.timer. Gör ingenting om HEARTBEAT_URL (config) eller
# PUBLICOM_DEVICE_TOKEN (.secrets) saknas.
#   heartbeat.sh final shutdown|reboot   sista rapporten precis före avstängning/omstart (reload_config.sh):
#       samma rapport med stopping satt, kort timeout, och ingen åtgärd ur svaret.

ENV_FILE="/usr/local/bin/config/.config"
SECRET_FILE="/usr/local/bin/secrets/.secrets"
DEPLOYED_FILE="/var/lib/publicom/deployed"
# Avslutade besök från visit_tracker.py, en JSON-rad per besök
VISITS_FILE="/var/lib/publicom/visits.jsonl"
CLIENT_VERSION=1
# Sista rapporten före avstängning/omstart: "final shutdown" eller "final reboot"
STOPPING=""
CURL_TIMEOUT=20
if [ "$1" == "final" ] && { [ "$2" == "shutdown" ] || [ "$2" == "reboot" ]; }; then
    STOPPING="$2"
    CURL_TIMEOUT=8
fi

source /usr/local/bin/config_lib.sh
load_config "$ENV_FILE"
load_config "$SECRET_FILE"

# PUBLICOM_DEVICE_TOKEN används för alla anrop till publicomtools (HEARTBEAT_TOKEN är det äldre namnet)
HEARTBEAT_TOKEN="${PUBLICOM_DEVICE_TOKEN:-$HEARTBEAT_TOKEN}"
if [ -z "$HEARTBEAT_URL" ] || [ -z "$HEARTBEAT_TOKEN" ]; then
    exit 0
fi

# Tid i ISO 8601, eller tomt om värdet saknas eller inte går att tolka
function iso_time() {
    [ -n "$1" ] && date -d "$1" -Iseconds 2>/dev/null
}

function deployed() {
    grep -m1 "^$1=" "$DEPLOYED_FILE" 2>/dev/null | cut -d= -f2-
}

session_started=$(systemctl show guest.service -p ActiveEnterTimestamp --value)
failed_units=$(systemctl list-units --state=failed --plain --no-legend 2>/dev/null | awk '{print $1}')
disk_used=$(df --output=pcent / | tail -n1 | tr -dc '0-9')
os_name=$(. /etc/os-release && echo "$PRETTY_NAME")
# Versionen av inställningarna som gästsessionen startade med (sparas av login_session.sh prelogin)
config_version=$(head -c 64 /var/lib/publicom/config-version 2>/dev/null | tr -dc 'a-zA-Z0-9')
# Intervallet som heartbeat.timer faktiskt har (init.sh skriver det när datorn hämtat inställningarna),
# inte bara det som står i config. Utan override gäller 5 minuter från heartbeat.timer.
interval=$(grep -oE '^OnUnitActiveSec=[0-9]+min' /etc/systemd/system/heartbeat.timer.d/interval.conf 2>/dev/null | tail -n1 | tr -dc '0-9')
# En hämtning eller omstart som väntar på att datorn blir ledig (reload_config.sh skriver filen var 30:e sekund medan den väntar).
# Bara en färsk fil räknas, så att en kvarglömd inte rapporteras.
pending="null"
if [ -s /run/publicom/pending-action ] && [ -n "$(find /run/publicom/pending-action -mmin -10 2>/dev/null)" ]; then
    pending=$(jq -c 'if type == "object" then . else null end' /run/publicom/pending-action 2>/dev/null || echo null)
fi
# Besöken som väntar. Bara de som finns nu skickas och tas bort efter svaret; besök som avslutas
# under tiden ligger kvar till nästa rapport.
visits_sent=0
visits="null"
if [ -s "$VISITS_FILE" ]; then
    visits_sent=$(wc -l < "$VISITS_FILE")
    visits=$(head -n "$visits_sent" "$VISITS_FILE" | jq -sc '[.[] | select(type == "object")]' 2>/dev/null) || visits="null"
fi

# Säkerhetshändelser sedan förra lyckade rapporten: misslyckade SSH- och su-försök och lyckade SSH-inloggningar (användare@adress).
# Läses ur systemloggen. Första gången, eller om förra tidpunkten är för gammal, räknas de senaste 10 minuterna.
SECURITY_STATE="/var/lib/publicom/security-since"
now_epoch=$(date +%s)
since_epoch=$(head -c 12 "$SECURITY_STATE" 2>/dev/null | tr -dc '0-9')
if [ -z "$since_epoch" ] || [ "$since_epoch" -gt "$now_epoch" ] || [ $((now_epoch - since_epoch)) -gt 86400 ]; then
    since_epoch=$((now_epoch - 600))
fi
sshd_log=$(journalctl -t sshd --since "@$since_epoch" --no-pager -q -o cat 2>/dev/null)
su_log=$(journalctl -t su --since "@$since_epoch" --no-pager -q -o cat 2>/dev/null)
ssh_failed=$(printf '%s\n' "$sshd_log" | grep -cE "^Failed (password|publickey) for ")   # en rad per försök (som sshFailedFrom nedan)
su_failed=$(printf '%s\n' "$su_log" | grep -ciE "authentication failure;")   # PAM-raden: en per försök (FAILED su-raden är samma försök)
ssh_logins=$(printf '%s\n' "$sshd_log" | sed -nE 's/^Accepted [a-z-]+ for ([^ ]+) from ([^ ]+) .*/\1@\2/p' | head -n 10)
# Detaljer för att kunna be IT spärra adresser och konton: de tio adresser som försökt mest (antal, provade användarnamn,
# senaste försök) och vem som provat su mot vilket konto. Användarnamn som inte finns på datorn och inte är vanliga
# attackkonton redovisas som "(annat)": folk skriver ibland sitt lösenord där användarnamnet ska stå, och det ska inte sparas.
known_users=$( { getent passwd | cut -d: -f1; printf '%s\n' root admin administrator ubuntu user test guest pi oracle postgres git ftp support ansible deploy www-data; } )
ssh_from=$(journalctl -t sshd --since "@$since_epoch" --no-pager -q -o short-unix 2>/dev/null \
    | sed -nE 's/^([0-9]+)\.[0-9]+ [^ ]+ sshd(\[[0-9]+\])?: Failed (password|publickey) for (invalid user )?(.*) from ([0-9a-fA-F:.]+) port [0-9]+.*/\1 \6 \5/p' \
    | jq -R -s -c --arg known "$known_users" '
        ($known | split("\n")) as $k
        | [split("\n")[] | select(length > 0) | capture("^(?<t>[0-9]+) (?<a>[0-9a-fA-F:.]{2,45}) (?<u>.*)$")?]
        | group_by(.a)
        | map({addr: .[0].a, n: length,
               users: ([.[].u | . as $x | if ($k | any(. == $x)) then $x else "(annat)" end] | unique | .[:5]),
               last: (map(.t | tonumber) | max)})
        | sort_by(-.n) | .[:10]' 2>/dev/null || echo "[]")
su_by=$(printf '%s\n' "$su_log" \
    | sed -nE 's/.*authentication failure;.* tty=([^ ]*) ruser=([^ ]*) rhost=[^ ]* +user=([^ ]*).*/\2 \3 \1/p' \
    | jq -R -s -c '
        [split("\n")[] | select(length > 0) | capture("^(?<u>[a-zA-Z0-9_.-]{1,64}) (?<g>[a-zA-Z0-9_.-]{1,64}) (?<t>[a-zA-Z0-9/_.-]{0,64})$")?]
        | group_by([.u, .g, .t])
        | map({user: .[0].u, target: .[0].g, tty: .[0].t, n: length})
        | sort_by(-.n) | .[:5]' 2>/dev/null || echo "[]")
security=$(jq -n --argjson window "$((now_epoch - since_epoch))" --argjson sshFailed "${ssh_failed:-0}" --argjson suFailed "${su_failed:-0}" \
    --arg logins "$ssh_logins" --argjson from "${ssh_from:-[]}" --argjson sub "${su_by:-[]}" \
    '{windowSeconds: $window, sshFailed: $sshFailed, suFailed: $suFailed, sshLogins: ($logins | split("\n") | map(select(length > 0))),
      sshFailedFrom: $from, suFailedBy: $sub}' 2>/dev/null || echo null)

payload=$(jq -n \
    --argjson clientVersion "$CLIENT_VERSION" \
    --arg host "${PUBLICOM_HOST:-$(hostname)}" \
    --arg hostname "$(hostname)" \
    --arg profile "$PUBLICOM_PROFILE" \
    --arg computerType "$COMPUTER_TYPE" \
    --arg computerName "$COMPUTER_NAME" \
    --arg branch "$(deployed branch)" \
    --arg deployedAt "$(iso_time "$(deployed date)")" \
    --arg deployFilesChanged "$(deployed files_changed)" \
    --arg uptimeSeconds "$(cut -d. -f1 /proc/uptime)" \
    --arg os "$os_name" \
    --arg kernel "$(uname -r)" \
    --arg guestService "$(systemctl is-active guest.service)" \
    --arg sessionStartedAt "$(iso_time "$session_started")" \
    --arg guestRestarts "$(systemctl show guest.service -p NRestarts --value)" \
    --arg failedUnits "$failed_units" \
    --argjson rebootRequired "$([ -f /var/run/reboot-required ] && echo true || echo false)" \
    --arg diskUsed "$disk_used" \
    --arg configVersion "$config_version" \
    --argjson intervalMinutes "${interval:-5}" \
    --argjson visits "${visits:-null}" \
    --argjson pending "${pending:-null}" \
    --argjson security "${security:-null}" \
    --arg stopping "$STOPPING" \
    '{
        clientVersion: $clientVersion,
        host: $host,
        hostname: $hostname,
        profile: $profile,
        computerType: $computerType,
        computerName: $computerName,
        branch: $branch,
        deployedAt: $deployedAt,
        deployFilesChanged: ($deployFilesChanged | tonumber? // null),
        uptimeSeconds: ($uptimeSeconds | tonumber),
        os: $os,
        kernel: $kernel,
        guestService: $guestService,
        sessionStartedAt: $sessionStartedAt,
        guestRestarts: ($guestRestarts | tonumber? // null),
        failedUnits: ($failedUnits | split("\n") | map(select(length > 0))),
        rebootRequired: $rebootRequired,
        diskFreePercent: (if $diskUsed == "" then null else 100 - ($diskUsed | tonumber) end),
        configVersion: $configVersion,
        intervalMinutes: $intervalMinutes,
        visits: $visits,
        pendingAction: $pending,
        security: $security,
        stopping: $stopping
    } | with_entries(select(.value != null and .value != ""))')

if [ -z "$payload" ]; then
    echo "Error: kunde inte skapa heartbeat" 1>&2
    exit 0
fi

# Token i en fil i stället för på kommandoraden, så att den inte syns i processlistan
HEADER_FILE=$(mktemp)
trap 'rm -f "$HEADER_FILE"' EXIT
echo "Authorization: Bearer $HEARTBEAT_TOKEN" > "$HEADER_FILE"

# Avslutar med 0 även vid fel, så att tillfälliga nätverksfel inte
# markerar tjänsten som kraschad
if ! response=$(echo "$payload" | curl -fsS --max-time "$CURL_TIMEOUT" -X POST \
    -H "Content-Type: application/json" -H @"$HEADER_FILE" \
    --data-binary @- "$HEARTBEAT_URL"); then
    echo "Error: heartbeat till $HEARTBEAT_URL misslyckades" 1>&2
    exit 0
fi

# publicomtools har sparat besöken: ta bort de som skickades (visit_tracker.py kan ha lagt till fler)
if [ "$visits_sent" -gt 0 ] && [ "$(echo "$response" | jq -r '.visitsAck // false' 2>/dev/null)" == "true" ]; then
    (
        flock 9
        sed -i "1,${visits_sent}d" "$VISITS_FILE"
    ) 9> "$VISITS_FILE.lock"
fi

# Rapporten kom fram: nästa räknar händelser från den här tidpunkten
mkdir -p "$(dirname "$SECURITY_STATE")" && echo "$now_epoch" > "$SECURITY_STATE"

# Sista rapporten: ingen åtgärd ur svaret (datorn är på väg att stängas av eller starta om)
[ -n "$STOPPING" ] && exit 0

# Knappar i publicomtools: "Starta om datorn" (reboot), "Stäng av datorn" (shutdown, bara administratörer) och "Hämta nya inställningar nu" (reload).
# --no-block: väntar inte på att datorn blir ledig. Körs tjänsten redan (väntar) gör start ingenting.
if [ "$(echo "$response" | jq -r '.reboot // false' 2>/dev/null)" == "true" ]; then
    systemctl start --no-block publicom-reboot.service
elif [ "$(echo "$response" | jq -r '.shutdown // false' 2>/dev/null)" == "true" ]; then
    systemctl start --no-block publicom-shutdown.service
elif [ "$(echo "$response" | jq -r '.reload // false' 2>/dev/null)" == "true" ]; then
    systemctl start --no-block publicom-reload.service
fi
exit 0
