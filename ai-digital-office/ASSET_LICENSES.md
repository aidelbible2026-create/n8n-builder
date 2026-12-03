# ASSET_LICENSES — 에셋·라이브러리 출처와 라이선스

최종 갱신: 2026-12-03 · 유료 에셋 구매 내역: **없음** (구매는 반드시 대표 승인 후 대표가 직접 진행)

## 1. 3D 캐릭터

| 항목 | 현재 상태 | 출처 | 라이선스 |
|---|---|---|---|
| 대표 양일동 + AI 직원 6명 (ATLAS·LUMI·NOAH·CODE·PIXEL·CHECK) | **실사형 3D 모델(GLB) 7종 탑재** — `public/assets/characters/*.glb` | Microsoft Rocketbox Avatar Library (https://github.com/microsoft/Microsoft-Rocketbox) 의 성인 아바타를 변환·보정 | **MIT License** © 2020 Microsoft (사용·수정·재배포 허용, 저작권 고지 유지) |
| 임시 3D 모델(PROXY) | GLB를 읽지 못할 때만 쓰는 대체 모델 | 이 저장소의 코드로 생성 (`src/office3d/humanoid.ts`) | 저장소 코드와 동일 |

### 캐릭터별 원본 (변환 스크립트: `tools/characters/`, 배역표: `tools/characters/cast.json`)

| 캐릭터 | 몸·옷·머리 모양 원본 | 얼굴 피부 텍스처 원본 |
|---|---|---|
| 대표 양일동 | Business_Male_02 | Male_Adult_09 |
| ATLAS (총괄이사, 여) | Female_Adult_15 | Female_Adult_03 |
| LUMI (여) | Female_Adult_08 | Female_Adult_11 |
| PIXEL (여) | Female_Adult_05 | Female_Adult_11 + Female_Adult_03 (50:50) |
| NOAH (남) | Male_Adult_07 | Business_Male_02 + Male_Adult_09 (50:50) |
| CODE (남) | Male_Adult_06 | Male_Adult_10 + Male_Adult_09 (50:50) |
| CHECK (남) | Business_Male_03 | Business_Male_02 |

적용한 보정(텍스처만 수정, 메시·뼈대는 원본 그대로): 눈동자 짙은 갈색, 머리색 어둡게, 얼굴 피부 텍스처 혼합, 피부 잔주름 완화, 옷 색 바꾸기, 2048→1024~2048 px 축소·JPEG/PNG 변환.

### 정직한 고지

- 이 모델들은 **사진 텍스처를 쓴 실사형(2010년대 게임 품질, 캐릭터당 삼각형 약 8천 개)** 이며, 영화·MetaHuman 수준의 초실사는 아닙니다.
- Rocketbox에는 한국인 전용 얼굴이 없습니다. 동아시아인 얼굴 텍스처를 골라 입히고 눈·머리색을 보정해 **한국인 인상에 가깝게** 만든 것이며, 실제 한국인을 스캔한 모델이 아닙니다. 실존 인물을 본뜬 얼굴도 아닙니다.
- 대표가 보내 준 참고 사진 7장(대표 1, 여 3, 남 3)은 **머리 모양·옷·분위기를 정하는 데만** 썼습니다. 사진 속 인물이 누구인지 판별하지 않았고, 사진의 얼굴을 모델에 복제하지 않았으며, 사진은 외부 서비스로 보내거나 저장소에 넣지 않았습니다. 사진 속 본인의 초상 사용 동의가 확인되지 않은 얼굴을 그대로 본뜨는 것은 초상권 문제가 될 수 있어 하지 않습니다.
- Mixamo는 Adobe 계정 로그인이 필요하고 이 개발 환경에서 접속이 차단되어 사용하지 못했습니다.
- 유료 에셋·유료 AI 생성은 사용하지 않았습니다(사용 시 대표 승인 필요).
- 더 높은 품질의 캐릭터로 바꾸는 방법은 `public/assets/characters/README.md` 참고.

### 실사형 캐릭터 확보 후보 (대표 결정 필요)

| 후보 | 품질 | 비용 | 재배포 | 비고 |
|---|---|---|---|---|
| Reallusion Character Creator 4 + ActorCore | 매우 높음 | 유료 (소프트웨어 + 콘텐츠) | 원본 재배포 불가, 앱 내 사용 가능 | 한국인 얼굴·정장 프리셋 풍부 |
| Epic MetaHuman | 매우 높음 | 무료 | **Unreal Engine 외 사용 제한 — 웹(Three.js) 사용은 약관 확인 필요** | 약관 확인 전 사용 금지 |
| Ready Player Me | 중간 (반실사) | 무료(상업 조건 확인) | 약관 확인 | Mixamo 호환 본 |
| Mixamo 기본 캐릭터 | 중간 | 무료 (Adobe 계정) | 원본 재배포 불가 | 리깅 용도로 권장 |
| 외주 제작 / 스캔 | 최고 | 유료 | 계약에 따름 | 초상권 계약 필요 |

> 위 표의 라이선스 요약은 일반적으로 알려진 내용이며, **실제 사용 전에 각 서비스의 최신 약관을 직접 확인해야 합니다.**

## 2. 3D 사무실 환경

| 항목 | 출처 | 라이선스 |
|---|---|---|
| 사무실 구조·가구·모니터·식물·조명 | 코드로 생성 (`src/office3d/office.ts`, `layout.ts`) | 저장소 코드와 동일 |
| 대리석·쉐브론 원목·플루티드 월넛·러그·천장·스카이라인·벽 그림·로고·바닥 메달리온 | 코드로 생성한 캔버스 텍스처 (`src/office3d/textures.ts`) — 사진·외부 이미지·타인의 작품 미사용 | 저장소 코드와 동일 |
| 환경 조명(IBL) | Three.js `RoomEnvironment` (코드 생성) | MIT |
| 외부 3D 모델·HDRI·사진 | **사용하지 않음** | — |

- 사무실은 참고 이미지 없이, 대표의 지시("강남에 있는 가장 고급스러운 AI디지털미래교육연구소 사무실을 직접 만들어 달라")에 따라 **직접 디자인**했습니다.
  크림 대리석 바닥, 월넛 플루티드 벽, 황동 디테일, 네로 대리석 로고 월·회의 테이블·대표 책상, 코냑 가죽, 석양의 스카이라인.
  실제 건물·실제 사무실·특정 브랜드 가구를 본뜬 것이 아니며, 창밖 도시는 특정 건물을 재현하지 않은 가상의 스카이라인입니다.

## 3. 소프트웨어 라이브러리 (npm)

| 패키지 | 버전 | 라이선스 | 용도 |
|---|---|---|---|
| three | 0.187.0 | MIT | WebGL 3D 렌더링, GLTFLoader, CSS2DRenderer, 후처리 |
| react / react-dom | 19.3.1 | MIT | 대시보드 UI |
| zustand | 5.1.0 | MIT | 화면 상태 관리 |
| vite / @vitejs/plugin-react | 8.4.1 / 6.3.1 | MIT | 빌드 |
| express | 5.3.0 | MIT | 백엔드 HTTP·SSE |
| @anthropic-ai/sdk | 1.16.0 | Apache-2.0 | Claude API 호출 |
| tsx | 4.23.15 | MIT | TypeScript 실행 |
| typescript | 5.9.3 | Apache-2.0 | 타입 검사 |
| concurrently | 10.1.0 | MIT | 개발 서버 동시 실행 |

데이터 저장은 Node.js 내장 `node:sqlite`를 사용합니다(추가 설치 없음).

## 4. 글꼴·아이콘·소리

| 항목 | 출처 |
|---|---|
| 글꼴 | 시스템 글꼴만 사용 (Pretendard / Noto Sans KR / 맑은 고딕 순으로 탐색). 글꼴 파일 미포함 |
| 아이콘 | 유니코드 이모지. 아이콘 파일 미포함 |
| 음성 | 브라우저 내장 음성 합성(Web Speech API). 음성 파일·외부 TTS 미사용, 비용 없음 |
| 배경음·효과음 | 없음 |

## 5. 에셋을 추가할 때 기록 양식

| 추가일 | 파일 | 출처 URL | 라이선스 | 구매 금액 / 승인자 | 재배포 가능 여부 |
|---|---|---|---|---|---|
| (예) 2027-01-10 | public/assets/characters/ATLAS.glb | … | … | … / 대표 | 불가(로컬 전용) |
