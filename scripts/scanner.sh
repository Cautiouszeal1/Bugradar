#!/usr/bin/env bash
# BugRadar scanner: one-command setup for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.sh | bash
#
# Run it again any time to see the scanner's status. Other commands:
#   bash ~/.bugradar-scanner/scanner.sh [setup|start|stop|status|logs|update|uninstall]
#
# What it does: checks Docker, asks for your Supabase secret key (typed locally,
# never shown or sent anywhere except your own Supabase project), saves it in
# ~/.bugradar-scanner/.env readable only by you, and runs the scanner in a
# locked-down container (non-root, read-only, no capabilities, memory limits).

set -euo pipefail

REPO="Cautiouszeal1/bugradar"
BRANCH="main"
IMAGE="${BUGRADAR_SCANNER_IMAGE:-ghcr.io/cautiouszeal1/bugradar-scanner:latest}"
SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/${BRANCH}/scripts/scanner.sh"
SOURCE_URL="https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}"
DEFAULT_SUPABASE_URL="${BUGRADAR_SUPABASE_URL:-https://nwrsvjrkuqxqcprgsohq.supabase.co}"
DEFAULT_APP_URL="${BUGRADAR_APP_URL:-https://bugradar-henna.vercel.app}"
HOME_DIR="${BUGRADAR_SCANNER_HOME:-$HOME/.bugradar-scanner}"
ENV_FILE="$HOME_DIR/.env"
COMPOSE_FILE="$HOME_DIR/compose.yml"
PROJECT="bugradar-scanner"

