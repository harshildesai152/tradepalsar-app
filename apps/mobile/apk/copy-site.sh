#!/usr/bin/env bash
# Copies the website's own files for the pages that the app shows (web/site). The website is only read.
#   ./copy-site.sh ../../../../tradepalsar        (the folder of the website's repository)
# Everything else in web/site is the app's own: see "Pages of the website" in ../README.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)/web/site; repo=$(realpath "$1"); cd "$repo/apps/frontend/src"
for f in components/sectorflux/SectorFlux.jsx components/pages/WatchlistDashboard.js components/pages/JournalDashboard.js \
  components/journal/TradeJournalPro.jsx components/NewsSectionDashboard.js components/news/format.js components/news/useNewsData.js \
  components/tradesharing/shared.js components/ui/StockLogo.js components/ui/sector-logos/*.webp hooks/useISTClock.js \
  lib/sectorFlux.js lib/market.js lib/utils.js lib/sectors.js lib/ThemeContext.js store/useWatchlistStore.js; do
  mkdir -p "$here/$(dirname "$f")"; cp "$f" "$here/$f"
done
mkdir -p "$here/styles"; cp app/globals.css ../public/style.css app/fonts/dm-sans-latin-*.woff2 "$here/styles/"
git -C "$repo" log -1 --format='%h %cs' > "$here/styles/COPIED_FROM"
echo "copied from the website's commit $(cat "$here/styles/COPIED_FROM")"
