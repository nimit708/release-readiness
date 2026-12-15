#!/usr/bin/env bash
# One-step demo setup: asks for your Atlassian email and API token, then seeds the demo release.
# The token is kept in memory for this run only; it is not saved anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."

export JIRA_SITE="${JIRA_SITE:-https://sharmanimit708.atlassian.net}"
export PROJECT_KEY="${PROJECT_KEY:-MORT}"

read -r -p "Atlassian email: " JIRA_EMAIL
read -r -s -p "API token (input hidden): " JIRA_API_TOKEN
echo
export JIRA_EMAIL JIRA_API_TOKEN

node "scripts/${SEED_SCRIPT:-seed-demo.mjs}"
