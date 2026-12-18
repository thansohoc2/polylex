#!/usr/bin/env bash
# Installs or updates PolyLex from the published images. No source code needed.
#
#   ./update.sh                    newest build ("latest")
#   ./update.sh --tag sha-1a2b3c4  a specific build
#   ./update.sh --rollback         the build that ran before the current one
#   ./update.sh --skip-seed        do not run the seed step
#   ./update.sh --skip-backup      do not back up the database first
#
# Every run backs up the database first (folder ./backups), pulls the images,
# runs database migrations, starts everything and checks that the site answers.
set -Eeuo pipefail

cd "$(dirname "$(readlink -f "$0")")"
HISTORY_FILE="deployed-tags.txt"

TAG=""
ROLLBACK=0
SKIP_SEED=0
SKIP_BACKUP=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag) TAG="${2:?--tag needs a value}"; shift 2 ;;
    --rollback) ROLLBACK=1; shift ;;
    --skip-seed) SKIP_SEED=1; shift ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[36m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# Reads KEY from .env (last match wins), without quotes.
env_value() {
  local line
  line="$(grep -E "^[[:space:]]*$1[[:space:]]*=" .env | tail -n 1 || true)"
  line="${line#*=}"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  line="${line%\"}"; line="${line#\"}"; line="${line%\'}"; line="${line#\'}"
  printf '%s' "$line"
}

for file in docker-compose.yml .env backend.env; do
  [[ -f "$file" ]] || fail "Missing $file in $PWD. See UBUNTU.md (steps 2 and 3)."
done

HTTP_PORT="$(env_value HTTP_PORT)"; HTTP_PORT="${HTTP_PORT:-8002}"
REGISTRY="$(env_value POLYLEX_REGISTRY)"; REGISTRY="${REGISTRY:-ghcr.io/thansohoc2}"

if [[ "$ROLLBACK" == 1 ]]; then
  [[ -s "$HISTORY_FILE" ]] || fail "No earlier deploy is recorded in $HISTORY_FILE."
  current="$(tail -n 1 "$HISTORY_FILE" | cut -f2)"
  previous="$(cut -f2 "$HISTORY_FILE" | grep -vxF "$current" | tail -n 1 || true)"
  [[ -n "$previous" ]] || fail "Only one build ($current) has been deployed here; nothing to roll back to."
  TAG="$previous"
  SKIP_SEED=1
  printf '\033[33mRolling back from %s to %s.\033[0m\n' "$current" "$TAG"
  printf '\033[33mDatabase migrations are not undone: a rollback only works if the older build accepts the current database.\033[0m\n'
fi

if [[ -z "$TAG" ]]; then TAG="$(env_value POLYLEX_TAG)"; TAG="${TAG:-latest}"; fi
# docker compose reads this before the value in .env.
export POLYLEX_TAG="$TAG"

on_error() {
  local code=$?
  trap - ERR
  printf '\n\033[31mUpdate failed (exit code %s).\033[0m Last log lines:\n' "$code" >&2
  docker compose logs --no-color --tail 80 >&2 || true
  printf '\n\033[33mTo go back to the build that ran before: ./update.sh --rollback\033[0m\n' >&2
  exit 1
}
trap on_error ERR

step "Check that Docker is running"
docker version --format 'Docker {{.Server.Version}}'

step "Download images ($TAG)"
docker compose pull

step "Start database and cache"
docker compose up -d --wait postgres redis

if [[ "$SKIP_BACKUP" == 0 ]]; then
  stamp="$(date +%Y%m%d-%H%M%S)"
  mkdir -p backups
  step "Back up the database (backups/polylex-$stamp.dump)"
  docker compose exec -T postgres sh -c "pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Fc -f /backups/polylex-$stamp.dump"
  # Keep the 14 newest backups.
  ls -1t backups/polylex-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f
fi

step "Apply database migrations"
docker compose run --rm --no-deps backend npm run migrate:deploy

if [[ "$SKIP_SEED" == 0 ]]; then
  step "Seed base data (languages and similar)"
  docker compose run --rm --no-deps backend npm run db:seed
fi

step "Start the app"
docker compose up -d --remove-orphans --wait --wait-timeout 300

step "Check that the site answers"
for path in /healthz /api/v1/health; do
  url="http://127.0.0.1:${HTTP_PORT}${path}"
  status="$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 15 "$url")"
  echo "$url -> $status"
done

# Record the exact build that runs, so --rollback can return to it later.
if [[ "$TAG" == sha-* ]]; then
  deployed="$TAG"
else
  revision="$(docker image inspect "$REGISTRY/polylex-backend:$TAG" \
    --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' 2>/dev/null || true)"
  if [[ "$revision" =~ ^[0-9a-f]{7,} ]]; then deployed="sha-${revision:0:7}"; else deployed="$TAG"; fi
fi
printf '%s\t%s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$deployed" >> "$HISTORY_FILE"

docker image prune -f >/dev/null || true

printf '\n\033[32mPolyLex %s is running at http://localhost:%s\033[0m\n' "$deployed" "$HTTP_PORT"