if [ -t 1 ]; then
  BOLD=$'\033[1m'; DIM=$'\033[2m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RED=$'\033[31m'; RESET=$'\033[0m'
else
  BOLD=""; DIM=""; GREEN=""; YELLOW=""; RED=""; RESET=""
fi

say() { printf '%s\n' "$*"; }
step() { printf '\n%s%s%s\n' "$BOLD" "$*" "$RESET"; }
ok() { printf '%s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '%s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
fail() { printf '%s✗ %s%s\n' "$RED" "$*" "$RESET" >&2; exit 1; }

# Prompts read from the terminal, so this works when piped from curl.
ask() {
  local prompt="$1" default="${2:-}" answer
  if [ -n "$default" ]; then
    printf '%s [%s]: ' "$prompt" "$default" > /dev/tty
  else
    printf '%s: ' "$prompt" > /dev/tty
  fi
  IFS= read -r answer < /dev/tty || fail "Setup needs a terminal to answer its questions."
  printf '%s' "${answer:-$default}"
}

ask_secret() {
  local prompt="$1" answer
  printf '%s: ' "$prompt" > /dev/tty
  stty -echo < /dev/tty 2>/dev/null || true
  if ! IFS= read -r answer < /dev/tty; then
    stty echo < /dev/tty 2>/dev/null || true
    fail "Setup needs a terminal to answer its questions."
  fi
  stty echo < /dev/tty 2>/dev/null || true
  printf '\n' > /dev/tty
  printf '%s' "$answer"
}

confirm() {
  local answer
  answer="$(ask "$1 (y/n)" "${2:-y}")"
  case "$answer" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

os_name() {
  case "$(uname -s)" in
    Darwin) echo mac ;;
    Linux) echo linux ;;
    *) echo other ;;
  esac
}

# On Linux without docker-group membership, use sudo for docker.
DOCKER=(docker)
compose() { "${DOCKER[@]}" compose -p "$PROJECT" -f "$COMPOSE_FILE" "$@"; }

docker_help_mac() {
  local version major
  version="$(sw_vers -productVersion 2>/dev/null || echo 0)"
  major="${version%%.*}"
  say ""
  say "Docker isn't installed. Install Docker Desktop, open it once, then run this command again."
  if [ "$major" -le 12 ] 2>/dev/null; then
    say "Your Mac runs macOS $version. The newest Docker Desktop for it is 4.41.2:"
    if [ "$(uname -m)" = "arm64" ]; then
      say "  https://desktop.docker.com/mac/main/arm64/191736/Docker.dmg"
    else
      say "  https://desktop.docker.com/mac/main/amd64/191736/Docker.dmg"
    fi
    say "When Docker offers an update, choose Skip: newer versions need macOS 13 or later."
  else
    say "  https://www.docker.com/products/docker-desktop/"
  fi
  if confirm "Open the download page now?" y; then
    if [ "$major" -le 12 ] 2>/dev/null; then
      open "https://desktop.docker.com/mac/main/$( [ "$(uname -m)" = arm64 ] && echo arm64 || echo amd64 )/191736/Docker.dmg" || true
    else
      open "https://www.docker.com/products/docker-desktop/" || true
    fi
  fi
  exit 1
}

ensure_docker() {
  step "1. Checking Docker"
  local os; os="$(os_name)"
  if ! command -v docker > /dev/null 2>&1; then
    if [ "$os" = mac ]; then
      docker_help_mac
    elif [ "$os" = linux ]; then
      say "Docker isn't installed. The official installer is https://get.docker.com (it needs sudo)."
      if confirm "Install Docker now with the official installer?" y; then
        curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
        sudo sh /tmp/get-docker.sh
        rm -f /tmp/get-docker.sh
        sudo systemctl enable --now docker 2>/dev/null || true
      else
        fail "Install Docker (https://docs.docker.com/engine/install/) and run this again."
      fi
    else
      fail "This script supports macOS and Linux. On Windows, use scanner.ps1 (see the BugRadar docs)."
    fi
  fi

  if ! docker info > /dev/null 2>&1; then
    if [ "$os" = mac ]; then
      say "Starting Docker Desktop…"
      open -a Docker 2>/dev/null || fail "Open Docker Desktop from Applications, then run this again."
      local waited=0
      until docker info > /dev/null 2>&1; do
        sleep 3; waited=$((waited + 3))
        [ "$waited" -ge 180 ] && fail "Docker Desktop didn't start. Open it, wait for 'Engine running', then run this again."
      done
    elif [ "$os" = linux ]; then
      if sudo docker info > /dev/null 2>&1; then
        DOCKER=(sudo docker)
      else
        sudo systemctl start docker 2>/dev/null || true
        sudo docker info > /dev/null 2>&1 || fail "Docker isn't running. Start it with: sudo systemctl start docker"
        DOCKER=(sudo docker)
      fi
    fi
  fi

  "${DOCKER[@]}" compose version > /dev/null 2>&1 \
    || fail "Docker Compose is missing. Update Docker, or on Linux install the docker-compose-plugin package."

  local mem
  mem="$("${DOCKER[@]}" info --format '{{.MemTotal}}' 2>/dev/null || echo 0)"
  if [ "${mem:-0}" -gt 0 ] && [ "$mem" -lt 1900000000 ]; then
    warn "Docker has $((mem / 1048576)) MB of memory. The scanner needs about 2 GB."
    [ "$os" = mac ] && say "  In Docker Desktop: Settings → Resources → Memory → 3 GB → Apply & restart."
  fi
  ok "Docker is ready"
}

check_key() {
  # A harmless call only the secret key may make. It records one rate-limit event.
  local url="$1" key="$2" body code reply
  reply="$(mktemp)"
  body='{"p_bucket":"scanner_setup","p_subject":"key_check","p_window_seconds":60,"p_max":1000}'
  code="$(curl -sS -o "$reply" -w '%{http_code}' --max-time 20 \
    -H "apikey: $key" -H "Authorization: Bearer $key" -H "Content-Type: application/json" \
    -X POST "$url/rest/v1/rpc/consume_rate_limit" --data "$body" 2>/dev/null || echo 000)"
  case "$code" in
    200) rm -f "$reply"; return 0 ;;
    000) warn "Couldn't reach $url. Check your internet connection."; return 1 ;;
    401|403)
      if grep -qi "invalid api key\|unregistered api key\|no api key" "$reply" 2>/dev/null; then
        warn "Supabase doesn't recognise this key. It may have been deleted, or it's from another project. Copy the secret key again with its copy button."
      else
        warn "Supabase refused this key (HTTP $code). Use the secret key, not the publishable one."
      fi
      rm -f "$reply"; return 1 ;;
    404) warn "Supabase answered 404. Run supabase/setup.sql in the SQL editor first."; return 1 ;;
    *) warn "Supabase answered HTTP $code."; return 1 ;;
  esac
}

write_files() {
  local supabase_url="$1" key="$2" app_url="$3" worker_id="$4"
  mkdir -p "$HOME_DIR"
  chmod 700 "$HOME_DIR"
  umask 077
  cat > "$ENV_FILE" <<EOF
# BugRadar scanner settings. This file holds your secret key: keep it private.
SUPABASE_URL=$supabase_url
SUPABASE_SECRET_KEY=$key
NEXT_PUBLIC_APP_URL=$app_url
SCANNER_WORKER_ID=$worker_id
SCANNER_ALLOWED_PORTS=80,443
SCANNER_MAX_CONCURRENCY=2
EOF
  chmod 600 "$ENV_FILE"
  umask 022
  write_compose
}

