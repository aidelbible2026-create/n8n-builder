# CLAUDE.md — 이 프로젝트에서 작업하는 AI 코딩 도우미를 위한 안내

AI DIGITAL OFFICE — 대학 강의 시연용 3D 멀티 에이전트 사무실. 한국어 UI. 사용자는 비개발자(교수자)이므로 설명은 쉬운 한국어로.

## 절대 원칙 (어기면 안 됨)

1. **업무가 캐릭터를 움직인다.** 3D 쪽(`src/office3d/director.ts`)에서 업무 이벤트를 만들어 내지 말 것. 이벤트는 `server/engine.ts`(LIVE)·`shared/demoRunner.ts`(DEMO)·저장 기록(REPLAY)에서만 나온다. 업무가 아닌 움직임은 두 가지뿐이고 둘 다 "업무 아님"이 분명해야 한다: ① 일 없는 직원의 휴게 공간 휴식 ② **대표 산책**(아래 "대표 산책" 항목 — 이벤트 0건, 말풍선은 "잡담" 표시).
2. **가짜를 진짜처럼 보이게 하지 말 것.** DEMO/REPLAY/모의 엔드포인트/임시 모델/추정 비용/미연결 서비스는 항상 그렇게 표시한다. 진행률은 완료된 하위 업무 수로만 계산한다.
3. **테스트하지 않은 것을 PASS라고 쓰지 말 것.** `TEST_REPORT.md`는 PASS / FAIL / NOT TESTED / BLOCKED 로 구분한다.
4. **비밀값은 서버 `.env`에만.** 프론트엔드·로그·이벤트·결과물·저장소·문서에 키를 넣지 않는다. `.env`와 `data/`는 커밋 금지.
5. **외부 작업·결제·삭제는 대표 승인 뒤에만.** 새 외부 연동을 추가하면 반드시 `/api/external-actions` → 승인 → 실행 경로(일반 LIVE) 또는 실무 스튜디오의 승인(`studio_start` → `studio_action`) 뒤에서만 호출한다. 승인 전에 AI·외부 호출을 하는 코드를 넣지 말 것(I19~I25가 확인). 유료 에셋·유료 API 대량 사용은 사용자에게 먼저 물어본다.
6. **순간이동·미끄러짐·벽 통과 금지.** 캐릭터 위치는 `Character`의 걷기 단계에서만 바꾼다(`placeAt`은 초기 배치·모델 교체 전용).
7. **비공개 추론을 표시·저장하지 말 것.** 화면에는 계획·이벤트·도구 호출·결과만.
8. 강의 시연 데이터는 가상의 교육용 데이터만. 실제 학생 개인정보 금지.

## 명령어

```bash
npm install            # 최초 1회
npm run dev            # 개발: 서버(8787) + Vite(5173, /api 프록시)
npm run build          # 타입 검사 + 프런트 빌드(dist)
npm start              # 운영: 서버가 dist까지 제공 → http://localhost:8787
npm run launch         # 한 번에: 설치·빌드가 필요하면 하고, 서버를 켜고, 브라우저를 연다 (= 실행 파일 더블클릭)
npm run typecheck
npm test               # 단위 + 통합(모의 Claude 서버). API 키·비용 불필요. 약 15초
npm run test:browser   # 실제 Chromium으로 DEMO/LIVE(모의)/REPLAY. build 먼저. Playwright 필요. 13종, 약 35분(GPU 없을 때). 일부만: `npx tsx tests/browser-tests.ts B01,B03`
npm run mock-claude    # 모의 Claude 서버만 실행(127.0.0.1:8799)
```

Node 22.13 이상 필요(`node:sqlite`). 소스 변경 후 운영 서버로 확인하려면 `npm run build` 후 서버 재시작.

## 폴더

