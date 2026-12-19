#!/usr/bin/env bash
# One-time setup of "Continue with Google" for your deployment of StubAtlas.
#
# Users never see or enter a client ID. The app has one OAuth client ID (yours, as the person who
# deploys it); the deploy workflow builds it in from the GOOGLE_CLIENT_ID repository variable.
#
# What this script does:
#   1. works out your site address and prints the exact values Google Cloud asks for;
#   2. (optional, needs gcloud) turns on the Gmail and Drive APIs in your Google Cloud project;
#   3. saves the client ID as the GOOGLE_CLIENT_ID repository variable (needs gh) and redeploys;
#   4. writes .env.local so `npm run dev` has sign-in too.
#
# Google does not offer an API for creating OAuth web clients, so creating the client itself is the
# one step done in the Cloud Console (the script opens the right page and tells you what to paste).
#
# Usage: scripts/setup-google-signin.sh [--client-id ID] [--url https://you.github.io/stubatlas/]
#                                       [--project GCP_PROJECT_ID] [--no-deploy]
set -euo pipefail

CLIENT_ID=""
SITE_URL=""
PROJECT=""
DEPLOY=1
while [ $# -gt 0 ]; do
  case "$1" in
    --client-id) CLIENT_ID="${2:-}"; shift 2 ;;
    --url) SITE_URL="${2:-}"; shift 2 ;;
    --project) PROJECT="${2:-}"; shift 2 ;;
    --no-deploy) DEPLOY=0; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

have() { command -v "$1" >/dev/null 2>&1; }
bold() { printf '\033[1m%s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- 1. site address
if [ -z "$SITE_URL" ]; then
  REMOTE="$(git config --get remote.origin.url 2>/dev/null || true)"
  # git@github.com:owner/repo.git  |  https://github.com/owner/repo(.git)
  SLUG="$(printf '%s' "$REMOTE" | sed -E 's#^(git@github\.com:|https?://([^@/]*@)?github\.com/)##; s#\.git$##')"
  if [ -n "$SLUG" ] && [ "$SLUG" != "$REMOTE" ]; then
    OWNER="${SLUG%%/*}"
    REPO="${SLUG#*/}"
    OWNER_LC="$(printf '%s' "$OWNER" | tr '[:upper:]' '[:lower:]')"
    if [ "$REPO" = "$OWNER_LC.github.io" ]; then
      SITE_URL="https://$OWNER_LC.github.io/"
    else
      SITE_URL="https://$OWNER_LC.github.io/$REPO/"
    fi
  fi
fi
if [ -z "$SITE_URL" ]; then
  read -r -p "Your StubAtlas address (e.g. https://you.github.io/stubatlas/): " SITE_URL
fi
case "$SITE_URL" in */) ;; *) SITE_URL="$SITE_URL/" ;; esac
ORIGIN="$(printf '%s' "$SITE_URL" | sed -E 's#^(https?://[^/]+).*#\1#')"
REDIRECT="${SITE_URL}oauth-callback.html"

bold "Values for Google Cloud Console"
echo "  Authorized JavaScript origins:  $ORIGIN      (required: sign-in in every browser)"
echo "  Authorized redirect URIs:       $REDIRECT  (for sign-in from the installed home-screen app)"
echo "  (for local development also add http://localhost:3000 and http://localhost:3000/oauth-callback.html)"
echo
bold "Values for Google Auth platform -> Branding"
echo "  Application home page:     $SITE_URL"
echo "  Privacy policy link:       ${SITE_URL}privacy.html"
echo "  Terms of service link:     ${SITE_URL}terms.html"
echo "  Authorized domain:         ${ORIGIN#https://}"
echo "  (docs/publishing.md lists every step needed before anyone can sign in)"
echo

# ---------------------------------------------------------------- 2. APIs (optional)
if [ -n "$PROJECT" ]; then
  if have gcloud; then
    bold "Turning on the Gmail and Google Drive APIs in $PROJECT"
    gcloud services enable gmail.googleapis.com drive.googleapis.com --project "$PROJECT"
  else
    echo "gcloud not found: turn on the Gmail API and Google Drive API for $PROJECT in the Cloud Console."
  fi
  CONSOLE="https://console.cloud.google.com/auth/clients/create?project=$PROJECT"
else
  CONSOLE="https://console.cloud.google.com/auth/clients/create"
fi

# ---------------------------------------------------------------- 3. the client ID
if [ -z "$CLIENT_ID" ]; then
  bold "Create the OAuth client (one time)"
  echo "  1. Open $CONSOLE"
  echo "  2. Application type: Web application. Name: StubAtlas."
  echo "  3. Paste the two values above, then Create. (An existing client works too: just add them.)"
  echo "  4. In Google Auth platform -> Data access, add the scopes"
  echo "     .../auth/gmail.readonly and .../auth/drive.appdata."
  echo "  5. In Audience, set Publishing status to In production so anyone can sign in."
  if have xdg-open; then xdg-open "$CONSOLE" >/dev/null 2>&1 || true; elif have open; then open "$CONSOLE" >/dev/null 2>&1 || true; fi
  echo
  read -r -p "Paste the Client ID (ends in .apps.googleusercontent.com): " CLIENT_ID
fi
CLIENT_ID="$(printf '%s' "$CLIENT_ID" | tr -d '[:space:]')"
if ! printf '%s' "$CLIENT_ID" | grep -Eq '^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$'; then
  echo "That doesn't look like a Google OAuth client ID." >&2
  exit 1
fi

# ---------------------------------------------------------------- 4. save it where the build reads it
if have gh; then
  bold "Saving GOOGLE_CLIENT_ID as a repository variable"
  gh variable set GOOGLE_CLIENT_ID --body "$CLIENT_ID"
  if [ "$DEPLOY" = 1 ]; then
    bold "Redeploying"
    gh workflow run deploy.yml >/dev/null && echo "  Deploy started: $SITE_URL will have Google sign-in in a few minutes."
  fi
else
  echo "GitHub CLI (gh) not found. Add it by hand: repository Settings -> Secrets and variables ->"
  echo "Actions -> Variables -> New repository variable: GOOGLE_CLIENT_ID = $CLIENT_ID, then re-run the deploy."
fi

if [ ! -f .env.local ] || ! grep -q '^VITE_GOOGLE_CLIENT_ID=' .env.local; then
  printf 'VITE_GOOGLE_CLIENT_ID=%s\n' "$CLIENT_ID" >> .env.local
  echo "Wrote .env.local for local development (git ignores it)."
fi
bold "Done."
