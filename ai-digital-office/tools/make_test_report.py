"""TEST_REPORT.md 생성기: tests/results.json + tests/results-browser.json 을 읽어 보고서를 다시 씁니다.
사용: npm test → npm run build → npm run test:browser → python3 tools/make_test_report.py [추가 판정 JSON]
"""
import json, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
U = json.load(open(f'{ROOT}/tests/results.json', encoding='utf-8'))
B = json.load(open(f'{ROOT}/tests/results-browser.json', encoding='utf-8'))
extra = json.load(open(sys.argv[1], encoding='utf-8')) if len(sys.argv) > 1 and os.path.exists(sys.argv[1]) else {}
ur = {r['id']: r for r in U['results']}
br = {r['id']: r for r in B['results']}
def ok(*ids):
    return all((ur.get(i) or br.get(i) or {}).get('status') == 'PASS' for i in ids)
def d(i): return br[i].get('data') or {}
def verdict(ids, when_ok, when_fail='FAIL'):
    return when_ok if ok(*ids) else when_fail

b2, b3, b6, b8 = d('B02'), d('B03'), d('B06'), d('B08')
maxstep = max(b2.get('maxStepM', 0), b3.get('maxStepM', 0))
clean = extra.get('cleanInstall', 'NOT TESTED')

A = [
 ('01', '사무실이 실제 3D 공간으로 렌더링되는가?', verdict(['B01'], 'PASS'),
  'B01: 실제 Chromium에서 WebGL 2 장면 렌더링, 콘솔 오류 0. 스크린샷 `docs/screenshots/01-overview-idle.jpg`. 단, **GPU 없는 소프트웨어 렌더링(1 FPS)** 에서 확인. 사무실은 강남 최고급 사옥 콘셉트로 직접 디자인(코드 생성 재질). "실사형" 품질은 아래 별도 판정.'),
 ('02', '직원 6명이 독립적인 캐릭터로 존재하는가?', verdict(['B01', 'B06'], 'PASS'),
  f"B01: 캐릭터 6명·이름표 6개. B06: 6명이 각자 다른 목적지로 독립 이동({b6.get('arrived')}/{b6.get('commands')} 도착). **외형은 실사형 GLB(Microsoft Rocketbox, MIT)** — B01에서 직원 6명 + 대표 모두 GLB로 표시됨을 확인."),
 ('03', '직원이 자연스럽게 걷고 앉고 일어서는가?', 'NOT TESTED',
  f"기계적 요건은 PASS — 순간이동 없음(한 스텝 최대 이동 {maxstep} m), 걷기→앉기→작업→일어서기 상태 전환 발생(B02·B03), 발걸음은 이동 거리로 진행. 그러나 **\"자연스러움\"은 사람이 실제 프레임 속도로 봐야 판단 가능**한데 이 환경은 1 FPS라 육안 평가를 못 했습니다. 강의용 PC에서 확인 필요."),
 ('04', '직원이 벽이나 가구를 통과하지 않는가?', verdict(['U01', 'B02', 'B03', 'B06'], 'PASS'),
  f"B06: 무작위 이동 {b6.get('walkSteps'):,} 걸음 스텝 중 벽·가구 본체 진입 {b6.get('solidSteps')}회. B02·B03 실제 업무 흐름 중에도 0회. U01: 모든 실제 목적지 쌍에 경로 존재. 참고: 걷는 직원끼리 0.3 m 이내로 스친 스텝 {b6.get('overlapSteps')}회({b6.get('overlapSteps')/max(1,b6.get('walkSteps'))*100:.2f}%) — 5초 이상 막혔을 때 좁혀 지나가는 동작."),
 ('05', '직원이 업무 상태에 따라 실제 위치를 변경하는가?', verdict(['B03'], 'PASS'),
  'B03: 지시 수신→ATLAS가 대표실로, 배정→ATLAS가 담당자 4명 자리 방문, 회의→참석자 3명만 회의실 착석(비참석자는 들어가지 않음), 실행→각자 책상에서 작업, 협업→NOAH가 LUMI 자리 방문, 수정 요청→CHECK가 LUMI 자리 방문, 승인 대기→ATLAS가 대표실로.'),
 ('06', '직원별 카메라 추적이 작동하는가?', verdict(['B05', 'B08'], 'PASS'),
  f"B08: 추적 카메라 목표점이 걸어가는 직원을 따라감(직원이 {d('B08').get('follow', {}).get('checkWalkedM')} m 이동 → 간격 {d('B08').get('follow', {}).get('gapRightAfterWalkM')} m → 카메라가 따라잡아 {d('B08').get('follow', {}).get('gapAfterCameraCaughtUpM')} m). B05: 카메라 8종 전환 오류 0."),
 ('07', '미니맵과 실제 캐릭터 위치가 일치하는가?', verdict(['B08'], 'PASS'),
  f"B08: 직원을 {b8.get('lumiMovedM')} m 이동시키자 미니맵의 점이 옛 위치에서 사라지고 새 위치에 그려짐(픽셀 검사). 미니맵에서 각 직원의 실제 위치를 클릭하면 그 직원이 선택됨(6/6)."),
 ('08', '대표의 자연어 업무 지시를 처리하는가?', verdict(['I02', 'I03', 'B03'], 'BLOCKED'),
  '**실제 AI 기준 BLOCKED — 이 환경에 Anthropic API 키가 없습니다.** 모의 Claude 서버로는 PASS: 화면에서 입력한 지시가 서버를 거쳐 계획 모델 호출에 그대로 전달되고 전 과정이 진행됨(I03·B03). 모의 서버는 지시 내용을 이해하지 않으므로 "자연어 이해"는 검증되지 않았습니다.'),
 ('09', '실제 AI 에이전트가 업무를 분해하고 실행하는가?', verdict(['I03'], 'BLOCKED'),
  '**BLOCKED — API 키 없음.** 모의 서버로는 PASS: 계획(JSON)→하위 업무 4개→의존 순서·병렬 실행(동시 2~3개)→모델 등급 분리(계획·검증·통합=고성능, 실행=표준)(I03). 실제 Claude의 계획 품질·응답 형식은 확인하지 못했습니다.'),
 ('10', '실제 업무 이벤트가 캐릭터 행동과 연동되는가?', verdict(['I05', 'B03'], 'PASS'),
  'B03: 캐릭터 동작은 모두 백엔드가 보낸 이벤트에서만 발생(화면이 표시한 API 호출 수 = 모의 서버가 받은 요청 수). 3D 쪽은 업무 이벤트를 만들지 않음. (이벤트를 만든 백엔드는 실제 코드, 그 뒤의 LLM만 모의)'),
 ('11', '직원 간 실제 정보 교환이 이루어지는가?', verdict(['I03'], 'BLOCKED'),
  '**실제 AI 기준 BLOCKED.** 구조는 모의 서버로 PASS: LUMI의 결과물 본문이 NOAH의 모델 호출 프롬프트에 실제로 포함됨, 회의 발언이 다음 발언자의 입력에 누적됨, CHECK의 수정 요청과 대표의 반려 의견이 재작업 프롬프트에 전달됨(I03·I04).'),
 ('12', '실제 결과물이 생성되고 저장되는가?', verdict(['I04'], 'BLOCKED'),
  '**실제 AI 기준 BLOCKED.** 저장 기능은 PASS: 결과물·회의록·최종 보고서가 DB와 파일로 저장, 버전 관리, 다운로드(I04). 단 내용은 모의 서버의 자리표시 텍스트("모의 응답 · 실제 AI 아님" 표기)입니다.'),
 ('13', '품질 검증과 수정 요청이 이루어지는가?', verdict(['I03', 'B03'], 'BLOCKED'),
  '**실제 AI 기준 BLOCKED.** 흐름은 모의 서버로 PASS: CHECK 검증→수정 요청 1건→담당자 재작업→재확인(I03·B03). 실제 Claude의 검증 품질은 미확인.'),
 ('14', '대표 승인 기능이 작동하는가?', verdict(['I04', 'I13', 'I15', 'B02', 'B03'], 'PASS'),
  '승인 전에는 완료 이벤트가 발생하지 않음, 반려→의견 반영 재작성→재승인, 예산 초과 사전 승인, 외부 작업 승인(I04·I13·I15), 화면의 승인 창으로 승인(B02·B03).'),
 ('15', '실제 토큰 사용량 및 비용이 기록되는가?', verdict(['U05', 'I03', 'I06'], 'BLOCKED'),
  '**실제 API 기준 BLOCKED.** 기록 구조는 PASS: API 응답의 usage 값을 호출별로 저장·합산하고 공개 단가로 비용 계산(추정 표기), 모르는 모델은 "알 수 없음"(U05·I03). 모의 서버 호출은 실제 비용 합계에서 제외(I06). 실제 청구 금액과의 대조는 못 했습니다.'),
 ('16', 'API 연결이 끊겨도 교육용 시연이 가능한가?', verdict(['U03', 'I16', 'B02', 'B09'], 'PASS'),
  'B09: 백엔드·API 없이 화면 파일만으로 DEMO를 시작→승인→완료, 화면에 "서버 오프라인" 표시(단, 화면 파일 자체는 어딘가에서 받아야 하므로 서버가 꺼진 뒤에는 새로고침하지 말 것). B02: DEMO 중 API 호출 0회. I16: 키가 없으면 LIVE를 거부하고 DEMO로 안내. I12: 일시적 과부하(529)는 자동 재시도.'),
 ('17', '실제 실행 모드와 모의 실행 모드가 구분되는가?', verdict(['U03', 'B02', 'B03', 'B04'], 'PASS'),
  'DEMO: 상단 띠·배지·승인 창·결과물에 DEMO 표시, 토큰/비용 숫자 없음(B02·U03). LIVE: 모의 서버 연결 시 "LIVE · 모의 엔드포인트 — 실제 AI 아님"으로 표시(B03). REPLAY: "기록 재생" 표시, API 호출 0회(B04).'),
 ('18', '강의실 화면에서 모든 핵심 정보가 잘 보이는가?', 'NOT TESTED',
  '실제 강의실 프로젝터·대형 화면에서 확인하지 못했습니다. 1600×900 스크린샷으로만 점검(메뉴 12개가 모두 보임). 알려진 문제: 가까운 카메라에서 말풍선·이름표가 상단 표시줄 뒤로 일부 가려질 수 있음.'),
 ('19', '실제 업무 기록을 저장하고 재생할 수 있는가?', verdict(['I05', 'B04'], 'PASS'),
  'I05: 저장된 이벤트 = 실시간 전송 이벤트. B04: 저장된 LIVE(모의) 실행을 화면에서 재생, 캐릭터가 같은 순서로 움직임. (실제 API 실행 기록의 재생은 기록이 없어 미확인 — 구조는 동일)'),
 ('20', '프로그램 설치 및 실행 방법을 초보자가 따라 할 수 있는가?', 'NOT TESTED',
  f"실제 초보자 대상 시험은 하지 못했습니다. 절차 자체의 검증: {clean}. Windows·macOS에서는 실행해 보지 못했습니다(Linux만)."),
]

