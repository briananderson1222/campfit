#!/usr/bin/env bash
# Disposable PostgreSQL 16 for CI jobs, built from the server binaries already
# installed on GitHub's ubuntu-24.04 image. No Docker, downloads, apt or sudo,
# and nothing outside $RUNNER_TEMP is touched.
#
#   bash scripts/ci-postgres.sh start <database> <DATABASE_URL|TEST_DATABASE_URL>
#   bash scripts/ci-postgres.sh stop
#
# start: initdb a fresh cluster as the current user in a new $RUNNER_TEMP dir,
#   listening only on 127.0.0.1 at a free port with a private socket dir and
#   password auth (postgres/postgres). It creates <database>, checks for server
#   major 16, then writes the named URL variable plus CAMPFIT_CI_PG_ROOT and
#   CAMPFIT_CI_PGPORT to $GITHUB_ENV. It also adds the PG16 bin dir to
#   $GITHUB_PATH so psql matches the server. It does not export PG* variables,
#   because lib/db-config.ts would prefer them over DATABASE_URL. Any failure
#   stops the cluster and removes the dir.
# stop: fast shutdown and removal. Safe when start never ran or failed.
#
# Local run: set RUNNER_TEMP, GITHUB_ENV and GITHUB_PATH to scratch paths, and
# set CAMPFIT_CI_PG_BINDIR if PG16 lives somewhere else.
set -Eeuo pipefail

readonly PG_MAJOR=16
readonly PG_BINDIR="${CAMPFIT_CI_PG_BINDIR:-/usr/lib/postgresql/$PG_MAJOR/bin}"
readonly PG_USER=postgres
readonly PG_PASSWORD=postgres
readonly PORT_FIRST=55432
readonly PORT_LAST=55531
readonly MARKER=.campfit-ci-postgres

log() { printf 'ci-postgres: %s\n' "$*"; }
die() { printf 'ci-postgres: error: %s\n' "$*" >&2; exit 1; }

require_env() {
  local name
  for name in "$@"; do
    [ -n "${!name:-}" ] || die "$name must be set (GitHub Actions provides it)"
  done
}

show_log() {
  local root="$1"
  if [ -f "$root/postgres.log" ]; then
    printf 'ci-postgres: last server log lines:\n' >&2
    tail -n 40 "$root/postgres.log" >&2 || true
  fi
}

