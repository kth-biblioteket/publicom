#!/bin/bash
################################################
####                                        ####
####    Skärmsläckare som webbsida          ####
####                                        ####
################################################
# Ersätter xscreensaver när SCREENSAVER_PAGE (https-adress) är satt. Startas av .xinitrc (start_screensaver) i
# gästsessionen:  screensaver_page.sh <adress> <tid utan aktivitet, HH:MM:SS>
# Efter den tiden utan tangent, mus eller tryck öppnas screensaver-page/main.js (Electron) i helskärm överst. Vid första
# inmatning stängs fönstret igen, och sessionen under är orörd. xscreensaver går inte att använda till detta: dess eget
# fönster ligger alltid överst, så ett vanligt fönster hamnar bakom det.
URL="$1"
IDLE_SPEC="${2:-00:30:00}"
APP="/usr/local/bin/screensaver-page/main.js"
ELECTRON="/usr/local/bin/electron-login/node_modules/.bin/electron"
DATA="/tmp/screensaver-page-data"
POLL=1            # sekunder mellan kontrollerna
WAKE_MS=1500      # inmatning senare än så här när fönstret visas = besökaren är tillbaka

[[ "$URL" =~ ^https://[^[:space:]]+$ ]] || exit 0
command -v xprintidle > /dev/null || { logger -t publicom-idle "screensaver_page: xprintidle saknas"; exit 1; }

IFS=: read -r h m s <<< "$IDLE_SPEC"
if [[ "$h" =~ ^[0-9]+$ && "$m" =~ ^[0-9]+$ && "$s" =~ ^[0-9]+$ ]]; then
    IDLE_MS=$(( (10#$h * 3600 + 10#$m * 60 + 10#$s) * 1000 ))
else
    IDLE_MS=$((30 * 60 * 1000))
fi
[ "$IDLE_MS" -ge 10000 ] || IDLE_MS=10000

pid=""
retry_at=0        # efter ett fönster som dog av sig självt: tidigast nytt försök (epoch), så att det inte startas om varje sekund
function stop_page() {
    [ -n "$pid" ] && kill -- "-$pid" 2> /dev/null   # hela processgruppen (setsid gjorde pid till ledare)
    pid=""
}
trap 'stop_page; exit 0' TERM INT

while sleep "$POLL"; do
    idle=$(xprintidle 2> /dev/null) || continue
    [[ "$idle" =~ ^[0-9]+$ ]] || continue
    if [ -n "$pid" ] && ! kill -0 "$pid" 2> /dev/null; then
        pid=""                                           # fönstret avslutades av sig självt
        retry_at=$(( $(date +%s) + 30 ))
        logger -t publicom-idle "Skärmsläckare (sida): UNBLANK (fönstret avslutades)"
    fi
    if [ -z "$pid" ]; then
        if [ "$idle" -ge "$IDLE_MS" ] && [ "$(date +%s)" -ge "$retry_at" ]; then
            rm -rf "$DATA"
            ELECTRON_DISABLE_SECURITY_WARNINGS=1 setsid "$ELECTRON" "$APP" --user-data-dir="$DATA" ${CHROMIUM_FLAGS} "$URL" > /dev/null 2>&1 &
            pid=$!
            logger -t publicom-idle "Skärmsläckare (sida): BLANK"
        fi
    elif [ "$idle" -lt "$WAKE_MS" ]; then
        stop_page
        logger -t publicom-idle "Skärmsläckare (sida): UNBLANK"
    fi
done
