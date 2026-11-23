#!/usr/bin/env bash
# Builds the whole website into dist/:
#   /        the marketing site (apps/site)
#   /app/... the app itself (Expo web export, base path /app set in apps/mobile/app.json)
# Set the real domain first: SITE_URL=https://cahio.com npm run build:web
# Then deploy dist/ to Cloudflare Pages, Netlify or Vercel (the redirect files are included).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"

rm -rf "$DIST"
mkdir -p "$DIST"
# the site: one static page per language, legal pages, sitemap, robots (domain: SITE_URL, default https://cahio.com)
node --experimental-strip-types --no-warnings "$ROOT/apps/site/build.mjs" "$DIST"

(cd "$ROOT/apps/mobile" && npx expo export -p web --output-dir "$DIST/app")

# never publish the test pages and photos
rm -rf "$DIST/app/e2e"

echo "Built: $DIST  (site at /, app at /app)"