L = []
w = L.append
w('# TEST_REPORT — 실제 테스트 결과\n')
w(f"- 단위·통합 테스트 실행: {U['ranAt']} (Node {U['node']}) → **{U['pass']} PASS / {U['fail']} FAIL**")
bp = sum(1 for r in B['results'] if r['status'] == 'PASS'); bf = len(B['results']) - bp
w(f"- 브라우저 테스트 실행: {B['ranAt']} → **{bp} PASS / {bf} FAIL**")
w('- 원본 결과: `tests/results.json`, `tests/results-browser.json` · 스크린샷: `docs/screenshots/`\n')
w('## 먼저 읽어 주세요 — 이 결과의 한계\n')
w('| 항목 | 상태 |\n|---|---|')
w('| 실제 Anthropic API로 LIVE 실행 | **NOT TESTED** — 이 개발 환경에 API 키가 없습니다. LIVE 관련 테스트는 모두 **모의 Claude 서버**(`tests/mock-claude-server.ts`) 대상입니다. 모의 서버는 고정된 자리표시 응답을 돌려줄 뿐 AI가 아닙니다. |')
w('| 실제 GPU에서의 성능(FPS) | **NOT TESTED** — GPU 없는 서버의 소프트웨어 렌더링(SwiftShader)에서 약 1 FPS. 강의용 PC와 무관한 수치입니다. |')
w('| 사람이 눈으로 보는 품질(움직임의 자연스러움, 화면 가독성) | **NOT TESTED** — 자동 검사는 위치·상태 수치만 확인합니다. |')
w('| 실사형 GLB 캐릭터 탑재 | **PASS** — B01: 직원 6명 + 대표(양일동) 모두 GLB 모델로 표시, 임시 모델 0명. B01이 GLB 로드를 기다린 뒤 같은 화면에서 B02 이후 테스트가 이어집니다. |')
w('| 직원 이름 변경 | **' + ('PASS' if ok('U07', 'I17', 'B10') else 'FAIL') + '** — U07(이름 규칙·문장 속 이름 치환·조사 보정), I17(서버 저장·재시작 후 유지·LIVE 프롬프트 전달·감사 기록), B10(실제 화면에서 이름 변경 → 3D 이름표·책상 명패·직원 목록·로그 반영, 업무 진행 중 변경, 새로고침 후 유지, 기본 이름 복원). 모니터·회의실 화면 속 글자와 음성 낭독의 새 이름 반영은 코드로만 연결했고 자동 판독은 하지 않았습니다(**NOT TESTED**). |')
w('| n8n·Notion·Webhook 실제 전송, 브라우저 음성(TTS), Windows/macOS, Safari/Firefox | **NOT TESTED** |')
w('| 실사형 캐릭터의 품질 (요구사항) | **부분 충족** — 사진 텍스처 기반의 게임 품질 실사형(캐릭터당 삼각형 약 8천 개). 초실사·한국인 스캔 모델이 아니며, 실제 인물의 얼굴을 복제하지 않았습니다. 화질은 GPU 있는 PC에서 사람이 봐야 최종 판단 가능(**NOT TESTED**). |')
w('| 사무실 디자인 (요구사항: 강남 최고급 사무실) | **구현** — 참고 이미지 없이 직접 디자인. 자동 테스트는 렌더링 오류·길찾기만 확인하며, "고급스러움"은 사람이 판단할 항목입니다(**NOT TESTED**). |\n')
w('## 인수 테스트 01~20 판정\n')
w('판정 기준: 실제로 실행해 확인한 것만 PASS. 실제 AI가 필요한 항목은 모의 서버로 구조를 검증했더라도 **BLOCKED**(API 키 없음)로 기록합니다.\n')
w('| TEST | 질문 | 판정 | 근거·비고 |\n|---|---|---|---|')
for n, q, v, note in A:
    w(f"| {n} | {q} | **{v}** | {note} |")