```
shared/      서버·브라우저 공용: types(이벤트 규격), agents(직원 정의), scenarios, demoRunner, education(개념 카드·SDAIL)
server/      index(REST·SSE) auth(로그인·역할) engine(LiveRun 파이프라인) llm(Claude 호출) db memory skills connectors pricing config
             studio(실무 스튜디오: StudioRun) hub(연결 허브 호출) n8nFlow(n8n 정적 점검·저장·시험 실행)
src/office3d layout(좌표 원본) office textures nav humanoid pose character director world
src/state    store(zustand) engine(이벤트 허브: LIVE/DEMO/REPLAY)
src/components  TopBar OfficeView RightPanel BottomBar ApprovalModal StoryOverlay tabs/*
tests/       run-all.ts  browser-tests.ts  mock-claude-server.ts  nav-soak.browser.js
docs/        API_MCP_GUIDE  STUDENT_GUIDE  INSTRUCTOR_MANUAL  DEPLOY_ONLINE  manual/(설명서 원본)  screenshots/
data/        (실행 시 생성, git 제외) office.db + artifacts/
```

## 작업 요령

- 이벤트 종류를 추가하면: `shared/types.ts` → 발행(`server/engine.ts`, 필요하면 `shared/demoRunner.ts`) → `src/state/store.ts`의 `apply` → `src/office3d/director.ts`의 `handle` → `src/ui.ts`의 `EVENT_LABEL_KO` → `EVENT_SCHEMA.md` → 테스트.
- 사무실 배치를 바꾸면 `src/office3d/layout.ts`만 고친다(벽·가구·좌석·문). `office.ts`와 `nav.ts`가 이 좌표를 읽는다. 바꾼 뒤 `npm test`(U01)와 `npm run test:browser`(B06)로 길찾기를 확인.
- Claude API 호출 형태를 바꿀 때는 기억에 의존하지 말고 최신 공식 문서를 확인한다(모델 ID, `output_config`, 웹 검색 도구 버전, 베타 헤더는 자주 바뀜). 호출은 `server/llm.ts` 한 곳에만 있다. 요금표는 `server/pricing.ts`(기준일 표기).
- 브라우저 디버깅용 전역: `window.__world`, `__director`, `__engine`, `__store`, `__layout`. `__director.debugQueues()`, `__director.debugTrace('ATLAS')`(이벤트→동작 추적), `__world.simulate(초)`.
- 캐릭터가 엉뚱하게 움직이면 추측하지 말고 `DEBUG_TRACE=1 npx tsx tests/browser-tests.ts B01,B03` 으로 추적 로그부터 본다. 모의 서버는 실제 API보다 훨씬 빨리 응답하므로 B03은 지연 4초로 맞춰 둔다.
- GPU 없는 환경의 헤드리스 Chromium은 `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`가 필요하고 1~6 FPS로 매우 느리다. 시뮬레이션은 고정 간격이라 결과는 같다.
- 이 개발 컨테이너처럼 셸에 `ANTHROPIC_BASE_URL`이 이미 설정된 환경에서는 앱이 "모의 엔드포인트"로 판단한다(실제 API 주소가 아니면 모두 모의로 표시).

## 현재 상태 요약 (자세한 내용은 PROJECT_STATUS.md)

