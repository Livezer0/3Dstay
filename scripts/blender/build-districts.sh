#!/usr/bin/env bash
# Builds several districts one after the other, trying each up to 3 times when the map servers are busy.
#   bash scripts/blender/build-districts.sh                  every district but makati, bgc and pasay-moa
#   bash scripts/blender/build-districts.sh malate binondo   only these
cd "$(dirname "$0")/../.." || exit 1
command -v blender >/dev/null || { echo "Blender is not installed here. Run: bash scripts/blender/install-blender.sh"; exit 1; }
[ $# -gt 0 ] || set -- ortigas quezon-city cubao malate binondo alabang \
  mandaluyong san-juan pasig marikina caloocan malabon navotas valenzuela paranaque las-pinas pateros
failed=()
for name in "$@"; do
  log=".cache/blender/$name.log"; mkdir -p .cache/blender
  for try in 1 2 3; do
    echo "== $name (try $try)"
    # Blender can exit 0 after a script error, so success is the final "wrote" line.
    blender -b -P scripts/blender/build_district.py -- --district "$name" 2>&1 | tee "$log" | grep '\[manila3d\]'
    grep -q '\[manila3d\] wrote .*\.glb' "$log" && continue 2
    [ "$try" -lt 3 ] && { echo "== $name did not finish; waiting a minute"; sleep "${RETRY_WAIT:-60}"; }
  done
  failed+=("$name")
done
python3 scripts/blender/building_index.py  # names for the search box
python3 scripts/blender/unsure.py  # the buildings whose design still needs a photo
if [ ${#failed[@]} -eq 0 ]; then
  echo "ALL DONE: $*"
else
  echo "NOT BUILT: ${failed[*]}"
  echo "Try again later with: bash scripts/blender/build-districts.sh ${failed[*]}"
  exit 1
fi