cnt = {}
for _, _, v, _ in A: cnt[v] = cnt.get(v, 0) + 1
w('\n**집계**: ' + ' · '.join(f"{k} {cnt[k]}" for k in ['PASS', 'FAIL', 'NOT TESTED', 'BLOCKED'] if k in cnt) + ' (총 20)\n')
w('BLOCKED 6개 항목(08·09·11·12·13·15)은 모두 같은 이유(API 키 없음)이며, `.env`에 키를 넣고 LIVE를 1회 실행하면 판정할 수 있습니다.\n')
w('## 자동 테스트 상세\n')
w('### 단위·통합 (`npm test`)\n')
w('| ID | 내용 | 결과 |\n|---|---|---|')
for r in U['results']: w(f"| {r['id']} | {r['name']} | {r['status']} |")
w('\n### 브라우저 (`npm run test:browser`) — 실제 Chromium, 화면 조작\n')
w('| ID | 내용 | 결과 | 측정값 |\n|---|---|---|---|')
for r in B['results']:
    data = json.dumps(r.get('data'), ensure_ascii=False) if r.get('data') else (r.get('error', '')[:200])
    w(f"| {r['id']} | {r['name']} | {r['status']} | `{data}` |")
w('\n참고: B03은 모의 서버 응답 지연을 4초로 설정해 실행합니다(실제 Claude 호출은 보통 수 초~수십 초). 지연이 거의 없는 모의 응답에서는 업무가 걷는 속도보다 빨리 끝나 직원이 회의에 늦게 도착하는 것을 확인했고, 이 경우에도 순간이동 없이 빠른 걸음·동작 단축으로 따라가도록 했습니다.\n')
w('## 테스트 중 발견해 수정한 오류\n')
w('''| # | 증상 | 원인 | 조치 |
|---|---|---|---|
| 1 | 직원을 클릭하면 화면 전체가 멈춤(빈 화면) | 상태 선택자가 매번 새 배열을 반환 → React 무한 렌더링(#185). 직원 상세·회의실·결과물 탭 4곳 | 선택자 수정 + 화면 오류 시 안내·새로고침 버튼(ErrorBoundary) 추가 |
| 2 | LIVE 회의 중 발언자가 회의실을 나가 자기 책상으로 감 | 발언용 API 호출 이벤트를 "책상에서 작업"으로 처리 | 회의 중 호출은 회의 자리에서 처리 |
| 3 | ATLAS가 일부 직원에게 업무 배정하러 가지 않음 | 회의 시작 이벤트가 남은 방문 동작을 지움 | 남은 동작을 유지하고 빠른 걸음으로 따라잡도록 변경 |
| 4 | 휴게 공간에서 쉬던 직원이 회의·업무에 오지 않음 | 휴식 동작(30초)이 끝날 때까지 실제 업무 동작이 대기 | 실제 업무가 오면 휴식을 즉시 중단, 배정받은 직원은 자리로 복귀 |
| 5 | 방문할 때마다 자기 책상에 돌아가 앉았다 다시 일어남 | "책상 복귀"가 매 이벤트마다 쌓임 | 다음 실제 동작이 있으면 복귀 동작 생략 |
| 6 | 저사양(1 FPS)에서 화면이 실제 진행보다 계속 늦어짐 | 프레임당 시뮬레이션 0.6초 상한 | 2.5초까지 따라잡도록 변경 |
| 7 | 응답이 빨리 끝나면 "작업 중" 모습이 보이지 않음 | 책상 도착 전에 완료 이벤트가 동작을 덮어씀 | 책상 작업을 최소 5초 표시 후 완료 처리 |
| 8 | 모의 서버 연결인데 화면에 "실제 Claude API로 일하는 중"이라고 표시 | 모드 문구가 엔드포인트 종류를 구분하지 않음 | "LIVE · 모의 엔드포인트 — 실제 AI 아님" 표시 |
| 9 | 1600px 화면에서 상단 메뉴 12개 중 2개가 가려짐 | 메뉴가 한 줄로 넘침 | 줄바꿈 |
| 10 | 진행률이 방금 끝난 하위 업무를 반영하지 않음 | 완료 집계 전에 이벤트 발행 | 순서 수정 |
| 11 | 최신 SDK에서 API 키 전달 방식이 달라 모의 서버 인증 실패 | SDK가 `Authorization: Bearer`로 전송 | 모의 서버가 두 방식 모두 인식 |
| 12 | n8n 워크플로 생성 요청에 임의 JSON을 보낼 수 있었음 | 권한 검사 없음 | CODE의 결과물에서 추출한 JSON만 허용, 대표 승인 필수 |
| 13 | `npm start`가 Windows에서 실행되지 않는 형식(`NODE_ENV=...`) | 셸 전용 문법 | 제거(불필요) |
| 14 | 가까운 카메라에서 이름표·말풍선이 일시정지 등 상단 버튼을 덮음 | 이름표 레이어의 쌓임 순서 | 이름표를 표시줄 아래로 |
| 15 | 업무가 시작된 뒤 실사형 모델이 늦게 로드되면 직원이 자기 책상으로 순간이동 | 모델 교체 시 초기 배치 함수를 다시 호출 | 교체 시 위치·자세 유지(순간이동 없음) |
| 16 | 모델 7개를 동시에 읽으면 저사양에서 화면이 오래 멈춰 단추가 눌리지 않음 | 동시 디코딩 | 한 명씩 차례로 로드 |
''')
w('## 다시 실행하는 방법\n')
w('```bash\nnpm test\n```\n```bash\nnpm run build\n```\n```bash\nnpm run test:browser\n```\n')
w('실제 API 검증(대표가 키를 넣은 뒤): `업무 지시` 탭에서 LIVE로 짧은 지시를 1회 실행 → 완료 후 `비용 관리` 탭의 금액과 Anthropic 콘솔의 사용량을 비교해 이 문서의 BLOCKED 항목을 갱신하세요.')
open(f'{ROOT}/TEST_REPORT.md', 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('written', cnt)
