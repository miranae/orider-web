# 임베드 활동 분석 출시 대응

대상은 앱 활동 상세에서 여는 K22 분석 표면입니다. 웹 Hosting 반영 시각과 응답 버전을 확인한 뒤 앱 단계 출시를 시작합니다. 앱 후보 빌드와 실기기 확인은 [앱 #4203](https://github.com/miranae/orider-g1-app/issues/4203) 및 [앱 #4228](https://github.com/miranae/orider-g1-app/issues/4228)에 기록합니다.

## 분석 표면을 닫고 다시 여는 법

1. 새 웹 판이 원인이면 아래 Hosting 되돌림 절차를 사용합니다. 분석 표면 오류율이 3%를 넘거나 준비 시간 p75가 3초를 넘으면 웹에서 표면을 내립니다. 직전 웹 판으로 복구할 수 없는 분석 오류라면 웹 핫픽스를 적용합니다.
2. 핫픽스에서는 [ActivityAnalysisSurface](../../src/embedded/surfaces/ActivityAnalysisSurface.tsx)의 기본 내보내기인 `ActivityAnalysisSurface` 몸체 한 곳을 다음처럼 교체합니다. 기존 분석 진입과 데이터 읽기는 이 함수 아래에서 시작합니다.

   ```tsx
   export default function ActivityAnalysisSurface(props: ActivityAnalysisSurfaceProps) {
     const { user } = useAuth();
     const { retryKey, onError } = props;
     const closed = true;
     useEffect(() => {
       if (closed) onError("streams_load_failed");
     }, [closed, onError, retryKey]);
     return closed ? null : <ActivityAnalysisEntry key={`${user?.uid ?? "guest"}:${props.activityId}`} {...props} />;
   }
   ```

3. 빌드와 배포 후 호스트에서 `surface.error`의 코드가 `streams_load_failed`인지 확인합니다. 앱에서 활동 상세가 계속 열리는지 확인합니다. 분석을 열면 “분석 화면을 불러오지 못했어요”와 “다시 시도”, 영어에서는 “Couldn't load Analysis”와 “Try again”이 표시되는지 확인합니다.
4. 핫픽스를 되돌려 정상 진입을 복원한 웹 판을 배포합니다. 앱에서 다시 시도를 눌러 새 웹 문서가 로드되고 `surface.ready` 뒤에 `first_content`가 오는지 확인합니다. 이미 열린 문서에 `host.retry`만 보내면 현재 실행 중인 웹 코드로 다시 시도합니다.

2026-12-05 로컬 Chromium 리허설에서는 위 코드로 교체한 번들이 호스트 수신부에 `surface.error / streams_load_failed`를 보냈습니다. 정상 번들을 같은 주소에 다시 제공하고 문서를 새로 열자 분석이 복구됐습니다. 배포용 CSS와 고정 표본을 사용한 실행에서 소스 교체부터 두 번들 생성과 Chromium 기동을 거쳐 오류 확인까지 약 3.6~3.7초, 정상 번들 전환 후 다시 열기부터 첫 콘텐츠까지 약 0.4~0.5초였습니다. 전송 뒤 `host.retry` 처리는 [부트스트랩 테스트](../../src/embedded/EmbeddedBootstrapRoot.test.tsx)에서 확인했고, 앱의 실제 오류 문구와 Wi-Fi·LTE 시간은 실기기에서 확인해야 합니다.

## 직전 웹 판으로 되돌리는 법

1. 배포 전에 Firebase Hosting `miranae-orider-g1` 사이트의 live 릴리스 ID·버전 ID·배포 시각을 기록합니다. 장애 발생 시 GitHub 배포 기록과 Hosting의 현재 버전을 대조하고, 복구 대상으로 직전 정상 버전을 확정합니다.
2. 배포 워크플로가 진행 중이면 해당 실행의 자동 복구 결과를 먼저 확인합니다. 배포 실패와 취소 시 [운영 Hosting 승격 워크플로](../../.github/workflows/promote-hosting.yml)는 발행 전 스냅샷을 사용해 자신이 발행한 버전을 직전 버전으로 복구합니다.
3. 배포 완료 뒤 수동으로 되돌릴 때는 Firebase Console의 Hosting → Release history에서 직전 정상 릴리스의 메뉴를 열어 **Roll back**을 선택합니다. live 이력에 새 릴리스가 생기고 그 릴리스의 버전 ID가 복구 대상과 일치하는지 확인합니다. [Firebase Hosting 되돌림 문서](https://firebase.google.com/docs/hosting/manage-hosting-resources#roll-back)
4. 새 웹 문서로 활동 상세와 분석을 다시 열어 정상 응답을 확인하고, 복구 버전과 시각을 이슈에 남깁니다. [운영 롤백 테스트](../../scripts/prepare-bundled-stage.test.mjs)에서 모의 Hosting의 직전 버전 복원과 다른 배포가 소유한 릴리스의 복구 거부를 확인했습니다.

## 출시 후보 및 배포 다음 날 확인

- 첫 열기와 다시 열기를 Wi-Fi·LTE 각각 3회 측정합니다. 같은 활동에서 `first_content`의 중앙값을 첫 열기 3초, 다시 열기 1초 기준과 비교합니다. 성장 비교의 `activity_analysis_growth_ready`는 별도로 기록합니다.
- 소유자는 **지난 활동과 비교**를 열면 후보를 조회합니다. **유사 코스 후보**를 선택하면 필터에 맞는 이전 주행이 표시됩니다. 비교할 주행을 선택하거나 **이 활동과 비교**를 누르면 그 활동의 비교가 시작됩니다.
- 같은 코스 주행 2건, 러닝 스플릿·GAP 및 AI 분석 1개, 구역 인자가 없는 진입과 375px 폭을 후보에서 확인합니다.
- 배포 다음 날 본인·타인 분석 진입 수, 타인의 `getActivityPublicDetail` 호출 수와 읽기 수, 공개 스트림 폴백 호출 수를 같은 집계 구간으로 기록합니다. 타인 최초 진입에서 캐시가 없을 때의 추정은 활동 메타데이터 읽기 1건과 접근 판정을 포함하는 공개 상세 호출 1회입니다. 유효한 동일 세션 접근 결과가 재사용되는 재진입은 공개 상세 호출이 0회일 수 있으므로 최초 진입과 구분합니다. 일반 비보호 경로의 서버 읽기는 호출당 약 10~45건이며 별도 폴백과 재시도는 추가로 확인합니다. 주인 경로는 1단계 대비 요청 증가 0을 기준으로 비교합니다. 비용이 PR 추정의 2배를 넘으면 변경을 되돌립니다. [1단계 읽기 수 산정 근거](../handoff/2026-12-03-k21-analysis/README.md)