write_compose() {
  cat > "$COMPOSE_FILE" <<EOF
# Written by scanner.sh. Same hardening as packages/scanner/docker-compose.yml.
services:
  scanner:
    image: $IMAGE
    env_file: .env
    environment:
      NODE_ENV: production
      SCANNER_DEV_ALLOW_LOOPBACK: "false"
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp:size=512m
    cap_drop: [ALL]
    security_opt:
      - no-new-privileges:true
    mem_limit: 1536m
    cpus: 1.5
    pids_limit: 512
    stop_grace_period: 45s
    dns: [1.1.1.1, 9.9.9.9]
    logging:
      driver: json-file
      options: { max-size: "5m", max-file: "2" }
EOF
}

get_image() {
  step "3. Downloading the scanner"
  say "${DIM}About 1 GB the first time. This can take a few minutes.${RESET}"
  if "${DOCKER[@]}" pull "$IMAGE"; then
    ok "Scanner downloaded"
    return
  fi
  warn "The ready-made download isn't available, so the scanner will be built on this computer (10–20 minutes)."
  local src="$HOME_DIR/src"
  rm -rf "$src"; mkdir -p "$src"
  curl -fsSL "$SOURCE_URL" | tar -xz -C "$src" --strip-components=1
  "${DOCKER[@]}" build -f "$src/packages/scanner/Dockerfile" -t "$IMAGE" "$src"
  ok "Scanner built"
}

save_self() {
  # Keep a copy so the helper commands work later.
  if [ -f "${BASH_SOURCE[0]:-}" ] && [ "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" = "$HOME_DIR" ]; then
    return
  fi
  if [ -f "${BASH_SOURCE[0]:-}" ]; then
    cp "${BASH_SOURCE[0]}" "$HOME_DIR/scanner.sh"
  else
    curl -fsSL "$SCRIPT_URL" -o "$HOME_DIR/scanner.sh" || true
  fi
  chmod 700 "$HOME_DIR/scanner.sh" 2>/dev/null || true
}

wait_for_start() {
  local i output
  for i in $(seq 1 30); do
    output="$(compose logs --no-color scanner 2>/dev/null || true)"
    if printf '%s' "$output" | grep -q '"worker started"'; then
      ok "The scanner is running and waiting for scans"
      return 0
    fi
    if printf '%s' "$output" | grep -q -E 'Missing SUPABASE|Invalid scanner configuration'; then
      compose logs --no-color --tail 20 scanner || true
      fail "The scanner couldn't start. The lines above say why."
    fi
    sleep 2
  done
  warn "The scanner is starting slowly. Check it with: bash $HOME_DIR/scanner.sh status"
}

cmd_setup() {
  say "${BOLD}BugRadar scanner setup${RESET}"
  say "This computer will run BugRadar scans for your account while it's on and online."
  ensure_docker

  step "2. Connecting to your Supabase project"
  say "Find your secret key in Supabase: Project Settings → API Keys → Secret keys."
  say "It starts with sb_secret_. Paste it below; it stays hidden while you type."
  local supabase_url="$DEFAULT_SUPABASE_URL" app_url="$DEFAULT_APP_URL" key worker_id
  [ -z "${BUGRADAR_KEY:-}" ] && say "First, press Return to keep the project URL shown in brackets."
  while [ -z "${BUGRADAR_KEY:-}" ] || [ -n "${BUGRADAR_ASK_URL:-}" ]; do
    supabase_url="$(ask "Supabase project URL" "$DEFAULT_SUPABASE_URL")"
    supabase_url="${supabase_url%/}"
    case "$supabase_url" in
      sb_*|eyJ*)
        warn "That's a key, not the URL, so it was not saved. Press Return here; the key comes next."
        warn "The key showed on screen: press Cmd+K (or run clear) afterwards to clear it." ;;
      https://*) break ;;
      *) warn "The Supabase URL starts with https://. Press Return to use the one in brackets." ;;
    esac
  done
  local preset="${BUGRADAR_KEY:-}"
  while :; do
    if [ -n "$preset" ]; then
      key="$preset"; preset=""
      say "Using the key from the command."
    else
      key="$(ask_secret "Supabase secret key")"
    fi
    key="$(printf '%s' "$key" | tr -d '[:space:]')"
    case "$key" in
      "") warn "Nothing was pasted. Try again." ;;
      sb_publishable_*) warn "That's the publishable key. Copy the one under Secret keys (sb_secret_…)." ;;
      *•*|*…*) warn "That's the hidden (dotted) version of the key. Use the copy button next to the secret key instead of selecting the text." ;;
      sb_secret_*)
        if [ "${#key}" -ne 41 ]; then
          warn "That key is ${#key} characters long; a secret key is 41. Copy it again with the copy button next to it."
        elif check_key "$supabase_url" "$key"; then ok "Key accepted"; break; fi ;;
      eyJ*) if check_key "$supabase_url" "$key"; then ok "Key accepted"; break; fi ;;
      *) warn "That doesn't look like a Supabase secret key (sb_secret_…)." ;;
    esac
  done
  [ -z "${BUGRADAR_KEY:-}" ] && app_url="$(ask "BugRadar web address" "$DEFAULT_APP_URL")"
  app_url="${app_url%/}"
  worker_id="scanner-$(hostname -s 2>/dev/null | tr -cd 'A-Za-z0-9-' | cut -c1-40)-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
  write_files "$supabase_url" "$key" "$app_url" "$worker_id"
  key=""; unset BUGRADAR_KEY
  save_self
  ok "Settings saved in $ENV_FILE (only you can read it)"

  get_image

  step "4. Starting the scanner"
  compose up -d --remove-orphans
  wait_for_start
  finish_tips
}

