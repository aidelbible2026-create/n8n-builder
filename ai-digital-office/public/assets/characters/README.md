# 실사형 3D 캐릭터

이 폴더의 GLB 7개가 사무실에 등장하는 사람들입니다. 앱이 시작될 때 자동으로 읽습니다.

| 파일 | 인물 | 원본 (Microsoft Rocketbox, MIT) |
|---|---|---|
| `CEO.glb` | 대표이사 양일동 (남) | Business_Male_02 + 얼굴·의상 보정(회색 체크 정장) |
| `ATLAS.glb` | 총괄이사 (여) | Female_Adult_11 (동아시아인 얼굴형 원본 그대로) + 의상 보정(실버 니트 원피스·검정 벨트·검정 부츠) |
| `LUMI.glb` | 연구팀장 (여) | Female_Adult_08 + 얼굴·의상 보정(네이비 상의·아이보리 바지) |
| `PIXEL.glb` | 콘텐츠팀장 (여) | Female_Adult_05 + 얼굴·머리색·의상 보정(흰 재킷·차콜 셔츠·검정 바지) |
| `NOAH.glb` | 행정팀장 (남) | Male_Adult_07 + 얼굴·의상 보정(검정 재킷·검정 상의) |
| `CODE.glb` | 기술팀장 (남) | Male_Adult_06 + 얼굴·머리색·의상 보정 |
| `CHECK.glb` | 품질관리팀장 (남) | Business_Male_03 + 얼굴·머리색·의상 보정(검정 정장·민트 셔츠) |

외모(머리 모양·옷·분위기)는 대표가 준 참고 사진의 **스타일만** 따랐습니다. 실제 인물의 얼굴은 복제하지 않았습니다.

- 파일 이름(ATLAS.glb 등)은 **시스템 ID**입니다. 화면의 직원 이름은 *직원 관리* 탭에서 언제든 바꿀 수 있지만 파일 이름은 그대로 둡니다.
- 파일이 없거나 읽지 못한 인물은 코드로 만든 **임시 3D 모델(PROXY)** 로 표시되고 화면에 그렇게 표기됩니다.
- 다시 만들기: `tools/characters/build.sh <Microsoft-Rocketbox 저장소 경로>` (배역은 `tools/characters/cast.json`에서 변경).
- 품질 한계: 사진 텍스처 기반의 실사형(게임 품질)이며 초실사·한국인 스캔 모델은 아닙니다. 자세한 고지는 `ASSET_LICENSES.md`.

## 다른 캐릭터로 바꾸려면

같은 이름의 GLB로 덮어쓰면 됩니다. 조건:

- **GLB (glTF 2.0 binary)**, 스킨드 메시 + 뼈대 포함, T-pose 또는 A-pose (A-pose는 자동으로 T-pose로 보정)
- 뼈 이름: **Mixamo 표준**(`mixamorig:Hips`, `Spine`, `Spine2`, `Neck`, `Head`, `LeftArm`, `LeftForeArm`, `LeftHand`, `LeftUpLeg`, `LeftLeg`, `LeftFoot` …) 또는 **3ds Max Biped**(`Bip01 Pelvis` …).
  필수 뼈가 없으면 그 인물은 임시 모델로 되돌아갑니다(콘솔에 사유 출력).
- 애니메이션 클립은 필요 없습니다. 걷기·앉기·타이핑·말하기는 앱이 뼈를 직접 움직입니다.
- 권장: 캐릭터당 삼각형 5만 개 이하, 텍스처 2K 이하.

## 라이선스 주의 (중요)

- 이 폴더에 들어 있는 7개 파일은 **MIT 라이선스(© 2020 Microsoft, Microsoft Rocketbox Avatar Library)** 원본을 변환한 것이라 저장소에 포함해 배포할 수 있습니다. 고지문: `LICENSE-Rocketbox.txt`.
- Mixamo·Character Creator·MetaHuman 등에서 직접 받은 캐릭터는 **원본 재배포가 금지**되는 경우가 대부분입니다. 그런 파일로 교체했다면 공개 저장소에 올리지 마세요.
- 실존 인물(연예인 등)의 얼굴을 본뜬 캐릭터는 당사자 동의 없이 만들거나 공개하지 마세요(초상권).
- 유료 에셋 구매는 대표(사용자)가 직접 결정·결제합니다. 앱은 구매·결제를 수행하지 않습니다.
- 사용한 에셋은 프로젝트 루트의 `ASSET_LICENSES.md`에 기록해 두세요.

## 검증 상태

- 7개 GLB가 실제 앱에서 로드되어 앉기·서기·걷기 자세로 표시되는 것을 헤드리스 브라우저 화면 캡처로 확인했습니다(2026-12-03).
- 자동 테스트(`npm run test:browser`)의 전체 재실행 결과는 `TEST_REPORT.md`를 따릅니다.
