# AI DIGITAL OFFICE — THE FUTURE OF WORK

**미래의 회사, AI 직원과 함께 일하다**

대표(사용자)가 업무를 지시하면 AI 직원 6명이 계획하고, 나누고, 회의하고, 만들고, 검증하고, 승인을 받는 과정을
**3D 사무실에서 실시간으로 보여 주는** 대학 강의 시연용 멀티 에이전트 프로그램입니다.
(동국대학교 교양 「AI 활용과 디지털 실무혁신」 · AI디지털미래교육연구소)

> **캐릭터가 움직이기 때문에 업무가 진행되는 것이 아니라, 실제 AI 업무가 진행되기 때문에 캐릭터가 움직입니다.**

![사무실 전체](docs/screenshots/01-overview-idle.jpg)

| LIVE 회의 (모의 엔드포인트) | 대표 승인 창 |
|---|---|
| ![회의](docs/screenshots/04-live-meeting.jpg) | ![승인](docs/screenshots/06-live-approval.jpg) |

> 스크린샷은 GPU가 없는 서버의 자동 테스트에서 찍은 것입니다. 사무실은 **강남 최고급 사옥 콘셉트(크림 대리석·월넛·황동·석양의 스카이라인)** 로 직접 디자인했고, 인물은 **실사형 3D 모델(Microsoft Rocketbox, MIT)** 입니다(아래 "현재 상태" 참고).

## 바로 시작하기 (API 키 없이, 0원)