finish_tips() {
  say ""
  say "${BOLD}Done.${RESET} Queued scans start within a few seconds."
  say "It keeps running in the background and starts again when Docker starts."
  if [ "$(os_name)" = mac ]; then
    say "Keep the Mac awake and online while it scans. In Docker Desktop, turn on"
    say "Settings → General → 'Start Docker Desktop when you sign in'."
  fi
  say ""
  say "Useful commands:"
  say "  bash $HOME_DIR/scanner.sh status     is it running?"
  say "  bash $HOME_DIR/scanner.sh logs       what is it doing?"
  say "  bash $HOME_DIR/scanner.sh stop       pause scanning"
  say "  bash $HOME_DIR/scanner.sh start      resume scanning"
  say "  bash $HOME_DIR/scanner.sh update     get the newest scanner"
  say "  bash $HOME_DIR/scanner.sh uninstall  remove it and its saved key"
}

need_install() {
  [ -f "$ENV_FILE" ] && [ -f "$COMPOSE_FILE" ] || fail "The scanner isn't set up yet. Run: bash $0 setup"
}

quiet_docker() {
  # Pick docker or sudo docker without the full setup checks.
  if ! docker info > /dev/null 2>&1 && [ "$(os_name)" = linux ] && sudo docker info > /dev/null 2>&1; then
    DOCKER=(sudo docker)
  fi
  "${DOCKER[@]}" info > /dev/null 2>&1
}

need_docker() {
  quiet_docker || fail "Docker isn't running. Open Docker Desktop (or start the Docker service) and try again."
}

cmd_status() {
  need_install; need_docker
  local state
  state="$(compose ps --format '{{.State}}' scanner 2>/dev/null || true)"
  state="${state%%$'\n'*}"
  if [ "$state" = running ]; then
    ok "The scanner is running"
    say "${DIM}Latest activity:${RESET}"
    compose logs --no-color --tail 5 scanner 2>/dev/null | sed 's/^/  /' || true
  else
    warn "The scanner is stopped${state:+ ($state)}. Start it with: bash $HOME_DIR/scanner.sh start"
  fi
}

cmd_start() { need_install; need_docker; compose up -d; wait_for_start; }
cmd_stop() { need_install; need_docker; compose stop; ok "The scanner is stopped. Queued scans wait until you start it again."; }
cmd_logs() { need_install; need_docker; compose logs --no-color --tail 50 -f scanner; }

cmd_update() {
  need_install; need_docker
  write_compose
  get_image
  compose up -d --remove-orphans
  curl -fsSL "$SCRIPT_URL" -o "$HOME_DIR/scanner.sh.new" && mv "$HOME_DIR/scanner.sh.new" "$HOME_DIR/scanner.sh" || true
  wait_for_start
}

cmd_uninstall() {
  [ -d "$HOME_DIR" ] || { ok "Nothing to remove."; return; }
  confirm "Stop the scanner and delete its settings, including the saved key?" n || { say "Nothing changed."; return; }
  quiet_docker || true
  [ -f "$COMPOSE_FILE" ] && compose down --remove-orphans || true
  "${DOCKER[@]}" image rm "$IMAGE" > /dev/null 2>&1 || true
  rm -rf "$HOME_DIR"
  ok "Removed. Any running scan is retried by another scanner, or when you set this up again."
}

main() {
  local command="${1:-}"
  if [ -z "$command" ]; then
    if [ -f "$ENV_FILE" ]; then command=status; else command=setup; fi
  fi
  case "$command" in
    setup|install) cmd_setup ;;
    start) cmd_start ;;
    stop) cmd_stop ;;
    status) cmd_status ;;
    logs) cmd_logs ;;
    update) cmd_update ;;
    uninstall) cmd_uninstall ;;
    -h|--help|help) sed -n '2,12p' "${BASH_SOURCE[0]:-$0}" 2>/dev/null || say "Commands: setup start stop status logs update uninstall" ;;
    *) fail "Unknown command '$command'. Use: setup, start, stop, status, logs, update or uninstall." ;;
  esac
}

main "$@"
