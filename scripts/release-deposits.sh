#!/usr/bin/env bash
# Asks the running CRM to let go of bookings whose deposit was not paid in
# time (src/lib/deposits/payments.ts). Run every five minutes by
# call-assistant-deposits.timer (deploy/); safe to run by hand.
#
# CRON_SECRET comes from the app's .env / .env.local (the unit loads them).
# It goes to curl on stdin rather than the command line, so it never shows in
# the process list.
set -euo pipefail

if [ -z "${CRON_SECRET:-}" ]; then
  echo "CRON_SECRET is not set in .env or .env.local; unpaid bookings are not let go." >&2
  exit 1
fi

printf 'Authorization: Bearer %s\n' "$CRON_SECRET" \
  | curl -sS --fail-with-body -m 240 -X POST -H @- "${CRON_BASE_URL:-http://127.0.0.1:3000}/api/cron/deposit-expiry"
echo
