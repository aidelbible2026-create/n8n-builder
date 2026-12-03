#!/usr/bin/env bash
# AI DIGITAL OFFICE — 리눅스/맥 터미널에서 한 번에 실행:  ./start.sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js 가 설치되어 있지 않습니다."
  echo "  https://nodejs.org 에서 LTS 버전(22.13 이상)을 설치한 뒤 다시 실행해 주세요."
  echo
  exit 1
fi
exec node tools/launch.mjs "$@"