준비: [Node.js 22.13 이상](https://nodejs.org)(LTS 설치), Chrome 또는 Edge

**파일 하나를 더블클릭하면 켜집니다.** 설치·화면 만들기·서버 시작·브라우저 열기를 알아서 합니다(처음 한 번만 1~3분, 인터넷 필요).

| 내 컴퓨터 | 실행 |
|---|---|
| 윈도우 | `START-WINDOWS.bat` 더블클릭 |
| 맥 | `START-MAC.command` 더블클릭 (처음에 경고가 뜨면 마우스 오른쪽 버튼 → 열기) |
| 리눅스·터미널 | `./start.sh` 또는 `npm run launch` |

브라우저가 열리면 상단 **강의 시연** → `DEMO A` 를 누르면 시연이 시작됩니다. 끌 때는 검은 창을 닫습니다.
포트 8787을 다른 프로그램이 쓰고 있으면 빈 포트(8788…)로 켜고 그 주소를 알려 줍니다. 이미 켜져 있으면 브라우저만 엽니다.

> 실행 파일은 `tools/launch.mjs` 하나를 부릅니다. 리눅스에서는 처음 설치부터 실행까지 확인했고, **윈도우·맥의 더블클릭 파일은 이 개발 환경(리눅스)에서 시험하지 못했습니다(NOT TESTED).** 안 되면 아래 수동 방법을 쓰세요.

<details><summary>수동으로 실행하기</summary>

```bash
npm install
```
```bash
npm run build
```
```bash
npm start
```
브라우저에서 **http://localhost:8787**
</details>

**사용 설명서(누구나 쉽게):** 프로그램 오른쪽 위 **📖 설명서** 또는 http://localhost:8787/manual.html — 켜는 법, 화면 읽는 법, 5분 체험, 말풍선 읽는 법, 안 될 때 해결법을 그림과 함께 설명합니다. (원본: `docs/manual/manual.src.html` → `python3 tools/build_manual.py`)

## 온라인에 올려 회원과 함께 쓰기 (무료 서버 + 로그인)

무료 서버 **Render** 에 올리면, 주소를 아는 회원이 **로그인해서** 들어와 사무실을 보고 DEMO·REPLAY를 직접 실행할 수 있습니다.
저장소 맨 위의 `render.yaml` 이 설정을 담고 있어서 Render에서 **New → Blueprint → 이 저장소 선택 → 대표 비밀번호·회원 코드 입력**만 하면 됩니다. → **[docs/DEPLOY_ONLINE.md](docs/DEPLOY_ONLINE.md)**

| 누가 | 로그인 | 할 수 있는 일 |
|---|---|---|
| 회원 | 이름 + 회원 코드 | 보기, DEMO·REPLAY 실행(자기 화면에서만), 결과물·기록 보기 |
| 대표 | 대표 비밀번호 | 전부(LIVE, 승인, 이름 변경, 기억·스킬 수정) |

- 비밀번호·코드는 Render의 환경변수 화면에만 입력합니다(저장소·채팅에 적지 않음). 공개 호스팅에서 비밀번호가 없으면 서버가 켜지지 않습니다.
- 무료 서버의 한계: 15분 쉬면 잠듦(깨는 데 약 1분) · **저장이 유지되지 않음**(다시 켜지면 LIVE 기록·기억·바꾼 이름 초기화) · 사무실은 하나.
- 검증: 로그인·권한은 자동 시험(I18·B11)으로 확인. **실제 Render 배포: 일부 확인** — 2026-12-03 대표가 Render Blueprint로 배포(무료 요금제) → **Live**. 밖에서 확인한 것: `/api/health` 200, 로그인 화면 표시(앱 파일은 내려가지 않음), 로그인 전 API·설명서·모델 파일 401, 틀린 회원 코드 거부, 보안 헤더. 실제 비밀번호로 로그인한 뒤의 화면, 잠들었다 깨는 시간, 동시 접속은 NOT TESTED.

## 사무실에서 바로 일 시키기 — 대표 지시 창

사무실 화면 아래(실시간 업무 로그 밑)에 **대표 지시 창**이 항상 있습니다. 시킬 일을 적고 Enter 를 누르면 됩니다.

| 왼쪽 표시 | 뜻 | 적으면 일어나는 일 |
|---|---|---|
| `LIVE 실제 AI` | 서버에 Claude API 키가 있음 | 확인 줄에서 **[▶ 시작]** 을 눌러야 시작(비용 발생). 업무가 진행 중이면 적은 내용이 **추가 지시**로 바로 전달 |
| `DEMO 예시` | 키가 없거나 서버가 꺼짐 | 미리 준비된 예시 흐름만 진행 — **실제 AI 작업 아님** |
| `모의 서버` | 시험용 가짜 서버에 연결됨 | LIVE처럼 움직이지만 실제 AI 아님 |

대표 아바타는 할 일이 없으면 사무실을 **걸어 다니며** 직원과 인사·가위바위보·커피 타임을 합니다(`🚶 산책`으로 끔). 이때의 말풍선은 정해 둔 인사말이고 **"잡담"** 으로 표시되며, 업무 기록·비용에는 아무것도 남지 않습니다. 지시·보고·승인이 생기면 대표는 걸어서 자리로 돌아옵니다.

## 세 가지 모드

| 모드 | 무엇인가 | 비용 | 필요한 것 |
|---|---|---|---|
| **DEMO** | 미리 작성한 시뮬레이션 (브라우저 안에서만 동작) | 0원 | 없음 |
| **LIVE** | 실제 Claude API로 AI 직원이 일함 | 1회 약 $0.3~0.8 (추정) | API 키, 인터넷 |
| **REPLAY** | 과거 LIVE 실행 기록을 다시 재생 | 0원 | 저장된 LIVE 기록 |

화면 상단에 항상 지금 모드가 표시됩니다. DEMO 결과물에는 "DEMO" 표시가 붙고, 토큰·비용 숫자를 만들어 내지 않습니다.
서버가 실제 Anthropic 주소가 아닌 곳(테스트용 모의 서버 등)에 연결돼 있으면 LIVE 표시가 **"LIVE · 모의 엔드포인트 — 실제 Claude(AI) 응답이 아닙니다"** 로 바뀝니다.

LIVE를 켜려면 `.env.example`을 `.env`로 복사해 `ANTHROPIC_API_KEY`를 넣고 서버를 다시 시작하세요 → [docs/API_MCP_GUIDE.md](docs/API_MCP_GUIDE.md)

## AI 직원 6명

| | 직책 | 역할 | AI 개념 |
|---|---|---|---|
| **ATLAS** (여) | 총괄이사 | 목표 정의, 업무 분해·배정, 통합, 대표 보고 | Planning · Orchestration |
| **LUMI** (여) | 연구팀장 | 자료 조사(웹 검색), 출처 정리 | Research · Grounding |
| **NOAH** (남) | 행정팀장 | 기획서·공문·회의록·이메일 초안 | Document Automation |
| **CODE** (남) | 기술팀장 | 자동화·n8n 워크플로 설계 | Execution · Workflow |
| **PIXEL** (여) | 콘텐츠팀장 | 포스터·PPT·쇼츠 기획 | Multimodal · Creative |
| **CHECK** (남) | 품질관리팀장 | 결과물 검증, 수정 요청 | Evaluation · Reflection |

**이름은 언제든 바꿀 수 있습니다.** 상단 **직원 관리** 탭에서 각 직원 카드의 *이름* 칸에 새 이름을 쓰고 **이름 저장**을 누르면 3D 이름표·책상 명패·모니터·로그·회의 화면에 바로 반영됩니다(업무 진행 중에도 가능, **기본 이름으로** 단추로 복원). 위 표의 ATLAS·LUMI 등은 시스템 ID로, 기록을 잇는 열쇠라서 바뀌지 않습니다.

업무 흐름: 지시 → 계획 → 배정 → (회의) → 실행(병렬/순차) → 검증 → 수정 → 통합 → **대표 승인** → 보관. 자세히: [AGENTS.md](AGENTS.md)

**직원끼리 말풍선으로 대화합니다.** 업무가 진행되면 "누가 → 누구에게"가 적힌 말풍선이 뜨고 두 사람 사이에 점선이 이어집니다(예: `ATLAS → LUMI님께` "LUMI님, 「AI 교육 수요 및 사례 조사」 맡아 주세요." → `LUMI → ATLAS님께` "네, 자료부터 조사하겠습니다."). 말풍선 속 **업무 이름·수정 요청 내용·회의 발언·대표 의견은 실제 이벤트 값 그대로**이고, "맡아 주세요" 같은 인사말은 화면용 정형 문구입니다(AI가 생성한 글이 아님). 끄고 켜기: 진행 버튼의 **💬 말풍선**. 일시정지하면 말풍선이 사라지지 않습니다.

![말풍선 대화](docs/screenshots/13-speech-bubbles.jpg)

## 현재 상태 — 되는 것과 안 되는 것 (정직한 요약)

| 구분 | 내용 |
|---|---|
| ✅ 동작·자동 검증됨 | 직원 사이 말풍선 대화(업무 이벤트 기반) · 한 번에 실행(리눅스) · 사용 설명서 · 온라인 공개 모드의 로그인·권한(대표/회원) · DEMO 전 과정 · LIVE 파이프라인(**모의 Claude 서버 대상**) · REPLAY · 이벤트 기반 캐릭터 이동(걷기·앉기·타이핑·회의·방문), 순간이동·벽 통과 0 · 대시보드(메뉴 12, 직원 패널, 미니맵, 로그, 사용량) · 대표 통제(추가 지시·일시정지·재개·중단·담당자 변경·승인/반려) · 예산 초과 시 사전 승인 · 메모리 · 스킬(SKILL.md 가져오기/내보내기) · 교육 모드·SDAIL·인트로/아웃트로 |
| ⚠️ 구현했지만 **실제 환경에서 검증하지 못함** | **실제 Anthropic API 키로의 LIVE 실행**(이 개발 환경에 키가 없음) · 실제 GPU에서의 FPS · Render 배포본에 실제 로그인한 뒤의 화면·잠들기/깨기 · 윈도우·맥 더블클릭 실행 파일 · n8n/Notion/Webhook 실제 전송 · 실사형 GLB 캐릭터 교체 · 브라우저 음성(TTS) |
| ⚠️ 부분 충족 | **실사형 3D 캐릭터** — 대표 양일동 + 직원 6명을 실사형 GLB(Microsoft Rocketbox, MIT)로 탑재. 사진 텍스처 기반의 **게임 품질 실사형**이며 초실사·한국인 스캔 모델은 아님. 외모는 대표가 준 참고 사진의 스타일(머리·옷·분위기)만 반영하고 실제 인물 얼굴은 복제하지 않음: [ASSET_LICENSES.md](ASSET_LICENSES.md) · **사무실** — 참고 이미지 없이 "강남 최고급 사무실"로 직접 디자인(모든 재질은 코드로 생성, 사진·외부 모델 미사용) |
| ⬜ 미구현 (화면에 "미설정/수동"으로 표시) | Gemini 모델, MCP 직접 연동, Calendar·Drive·Vrew 자동 연동(ChatGPT·Gmail 초안·Sheets·Higgsfield 영상은 **실무 스튜디오**에서 연결 허브를 거쳐 사용 — 앱 흐름은 모의 서비스로 검증. 실제 허브는 게시되어 인증·`ping`·영상 견적·크레딧 상한 차단까지만 실제로 확인(크레딧 0), **실제 영상 생성·노션·시트·지메일 초안·ChatGPT 호출은 NOT TESTED** / Suno 는 공개 API 가 없어 대표가 직접 제작), 회원별 개인 계정(지금은 공용 회원 코드) |

인수 테스트 01~20의 항목별 판정(PASS / FAIL / NOT TESTED / BLOCKED): **[TEST_REPORT.md](TEST_REPORT.md)** · 진행 기록: [PROJECT_STATUS.md](PROJECT_STATUS.md)

## 테스트

```bash
npm test
```
단위 + 통합 테스트 36종(모의 Claude 서버 + 실무 스튜디오용 모의 연결 허브·모의 n8n). API 키·비용 불필요, 약 15초.

```bash
npm run test:browser
```
실제 Chromium으로 DEMO / LIVE(모의) / REPLAY / 실무 스튜디오(모의) / 대표 지시 창·대표 산책을 화면 조작으로 끝까지 진행하고 캐릭터 움직임·미니맵·카메라 추적을 수치로 검사(13종). `npm run build`와 Playwright 필요. GPU가 없으면 약 30분.

## 비용

| 항목 | 비용 |
|---|---|
| 프로그램 자체, DEMO, REPLAY | 0원 |
| LIVE 1회 (하위 업무 4~5개 기준) | 약 $0.3~0.8 ≈ 400~1,100원 (**추정**, 실제 값은 실행 후 화면에 표시) |
| 한 학기 (주 1회 LIVE + 연습) | 약 1.5만~5만 원 (추정) |
| 실사형 캐릭터 | 무료~유료 (선택에 따라 다름, 대표 결정 필요) |

호출 전에 업무·일·월 예산을 검사하고, 초과가 예상되면 대표 승인을 먼저 받습니다. 모든 비용 표시는 "실제 토큰 수 × 공개 단가"로 계산한 추정치입니다.

## 보안 요약

- API 키는 서버의 `.env`에만 둡니다. 화면·로그·결과물·저장소에 나타나지 않습니다(자동 테스트로 확인).
- 외부 발송·게시, 예산 초과, 최종 확정은 **대표 승인 뒤에만** 실행됩니다. 이메일 발송·결제·파일 삭제 기능은 아예 없습니다.
- 내 PC에서 켤 때는 로그인이 없습니다. **그 상태로는 외부에 공개하지 마세요.** 인터넷에 올릴 때는 `ADMIN_PASSWORD` 를 설정해 로그인을 켭니다(공개 호스팅에서는 비밀번호가 없으면 서버가 켜지지 않습니다) → [docs/DEPLOY_ONLINE.md](docs/DEPLOY_ONLINE.md)
- 강의에는 가상의 교육용 데이터만 사용하세요. → [SECURITY.md](SECURITY.md)

## 문서

| 문서 | 내용 |
|---|---|
| [LECTURE_DEMO.md](LECTURE_DEMO.md) | 강의 시연 순서·대본·비상 절차 |
| **사용 설명서** (`public/manual.html`, 프로그램의 📖 설명서) | 누구나 쉽게 보는 그림 설명서 — 켜는 법부터 문제 해결까지 |
| [docs/INSTRUCTOR_MANUAL.md](docs/INSTRUCTOR_MANUAL.md) | 교수자용 사용 매뉴얼 |
| [docs/STUDENT_GUIDE.md](docs/STUDENT_GUIDE.md) | 학생용 개념 설명 자료·활동지 |
| [docs/API_MCP_GUIDE.md](docs/API_MCP_GUIDE.md) | API 키, n8n·Notion·Webhook, MCP 연결 |
| [docs/DEPLOY_ONLINE.md](docs/DEPLOY_ONLINE.md) | **온라인에 올리기** — 무료 서버(Render) + 회원 로그인, 버튼 순서대로 |
| [AGENTS.md](AGENTS.md) · [SKILLS.md](SKILLS.md) | AI 직원 정의 · 스킬 시스템 |
| [ARCHITECTURE.md](ARCHITECTURE.md) · [EVENT_SCHEMA.md](EVENT_SCHEMA.md) | 구조 · 이벤트 규격 |
| [SECURITY.md](SECURITY.md) · [ASSET_LICENSES.md](ASSET_LICENSES.md) | 보안·승인 원칙 · 에셋 출처 |
| [TEST_REPORT.md](TEST_REPORT.md) · [PROJECT_STATUS.md](PROJECT_STATUS.md) · [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) | 테스트 결과 · 현재 상태 · 계획 |
| [CLAUDE.md](CLAUDE.md) | 이 프로젝트를 이어서 개발하는 AI 코딩 도우미용 안내 |

## 개발

```bash
npm run dev
```
서버(8787)와 Vite 개발 서버(5173)가 함께 뜹니다 → http://localhost:5173

기술: Three.js · React · Vite · zustand / Node.js · Express · SQLite(`node:sqlite`) · Anthropic TypeScript SDK

## HOMO ARCHITECTUS

> AI 시대의 경쟁력은 AI를 얼마나 많이 사용하는가에 있지 않다.
> AI에게 어떤 역할을 부여하고, 어떻게 협업하도록 설계하며, 어떤 가치를 만들어 내는가에 있다.
>
> **AI를 쓰는 사람을 넘어, AI를 설계하는 사람으로.**