# Stops the server and removes the cluster dir, but only one this script made.
teardown() {
  local root="$1"
  [ -n "$root" ] && [ -d "$root" ] || return 0
  case "$root" in
    */..* | "$RUNNER_TEMP"/campfit-pg.*/*) die "refusing to remove $root: unexpected path" ;;
    "$RUNNER_TEMP"/campfit-pg.*) ;;
    *) die "refusing to remove $root: not a campfit-pg dir in RUNNER_TEMP" ;;
  esac
  [ -f "$root/$MARKER" ] || die "refusing to remove $root: marker file missing"

  if [ -f "$root/data/postmaster.pid" ]; then
    if ! "$PG_BINDIR/pg_ctl" -D "$root/data" -m fast -w -t 60 stop; then
      show_log "$root"
      die "could not stop the cluster safely, leaving $root intact"
    fi
  fi
  rm -rf -- "$root"
  log "removed $root"
}

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

pick_port() {
  local port
  for port in $(seq "$PORT_FIRST" "$PORT_LAST"); do
    if ! port_in_use "$port"; then
      printf '%s\n' "$port"
      return 0
    fi
  done
  return 1
}

# "postgres (PostgreSQL) 16.11 (Ubuntu 16.11-1.pgdg24.04+1)" -> 16
major_of() { sed -nE 's/^.*\(PostgreSQL\) ([0-9]+).*$/\1/p' <<<"$1"; }

start() {
  local database="${1:-}" url_var="${2:-}"
  [ $# -eq 2 ] || die "usage: $0 start <database> <DATABASE_URL|TEST_DATABASE_URL>"
  [[ "$database" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "invalid database name: $database"
  case "$url_var" in
    DATABASE_URL | TEST_DATABASE_URL) ;;
    *) die "URL variable must be DATABASE_URL or TEST_DATABASE_URL, got: $url_var" ;;
  esac
  require_env RUNNER_TEMP GITHUB_ENV GITHUB_PATH
  [ -z "${CAMPFIT_CI_PG_ROOT:-}" ] || die "a CI cluster is already running at $CAMPFIT_CI_PG_ROOT"
  [ "$(id -u)" -ne 0 ] || die "run as the unprivileged runner user, not root"

  local tool
  for tool in initdb pg_ctl pg_isready psql postgres; do
    [ -x "$PG_BINDIR/$tool" ] ||
      die "$PG_BINDIR/$tool not found; expected PostgreSQL $PG_MAJOR preinstalled (ubuntu-24.04 runner)"
  done
  local server_version client_version
  server_version="$("$PG_BINDIR/postgres" --version)"
  client_version="$("$PG_BINDIR/psql" --version)"
  [ "$(major_of "$server_version")" = "$PG_MAJOR" ] || die "expected PostgreSQL $PG_MAJOR server, found: $server_version"
  [ "$(major_of "$client_version")" = "$PG_MAJOR" ] || die "expected psql $PG_MAJOR, found: $client_version"

  # Keep the path for the EXIT trap even after the function returns.
  root="$(mktemp -d "$RUNNER_TEMP/campfit-pg.XXXXXX")" || die "could not create a cluster dir in $RUNNER_TEMP"
  : >"$root/$MARKER"
  # From here on, any failure removes the cluster.
  trap 'status=$?; trap - EXIT; if [ "$status" -ne 0 ]; then show_log "$root"; teardown "$root"; fi; exit "$status"' EXIT
  case "$root" in *[\'\\\"[:space:]]*) die "cluster path has characters unsafe for postgresql.conf: $root" ;; esac

  local data="$root/data" socket="$root/socket" pwfile="$root/pwfile"
  mkdir -m 700 "$socket"
  (umask 077 && printf '%s\n' "$PG_PASSWORD" >"$pwfile")

  # Match the postgres:16 image's en_US.UTF-8 libc locale when the runner has
  # it. Otherwise use ICU en-US, so ORDER BY text keeps the same rules.
  local -a locale_args
  # Capture first: under pipefail, grep -q can SIGPIPE locale -a into a false miss.
  local locales
  locales="$(locale -a 2>/dev/null || true)"
  if grep -qiE '^en_US\.utf-?8$' <<<"$locales"; then
    locale_args=(--locale=en_US.UTF-8)
  else
    log "en_US.UTF-8 libc locale unavailable; using ICU en-US collation"
    locale_args=(--locale=C.UTF-8 --locale-provider=icu --icu-locale=en-US)
  fi

  "$PG_BINDIR/initdb" --pgdata="$data" --username="$PG_USER" --pwfile="$pwfile" \
    --auth=scram-sha-256 --encoding=UTF8 "${locale_args[@]}" >"$root/initdb.log" 2>&1 ||
    { cat "$root/initdb.log" >&2; die "initdb failed"; }
  rm -f -- "$pwfile"

  local port
  port="$(pick_port)" || die "no free loopback port in $PORT_FIRST-$PORT_LAST"
  cat >>"$data/postgresql.conf" <<EOF

# campfit CI: loopback-only disposable cluster
listen_addresses = '127.0.0.1'
port = $port
unix_socket_directories = '$socket'
timezone = 'UTC'
log_timezone = 'UTC'
EOF

  log "starting PostgreSQL $PG_MAJOR on 127.0.0.1:$port (data in $data)"
  "$PG_BINDIR/pg_ctl" --pgdata="$data" --log="$root/postgres.log" --wait --timeout=60 start ||
    die "pg_ctl start failed on port $port"

  local attempt
  for attempt in $(seq 1 30); do
    "$PG_BINDIR/pg_isready" -q -h 127.0.0.1 -p "$port" -U "$PG_USER" -d postgres && break
    [ "$attempt" -lt 30 ] || die "server never became ready on 127.0.0.1:$port"
    sleep 1
  done

  local base="postgresql://$PG_USER:$PG_PASSWORD@127.0.0.1:$port"
  local url="$base/$database?sslmode=disable"
  "$PG_BINDIR/psql" "$base/postgres?sslmode=disable" -X -q -v ON_ERROR_STOP=1 \
    -c "CREATE DATABASE \"$database\"" || die "could not create database $database"

  local version_num
  version_num="$("$PG_BINDIR/psql" "$url" -X -A -t -v ON_ERROR_STOP=1 -c 'SHOW server_version_num')" ||
    die "could not connect to $database over TCP"
  [ "$((version_num / 10000))" = "$PG_MAJOR" ] || die "server reports version $version_num, expected $PG_MAJOR"

  {
    printf 'CAMPFIT_CI_PG_ROOT=%s\n' "$root"
    printf 'CAMPFIT_CI_PGPORT=%s\n' "$port"
    printf '%s=%s\n' "$url_var" "$url"
  } >>"$GITHUB_ENV"
  printf '%s\n' "$PG_BINDIR" >>"$GITHUB_PATH"

  trap - EXIT
  log "ready: $server_version (server_version_num $version_num), database $database on 127.0.0.1:$port, $url_var set"
}

stop() {
  [ $# -eq 0 ] || die "usage: $0 stop"
  if [ -z "${CAMPFIT_CI_PG_ROOT:-}" ]; then
    log "no CI cluster recorded; nothing to stop"
    return 0
  fi
  require_env RUNNER_TEMP
  teardown "$CAMPFIT_CI_PG_ROOT"
}

command="${1:-}"
[ $# -gt 0 ] && shift
case "$command" in
  start) start "$@" ;;
  stop) stop "$@" ;;
  *) die "usage: $0 start <database> <DATABASE_URL|TEST_DATABASE_URL> | $0 stop" ;;
esac
