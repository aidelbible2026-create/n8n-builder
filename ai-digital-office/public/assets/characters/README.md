# 실사형 3D 캐릭터 넣는 곳

이 폴더에 아래 이름의 GLB 파일을 넣으면, 앱이 시작될 때 자동으로 **임시 3D 모델(PROXY)** 대신 사용합니다.
(환경설정 탭 → "실사형 모델 다시 불러오기" 버튼으로도 다시 읽습니다.)

| 파일 이름 | 직원 | 권장 외형 |
|---|---|---|
| `ATLAS.glb` | 총괄실장 (남) | 30대 중·후반, 정장 |
| `LUMI.glb` | 연구팀장 (여) | 30대 초반, 비즈니스 캐주얼 |
| `NOAH.glb` | 행정팀장 (남) | 30대 중반, 셔츠·슬랙스 |
| `CODE.glb` | 기술팀장 (남) | 30대 초반, 스마트 캐주얼 |
| `PIXEL.glb` | 콘텐츠팀장 (여) | 20대 후반~30대 초반 |
| `CHECK.glb` | 품질관리팀장 (여) | 30대 중·후반, 정장 |

일부만 넣어도 됩니다. 없는 직원은 임시 모델로 표시되고, 이름표에 "임시 모델"이라고 계속 표시됩니다.

## 파일 조건

- 형식: **GLB (glTF 2.0 binary)**, 스킨드 메시 + 본(skeleton) 포함, T-pose 또는 A-pose
- 본 이름: **Mixamo 표준** (`mixamorig:Hips`, `Spine`, `Spine1`, `Spine2`, `Neck`, `Head`,
  `LeftShoulder`, `LeftArm`, `LeftForeArm`, `LeftHand`, `LeftUpLeg`, `LeftLeg`, `LeftFoot`, 오른쪽 동일).
  `mixamorig:` 접두어는 있어도 없어도 됩니다. 필수 본이 하나라도 없으면 그 직원은 임시 모델로 되돌아갑니다(콘솔에 사유 출력).
- 정면이 +Z, 위가 +Y. 키는 자동으로 직원 설정 키에 맞춰집니다.
- 애니메이션 클립은 **필요 없습니다.** 걷기·앉기·타이핑·말하기 등은 앱의 절차적 애니메이션 시스템이 본을 직접 움직입니다.
- 얼굴에 `jawOpen` / `mouthOpen` / `viseme_aa` 모프 타깃이 있으면 말할 때 입이 움직입니다(없어도 동작).
- 권장: 캐릭터당 삼각형 5만 개 이하, 텍스처 2K 이하 (강의실 노트북 성능 고려).

## 만드는 방법 (예)

1. **Reallusion Character Creator / ActorCore**, **MetaHuman → Blender**, **Daz → Blender**, **Ready Player Me** 등에서 사실적인 한국인 직장인 캐릭터 제작
2. Mixamo(https://www.mixamo.com)에 FBX 업로드 → 자동 리깅 → "T-pose, With Skin"으로 다운로드
3. Blender에서 FBX 가져오기 → glTF 2.0(.glb)로 내보내기 → 위 이름으로 이 폴더에 저장

## 라이선스 주의 (중요)

- 이 저장소에는 **캐릭터 GLB 파일이 포함되어 있지 않습니다.** `.gitignore`가 `*.glb`, `*.gltf`를 제외합니다.
- Mixamo·Character Creator·MetaHuman 등의 캐릭터는 **원본 파일 재배포가 금지**되는 경우가 대부분입니다.
  직접 받은 파일을 본인 PC의 이 폴더에만 두고, 공개 저장소에 올리지 마세요.
- 유료 에셋 구매는 대표(사용자)가 직접 결정·결제합니다. 앱은 구매·결제를 수행하지 않습니다.
- 사용한 에셋은 프로젝트 루트의 `ASSET_LICENSES.md`에 기록해 두세요.

## 검증 상태

GLB 교체 경로(본 매핑·키 정규화·그림자·선택)는 **코드로 구현되어 있으나, 이 저장소의 개발 환경에는 사용 가능한 라이선스의
실사형 캐릭터 파일이 없어 실제 GLB로는 테스트하지 못했습니다(TEST_REPORT.md: NOT TESTED).**
처음 넣은 모델에서 팔·다리 각도가 어색하면 리그의 기본 자세(rest pose) 차이 때문이므로 `src/office3d/humanoid.ts`의
`loadGlbHumanoid`에서 본 축 보정이 필요할 수 있습니다.
