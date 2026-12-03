#!/usr/bin/env python3
"""사용 설명서 만들기.

원본 한 개(docs/manual/manual.src.html)에서 두 가지를 만든다.

  1) public/manual.html + public/manual-img/*.jpg
     프로그램 안에서 여는 설명서 (위쪽 [📖 설명서], http://localhost:8787/manual.html). 인터넷 없이도 열린다.
  2) (선택) --single <파일>
     사진을 파일 안에 넣은 한 파일짜리 설명서 (문서 머리말 없음 — 웹 페이지로 게시하거나 미리보기 할 때 사용).

화면 사진은 docs/screenshots 의 자동 시험 사진을 줄여서 쓴다. 사진을 새로 찍었으면 이 스크립트를 다시 실행한다.
    python3 tools/build_manual.py
"""
import base64
import io
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'docs' / 'manual' / 'manual.src.html'
SHOTS = ROOT / 'docs' / 'screenshots'
OUT_HTML = ROOT / 'public' / 'manual.html'
OUT_IMG = ROOT / 'public' / 'manual-img'

# 설명서 그림 이름 → 자동 시험이 찍은 사진
IMAGES = {
    'overview': '01-overview-idle.jpg',
    'approval': '03-demo-approval.jpg',
    'bubbles': '13-speech-bubbles.jpg',
    'command': '14-command-tab.jpg',
    'meeting': '02-demo-meeting.jpg',
    'rename': '11-rename-staff.jpg',
    'login': '15-online-login.jpg',
    'studio': '16-studio-tab.jpg',
    'studio_start': '17-studio-approval-start.jpg',
    'studio_video': '18-studio-approval-video.jpg',
    'studio_suno': '19-studio-suno.jpg',
    'dock': '20-command-dock.jpg',
    'stroll': '21-ceo-stroll.jpg',
    'coffee': '22-ceo-coffee.jpg',
}
# "화면 읽는 법" 그림 위의 번호 위치 (사진 너비·높이에 대한 %, 1600×900 화면 기준)
PINS = [(34, 4.5), (17, 16), (68, 13), (38, 50), (20, 71), (87, 38), (11, 89), (45, 89), (87, 89)]


def jpeg(name: str, width: int, quality: int) -> bytes:
    im = Image.open(SHOTS / IMAGES[name]).convert('RGB')
    if im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=quality, optimize=True, progressive=True)
    return buf.getvalue()


def render(src: str, image_url) -> str:
    def figure(m: re.Match) -> str:
        parts = m.group(1).split('|')
        name, alt, caption = parts[0], parts[1], parts[2]
        pins = len(parts) > 3 and parts[3] == 'pins'
        marks = ''.join(f'<span class="pin" style="left:{x}%;top:{y}%" aria-hidden="true">{i + 1}</span>' for i, (x, y) in enumerate(PINS)) if pins else ''
        return (f'<figure class="shot"><div class="frame"><img src="{image_url(name)}" alt="{alt}" width="1600" height="900" loading="lazy">{marks}</div>'
                f'<figcaption>{caption}</figcaption></figure>')
    out = re.sub(r'\{\{img:([^}]+)\}\}', figure, src)
    assert '{{' not in out, 'unreplaced placeholder'
    return out


def main() -> None:
    src = SRC.read_text(encoding='utf-8')
    missing = [f for f in IMAGES.values() if not (SHOTS / f).exists()]
    if missing:
        sys.exit(f'사진이 없습니다: {missing} — 먼저 npm run test:browser 로 화면 사진을 찍으세요.')
    head, body = src.split('</style>', 1)
    head += '</style>'

    # 1) 프로그램 안에서 여는 설명서
    OUT_IMG.mkdir(parents=True, exist_ok=True)
    for name in IMAGES:
        (OUT_IMG / f'{name}.jpg').write_bytes(jpeg(name, 1400, 80))
    page = ('<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            + render(head, lambda n: f'manual-img/{n}.jpg').strip() + '\n</head>\n<body>\n' + render(body, lambda n: f'manual-img/{n}.jpg').strip() + '\n</body>\n</html>\n')
    OUT_HTML.write_text(page, encoding='utf-8')
    print(f'{OUT_HTML.relative_to(ROOT)}  {len(page.encode()) // 1024} KB + 사진 {len(IMAGES)}장')

    # 2) 한 파일짜리
    if '--single' in sys.argv:
        target = Path(sys.argv[sys.argv.index('--single') + 1])
        cache = {}
        def data(n: str) -> str:
            if n not in cache:
                cache[n] = 'data:image/jpeg;base64,' + base64.b64encode(jpeg(n, 1200, 70)).decode()
            return cache[n]
        single = render(src, data)
        target.write_text(single, encoding='utf-8')
        print(f'{target}  {len(single.encode()) // 1024} KB (사진 포함)')


if __name__ == '__main__':
    main()
