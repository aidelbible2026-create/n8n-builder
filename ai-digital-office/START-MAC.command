#!/usr/bin/env bash
# AI DIGITAL OFFICE — 맥에서 이 파일을 더블클릭하면 실행됩니다.
cd "$(dirname "$0")" || exit 1
# Finder 에서 열면 PATH 가 짧아서 node 를 못 찾는 경우가 있다 (Homebrew, 공식 설치 위치를 더해 준다)
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js 가 설치되어 있지 않습니다."
  echo "  https://nodejs.org 에서 LTS 버전(22.13 이상)을 설치한 뒤 이 파일을 다시 더블클릭해 주세요."
  echo
  read -r -p "  엔터를 누르면 창이 닫힙니다. " _
  exit 1
fi
node tools/launch.mjs "$@"
code=$?
if [ $code -ne 0 ]; then read -r -p "  엔터를 누르면 창이 닫힙니다. " _; fi
exit $code