- 동작·검증됨: DEMO 전 과정, LIVE 파이프라인(모의 Claude 서버 대상), REPLAY, 대표 통제·승인, 메모리, 스킬, 비용 집계, 길찾기.
- 실무 스튜디오(`server/studio.ts`, `shared/studio.ts`, `src/components/tabs/StudioTab.tsx`): 영상·실제 사례 업무·n8n 워크플로·음원. 새 이벤트 종류 없음(3D 연출 불변). 외부 계정은 n8n "AI DIGITAL OFFICE 연결 허브"(웹훅, 헤더 `x-hub-secret`)가 갖고 서버는 `HUB_URL`·`HUB_SECRET`만 안다. 계약은 `server/hub.ts` 머리말 — 허브 워크플로를 바꾸면 이 계약과 `tests/mock-services.ts`를 함께 맞출 것. 자동 시험은 모의 서비스 대상(U09·U10·I19~I25·B12). 허브 워크플로는 2026-12-03 **게시됨**(Header Auth) — 실제로 확인한 것은 인증 거부·`ping`·영상 견적·잔액·크레딧 상한 차단·상태 조회뿐(크레딧 0 사용). **실제 영상 생성·노션·시트·지메일 초안·ChatGPT 호출, 앱에서의 n8n 저장·실행은 NOT TESTED**(TEST_REPORT.md 표 참고). 웹훅 노드에 `ignoreBots` 옵션을 켜지 말 것(서버 간 호출이 403으로 막힘).
- Render 배포본은 `ANTHROPIC_API_KEY`가 없어 LIVE가 꺼져 있다. 키·허브 값은 대표가 Render Environment 화면에 직접 넣는다(채팅으로 받지 말 것). 안내: 환경설정 탭, `docs/DEPLOY_ONLINE.md` 7절.
- 검증 안 됨: **실제 Anthropic API 키로의 LIVE 실행**, 실제 GPU에서의 FPS·화질, n8n·Notion·Webhook 실제 전송.
- 캐릭터: Microsoft Rocketbox(MIT) 기반 실사형 GLB 7종(대표 양일동 + 직원 6명) 탑재. 배역·보정은 `tools/characters/`. 초실사·한국인 스캔 모델은 아님(ASSET_LICENSES.md).
- 캐릭터 외모는 대표가 준 참고 사진의 스타일(머리·옷·분위기)만 반영. 실제 인물 얼굴은 복제하지 않음. ATLAS는 총괄이사(여) — 동아시아인 얼굴형 원본(Female_Adult_11) 사용.
- 직원 이름: 대표가 **직원 관리** 탭에서 언제든 변경. `AGENTS[id].name`이 표시 이름이고 ID(ATLAS…)는 절대 바꾸지 않는다. 화면에 ID를 직접 찍지 말고 `agentLabel(id)`·`withAgentNames(text)`(`shared/agents.ts`)를 쓴다. 저장: 서버 `settings` 테이블 + 브라우저 localStorage(`src/state/names.ts`). 이름 변경은 업무 이벤트가 아니다(3D는 표시만 갱신).
- 말풍선 대화: 직원 사이 말풍선은 `shared/dialogue.ts`의 `dialogueFor(event)`가 **업무 이벤트에서만** 만든다(요청 → 대답 순서로 예약. 3배속 이상에서는 두 말풍선이 화면에 잠깐 함께 보일 수 있음). 내용(업무 제목·지적·대표 의견)은 이벤트 값 그대로, 인사말만 정형 문구 — 새 문구를 넣을 때 이 구분을 지키고 문서(EVENT_SCHEMA.md 4절 7)에 적는다. 표시는 `World.say(speaker, text, seconds, to)`(머리말 "누가 → 누구님께", 점선 연결, 겹침·화면 밖 방지, 일시정지 중 유지, `bubbleLog`/`bubbleState()`는 시험용). 3D 쪽에서 말을 지어내지 말 것(예외는 아래 대표 산책의 정형 문구뿐).
- 대표 산책(`director.ts`의 `tickCeo` 일대): 대표 아바타가 할 일이 없을 때 사무실을 걸어 다니며 직원 자리에 들러 인사·가위바위보, 일 없는 직원과 휴게 공간 커피 타임. **규칙**: ① 이벤트를 만들지 않고 저장·API 호출도 없다 ② 말풍선은 `shared/dialogue.ts`의 `STROLL_CHAT`(정형 문구)만 쓰고 `chat: true` → 화면에 "잡담" 표시(`World.say(..., 'chat')`) ③ 일하는 직원은 방해하지 않는다(한마디만, 직원 상태·동작 불변). 대화·커피는 상태가 `idle`/`done`이고 대기열이 빈 직원만, 커피는 실행 중(`runActive`)에는 안 함 ④ 지시·보고·승인·추가 지시가 생기거나 승인 대기 중이면 `ceoHome()`으로 **걸어서** 자리로 복귀(업무 말풍선은 대표가 앉을 때까지 최대 4~6초만 기다림) ⑤ `ceoStroll` 스위치(🚶 산책)·일시정지·대표 시점 카메라에서는 쉼. 새 문구는 `STROLL_CHAT`에만 추가하고 EVENT_SCHEMA.md 4절 8에 적는다(U08·B13이 확인).
- 대표 지시 창(`src/components/CommandDock.tsx`, 아래 로그 패널 안): LIVE 진행 중 → 즉시 추가 지시(`/api/runs/:id/directive`) / 실행 없음+LIVE 가능 → **확인 줄에서 [▶ 시작]을 눌러야** `POST /api/runs`(확인 전 호출 0 — B13) / LIVE 불가 → "DEMO 예시"로 표시하고 자유 지시 DEMO만 시작. 확인 단계를 없애지 말 것.
- 속도(0.5×~4×)는 모든 모드에서 켜져 있다. LIVE에서는 화면이 서버에 알리고(`control` `action:'speed'`) 서버의 연출 간격 `pace()`만 줄인다 — 실제 API 호출과 바깥 서비스 확인 주기(`pace(ms, true)`)는 줄이지 말 것. 걷는 속도는 최대 3배.
- 카메라: `추적`·`클로즈업`은 항상 눌린다(선택 없으면 가장 바쁜 직원, 없으면 ATLAS를 선택). `대표 추적`(`ceo_follow`)은 대표를 따라간다.
- 실행 파일: `START-WINDOWS.bat`·`START-MAC.command`·`start.sh` → `tools/launch.mjs`(Node 내장 기능만 사용: 버전 확인 → 필요 시 `npm install` → 소스가 `dist`보다 새로우면 빌드 → 서버 → 브라우저). `.bat`은 CRLF(`.gitattributes`).
- 온라인 공개 모드: `ADMIN_PASSWORD` 가 있으면 `server/auth.ts`의 `guard`가 모든 경로를 막는다(로그인 전: 로그인 페이지·401). 역할은 대표(`admin`, 전부)와 회원(`member`, GET만 — `/api/audit`·커넥터 새로 확인 제외; `MEMBER_CAN_LIVE=1`이면 `POST /api/runs`만 추가). 세션은 서명 쿠키(디스크 불필요). **새 API를 추가할 때 서버 상태를 바꾸는 것은 GET으로 만들지 말 것**(회원에게 열린다). 배포 설정은 저장소 맨 위 `render.yaml`, 안내는 `docs/DEPLOY_ONLINE.md`. 시험: I18(API)·B11(브라우저). Render 배포본은 Live·로그인 화면·로그인 전 차단까지 확인(로그인 뒤 화면·잠들기/깨기는 NOT TESTED). 푸시 후 자동 재배포는 확인되지 않았다(2026-12-03 푸시 뒤 몇 분간 새 배포 없음) — 새 버전은 Render 대시보드의 Manual Deploy로 반영.
- 사용 설명서: 원본 `docs/manual/manual.src.html` → `python3 tools/build_manual.py` → `public/manual.html` + `public/manual-img/`(자동 시험 스크린샷을 줄인 것). 화면이 바뀌면 스크린샷을 다시 찍고 이 스크립트를 다시 실행.
- 사무실: 강남 최고급 사옥 콘셉트로 직접 디자인(대리석·월넛·황동·석양 스카이라인). 재질은 전부 `textures.ts`의 코드 생성. 천장은 아래에서만 보이게(위에서 내려다보는 카메라용) 만든 것이니 양면으로 바꾸지 말 것.

## 커밋

- 개발 브랜치에서만 작업. `.env`, `data/`, `dist/`는 커밋하지 않는다. GLB는 `.gitignore`에 허용된 MIT 번들 7종만 커밋(재배포 불가 에셋은 커밋 금지).
- 문서의 상태 표기는 실제 실행 결과와 일치시킨다. 실행하지 않은 테스트 결과를 적지 않는다.
