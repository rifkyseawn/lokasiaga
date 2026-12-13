#!/bin/sh
set -eu
dir=/run/lokasiaga-demo

case "${1:-}" in
  seed)
    umask 077
    node -e 'const fs = require("node:fs"); const {randomBytes} = require("node:crypto");
      for (const name of ["session", "password"]) {
        try { fs.writeFileSync("/run/lokasiaga-demo/" + name, randomBytes(32).toString("hex"), {flag:"wx", mode:0o600}); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      }'
    export ADMIN_INIT_PASSWORD="${ADMIN_INIT_PASSWORD:-$(cat "$dir/password")}"
    ./node_modules/.bin/drizzle-kit push
    exec ./node_modules/.bin/tsx scripts/seed_db.ts
    ;;
  web)
    SESSION_SECRET=$(cat "$dir/session")
    export SESSION_SECRET
    exec node server.js
    ;;
  *) exit 2 ;;
esac
