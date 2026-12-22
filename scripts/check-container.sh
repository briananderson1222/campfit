#!/usr/bin/env bash
# Start a CampFit image with no secrets, as a proxy in front of it would reach it.
# Usage: scripts/check-container.sh <image>   (DOCKER="sudo docker" where needed)
set -euo pipefail
image=${1:?image}; docker=${DOCKER:-docker}
id=$($docker run -d --rm --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1::8080 -e CAMPFIT_ENV=production "$image")
trap '$docker rm -f "$id" >/dev/null' EXIT
base=http://$($docker port "$id" 8080/tcp | head -1)
get() { curl -sS -m 15 -o /dev/null -H 'Host: camp.fit' -H 'X-Forwarded-Proto: https' "$@"; }
for _ in $(seq 40); do get "$base/sw.js" 2>/dev/null && break; sleep 0.5; done
fail=0
expect() { # name, wanted, actual
  if [[ "$3" == $2 ]]; then echo "ok   $1: $3"; else echo "FAIL $1: wanted $2, got $3"; fail=1; fi
}
expect 'sign-in page' 200 "$(get -w '%{http_code}' "$base/auth/login")"
expect 'screenshot reader file' 200 "$(get -w '%{http_code}' "$base/vendor/tesseract/worker.min.js")"
expect 'signed-out admin API' 401 "$(get -w '%{http_code}' "$base/api/admin/crawl/list")"
sts=$(curl -sS -m 15 -o /dev/null -D - -H 'Host: camp.fit' "$base/auth/login" | tr -d '\r' | sed -n 's/^[Ss]trict-[Tt]ransport-[Ss]ecurity: //p')
expect 'HTTPS-only header' 'max-age=63072000' "$sts"
secure=$(curl -sS -m 15 -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Host: camp.fit' -H 'X-Forwarded-Proto: http' "$base/c/denver?sort=price")
expect 'http sent to https' '308 https://camp.fit/c/denver?sort=price' "$secure"
# A redirect must keep visitors on the public address, never the container's.
where=$(curl -sS -m 15 -o /dev/null -D - -H 'Host: camp.fit' -H 'X-Forwarded-Proto: https' "$base/admin?x=1" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p')
case "$where" in /auth/login*|https://camp.fit/auth/login*) echo "ok   admin redirect: $where";; *) echo "FAIL admin redirect: $where"; fail=1;; esac
expect 'same-origin post accepted' 400 "$(get -w '%{http_code}' -X POST -H 'Origin: https://camp.fit' -H 'X-CampFit-Growth: none' "$base/api/growth")"
expect 'cross-origin post refused' 403 "$(get -w '%{http_code}' -X POST -H 'Origin: https://example.com' -H 'X-CampFit-Growth: none' "$base/api/growth")"
[[ $fail == 0 ]] || { $docker logs "$id" 2>&1 | tail -20; exit 1; }
