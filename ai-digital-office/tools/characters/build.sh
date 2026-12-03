#!/usr/bin/env bash
# Rebuild public/assets/characters/*.glb from the Microsoft Rocketbox avatar library (MIT).
# usage: tools/characters/build.sh <path-to-Microsoft-Rocketbox-clone> [work_dir]
# needs: python3 (Pillow, numpy), node, and in work_dir: npm i fbx2gltf @gltf-transform/core @gltf-transform/functions
set -euo pipefail
RB="$1"; WORK="${2:-/tmp/ado-characters}"
HERE="$(cd "$(dirname "$0")" && pwd)"; APP="$(cd "$HERE/../.." && pwd)"
mkdir -p "$WORK/raw" "$WORK/tex"; cd "$WORK"
[ -d node_modules/fbx2gltf ] || npm i --no-audit --no-fund fbx2gltf @gltf-transform/core @gltf-transform/functions
case "$(uname -s)" in Linux) BIN=Linux/FBX2glTF;; Darwin) BIN=Darwin/FBX2glTF;; *) BIN=Windows_NT/FBX2glTF.exe;; esac
for av in $(python3 -c "import json,sys; print(' '.join(v['avatar'] for k,v in json.load(open('$HERE/cast.json',encoding='utf-8')).items() if not k.startswith('_')))"); do
  n="$(basename "$av")"
  "node_modules/fbx2gltf/bin/$BIN" -i "$RB/Assets/Avatars/$av/Export/$n.fbx" -o "raw/$n" -b >/dev/null 2>&1
done
python3 "$HERE/build_textures.py" "$RB/Assets/Avatars" "$WORK/tex"
cp "$HERE/build_glb.mjs" "$HERE/cast.json" "$WORK/"
node "$WORK/build_glb.mjs" "$WORK/raw" "$WORK/tex" "$APP/public/assets/characters"
