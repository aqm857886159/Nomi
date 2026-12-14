#!/bin/sh
# Add only the automatic trajectory rule. Other prefixes share this bucket.
set -eu
cd "$(dirname "$0")"
exec npx wrangler r2 bucket lifecycle add nomi-feedback-intake trajectory-retention trajectories/ --expire-days 30
