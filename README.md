# StockFlow

국내 종목 탐색→차트 분석→관심종목 추적→가상 포트폴리오를 제공하는 조회·분석형 WTS다. 공개 데모는 Mock이며, 인증된 개인 워크스페이스는 DB에 저장한 KIS KRX 일봉을 조회한다. 실제 주문·실제 실시간 시세는 지원하지 않는다.

[포트폴리오 설명·아키텍처](docs/portfolio-case-study.md) · [통합 검증](docs/day21-wts-quality.md) · [성능 원본과 한계](docs/performance/day21-wts.md)

## 환경

Node.js 24.x와 npm을 사용한다. `.node-version`을 기준으로 Node 버전을 맞춘다.
Windows에서 프로젝트 내부 `.tools/node-v24.*-win-x64`를 설치한 경우 해당 폴더를 현재 셸 PATH 맨 앞에 추가한다. 이 도구 폴더는 Git에서 제외된다.

## 실행

```powershell
node --version # v24.x 확인
npm ci
npm run dev
```

브라우저에서 http://localhost:3000 을 열면 종목 검색 화면이 표시된다. 목록 API는 http://localhost:4000/api/stocks 이다.
기본 설정으로 바로 실행할 수 있다. `.env.example`은 설정 안내용이다. 웹에서 API 주소를 바꾸려면 `apps/web/.env.local`에 `NEXT_PUBLIC_API_BASE_URL`을 설정한다. 브라우저에서 접근 가능한 주소에 `/api`를 포함하며, 프로덕션에서는 빌드 전에 설정한다. API의 `WEB_ORIGIN`은 웹 페이지의 origin과 일치시킨다. API는 현재 셸의 PORT, WEB_ORIGIN 환경변수를 읽으며 .env 파일을 자동 로딩하지 않는다.

## 검증

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

E2E는 빌드된 웹과 API를 직접 시작한다. 기존 서비스의 3000·4000 포트를 사용 중이면 아래처럼 별도 포트를 사용하며 운영 서버를 임의로 종료하지 않는다. 같은 .next 산출물을 사용하는 빌드·서버·검사는 순차 실행한다.

```powershell
$env:NEXT_PUBLIC_API_BASE_URL='http://localhost:4200/api'
npm run build
$env:PLAYWRIGHT_WEB_PORT='3200'
$env:PLAYWRIGHT_API_PORT='4200'
npm run test:e2e
```

일반 실행으로 복귀할 때 위 세 환경 변수를 현재 셸에서 제거하고 다시 build한다. 개인 화면의 합성 E2E는 [DAY 21 실행 안내](docs/day21-wts-quality.md)를 따른다.

## 구조와 설계

- apps/web: Next.js App Router, React, TypeScript. 서버 상태는 TanStack Query, 클라이언트 상태는 Zustand를 사용한다. 관심종목·개인 목록·가상 보유 스토어를 기능별로 분리한다.
- apps/api: NestJS. 공개 Mock REST·WebSocket과 별도 보호된 개인 DB 조회·수집 명령을 제공한다.
- packages/shared: 프레임워크 독립 도메인 타입. 런타임 입력 검증은 각 API 기능에서 추가한다.
- docs/requirements.md: MVP 범위와 API 계약.
  단일 lockfile의 npm workspaces로 의존성을 관리한다. 초기 단계에서 별도 모노레포 빌드 도구를 도입하지 않고 공용 패키지를 먼저 컴파일한다. 공용 타입 변경 시 dev를 재시작하거나 shared 빌드를 다시 실행한다.

## DAY 3 기능과 데이터 범위

홈 화면에서 KOSPI·KOSDAQ 테스트용 종목 30개를 조회할 수 있다. 검색은 종목명 또는 6자리 종목코드를 입력하고, 시장 필터를 함께 적용할 수 있다. 결과는 코드 오름차순이며 업종은 화면 개발을 위해 단순화한 분류다.

API 상세 계약은 [요구사항](docs/requirements.md)을 참고한다. 목록은 테스트용 시세 스냅샷을 표시한다. 종목명을 선택하면 상세 화면으로 이동한다.

## DAY 4 종목 상세와 모의 시세

검색 결과의 종목명을 선택하거나 http://localhost:3000/stocks/005930 에 접속한다. 종목 기본 정보, Mock 현재가, 전일 대비, 거래량과 30일 캔들·거래량 차트를 볼 수 있다.

시세와 일봉은 종목코드별로 고정 생성한다. 가격은 원, 거래량은 주 단위이며 타임스탬프는 Unix epoch 밀리초다. Mock 일봉에는 주말도 포함되며, 실제 거래소 데이터 연동은 후속 범위다.

가격 차트는 TradingView Lightweight Charts 5.2.1의 캔들·거래량 시리즈를 사용한다. 캔들 시간은 한국 날짜로 정규화해 정렬하며, 중복 날짜와 잘못된 OHLCV는 오류로 처리한다. 히스토리 반영과 차트 초기화를 분리해 후속 실시간 시세는 기존 시리즈의 update 메서드로 연결할 수 있다.

## 의존성 보안 확인 (2026-11-05)

Vitest와 NestJS를 업데이트해 초기 치명적·높은 위험 항목을 해소했다. 현재 전체 npm audit에는 개발 도구의 minimatch 전이 의존성과 그 영향 패키지에 중간 위험 9건이 남는다. 관련 상위 패키지는 Nest CLI와 typescript-eslint/Next ESLint 설정이다. 자동 강제 수정은 상위 도구의 이전 메이저 버전을 제안하므로 적용하지 않았다. 상위 패키지의 수정 릴리스를 확인한 뒤 호환성 검증과 함께 갱신한다. ESLint 9는 현 구성의 호환 버전이며 설치 시 지원 종료 경고가 나온다.

현재 PC에 준비된 브라우저를 재사용하려면 E2E 실행 전에 다음을 설정한다.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD '.tools\browsers'
npm run test:e2e
```

## DAY 2 검증 결과

2026-11-05 Windows 환경에서 다음 항목을 통과했다.

- Prettier, ESLint, TypeScript 검사
- Vitest HTTP 통합 테스트 2개
- shared → API → web 프로덕션 빌드
- Playwright Chromium E2E 1개: 시작 화면과 API 상태 응답
  브라우저 캡처로 시작 화면의 레이아웃을 확인했다. 검증 서버는 종료했으며 실행은 위의 npm run dev 명령을 사용한다.

## 협업 및 리뷰

개발은 dev에서 커밋하고 main 대상 PR로 검토합니다. GitHub Actions 자동 검사와 Codex AI 리뷰 설정은 [개발 흐름](docs/development-workflow.md)을 참고하세요.

## DAY 5 모의 시세

종목 상세 화면에 들어가면 WebSocket으로 해당 종목을 구독한다. 현재가와 거래량은 1초 간격의 Mock tick에 따라 바뀌고 차트는 마지막 모의 일봉을 증분 갱신한다. 연결이 끊겨도 마지막 수치를 표시하며 재연결 상태를 안내한다. WebSocket은 기존 API 호스트의 /ws/quotes 경로를 사용한다.

## DAY 6 관심종목

검색 결과와 종목 상세에서 관심종목을 등록하거나 해제한다. 관심종목 보기에서 저장한 종목, 상세 이동, 삭제를 이용할 수 있다. 목록은 브라우저 localStorage에 저장되므로 같은 브라우저 및 사이트에서 새로고침해도 유지된다.

## DAY 7 모의 시세 정렬

검색 결과의 가격·등락률·거래량 열을 눌러 내림차순과 오름차순을 전환한다. 초기에는 종목코드 오름차순이다. 값이 같은 종목은 코드 오름차순을 유지한다. 정렬은 현재 검색과 시장 필터 결과에 적용되며 목록은 상세 화면의 WebSocket과 별도로 Mock 고정 시세를 표시한다.

## DAY 8 MVP 통합 검증

검색 → 종목 상세와 실제 Mock WebSocket 연결 → 관심종목 저장 → 새로고침 → 상세 재진입 → 삭제 → 목록 복귀를 375px 모바일 화면에서 검증한다. 검색 응답 순서가 뒤바뀌는 상황, 관심종목 목록 API 실패 후 재시도, 상세 화면 이탈 시 재연결 타이머 취소도 E2E로 확인한다.

전체 검증은 위의 품질 명령과 `npm run test:e2e`를 사용한다. 통합 시나리오만 실행하려면 프로덕션 빌드 후 `npm run test:e2e -- tests/e2e/mvp-integration.spec.ts`를 실행한다. 테스트가 3000·4000 포트에서 웹과 API를 시작하므로 기존 개발 서버는 먼저 종료한다.

검증 범위와 후속 작업은 [DAY 8 검증 기록](docs/day8-verification.md)을 참고한다. 현재 E2E는 Chromium이며 모바일 크기 검증이 실제 iOS Safari 호환성을 보장하지는 않는다.

## DAY 9 배포 준비

다단계 Docker 이미지와 Compose, Vercel 웹 빌드 설정, 컨테이너 REST·WebSocket smoke 검증 CI를 추가했다. API는 API_HOST로 바인딩 주소를 설정하며 기본 로컬 실행은 유지한다.

Docker가 실행 중인 환경에서 `docker compose up --build --detach --wait --wait-timeout 180`으로 웹·API를 기동하고 http://localhost:3000 에 접속한다. 종료는 `docker compose down`이다. 실제 외부 운영 배포는 아직 하지 않았다. 환경 변수, Vercel Root Directory, HTTPS·WebSocket 및 검증 한계는 [배포 안내](docs/deployment.md)를 참고한다.

## DAY 11 성능 기준 측정

측정용 production profiling 빌드에서 실제 검색과 합성 30·300·3,000행의 검색·정렬·관심종목을 반복 측정한다. `npm run bench:build` 후 `npm run bench:stocks`를 실행하며 Chromium이 필요하다. 3100·4100 포트를 사용하고 기존 Docker 서버는 유지한다. 일반 빌드로 돌아오려면 `npm run build`를 실행한다.

[측정 방법·결과·한계](docs/performance/day11-baseline.md)와 [원본 데이터](docs/performance/day11-baseline.json)를 보관한다. 최종 7회 측정에서 실제 검색 p50은 308.7ms(275ms debounce 포함), 합성 3,000행 기본 CPU 정렬 p50은 732.2ms였다. 운영 SLA나 성능 개선 수치를 뜻하지 않으며 가상 스크롤 도입 전 기준이다.

## DAY 12 대량 목록 가상화

100개를 초과하는 목록은 TanStack Virtual로 화면 주변 행만 렌더링한다. 기존 30종목 Mock 목록은 전체 표를 유지한다. 키보드 이동·포커스 보존과 전체 목록 표시 전환을 제공하며, 대량 데이터는 테스트·계측 브라우저에만 주입한다.

[구현 결정과 전후 비교](docs/performance/day12-virtualization.md)에 원본 데이터를 보관했다. 동일 조건에서 합성 3,000행 기본 CPU 정렬 p50은 933.1ms → 23.5ms, 해당 DOM 수는 33,063개 → 221개였다. 실제 30종목 검색은 311.9ms → 312.1ms로 큰 차이가 없었다. 운영 SLA나 실제 모바일의 개선율로 해석하지 않는다.

## DAY 13 가상 포트폴리오

검색 화면의 가상 포트폴리오 링크 또는 `/portfolio`에서 보유 종목·수량·평균 매수가를 등록·수정·삭제한다. `npm run dev`로 실행하며 기존 Node.js 요구 버전을 사용한다. 같은 브라우저의 localStorage에 저장하고 고정 Mock 현재가로 평가금액·미실현 손익을 계산한다. 실제 계좌·주문·실시간 평가 기능은 아니다. 저장 실패·누락 가격 처리와 입력 제한은 [포트폴리오 계약](docs/portfolio.md)을 참고한다.

## DAY 14 포트폴리오 실시간 Mock 평가

보유 종목의 Mock WebSocket 가격으로 평가금액·손익·수익률을 갱신한다. 연결 전에는 고정 가격, 끊긴 후에는 마지막 수신 가격을 표시하고 연결 상태와 수신 시각을 안내한다. 종목 삭제·화면 이탈 시 구독을 해제한다. 실제 거래소 시세는 제공하지 않는다. [실데이터 API 조사](docs/market-data-api-research.md)에 KIS·키움 REST·LS 후보와 후속 연동 조건을 정리했다.

## DAY 15 개인용 DB 아카이브와 Swagger

한투 KRX 일봉을 개인용 PostgreSQL에 중복 없이 저장하는 수집기와 보호된 `/api/archive` 조회·`/api/docs` Swagger를 추가했다. 기존 Mock 화면은 유지한다. 별도 Compose 실행·키 입력·cron·백업 전제와 검증 방법은 [개인용 아카이브](docs/private-data-archive.md)를 따른다. 실제 키 수집과 cron 등록은 한 종목 읽기 전용 검증 후 진행한다.

DAY 15 개인 서버에서 삼성전자 실제 KIS 일봉 60개 저장·중복 재수집을 검증하고 매일 KST 19:10 cron을 활성화했다. [실수집 검증과 운영 경로](docs/day15-live-verification.md)를 참고한다.

## DAY 16 정기 수집 확대와 DB 백업

정기 수집 대상을 30종목으로 늘려 실제 수집을 검증하고, 기존 300종목 확장 데이터와 휴장일 판별기를 보존했다. 매일 KST 20:00 전체 DB 백업·14일 보관, 일요일 20:15 일회용 DB 복원 검증을 등록했다. [백업·복원 설계와 검증 결과](docs/day16-backup.md)를 참고한다.

## DAY 17 개인용 저장 일봉과 WTS 방향

인증된 개인 화면 /archive에 DB 종목 탐색·최신 저장 종가·일봉 캔들·거래량·데이터 표를 연결했다. 기본 공개 모드에서는 404이며 기존 Mock 시세와 구분한다. [실행·인증·검증 방법](docs/day17-private-workspace.md)을 따른다. [네이버 증권 조사와 WTS 기획](docs/wts-product-plan.md)에 국내 종목 탐색→차트 분석→관심종목 추적 중심의 후속 범위를 정리했다.

## DAY 18 WTS 공통 메뉴와 탐색 복원

공통 내비게이션·현재 메뉴·본문 바로가기를 제공한다. 개인 /archive는 query·market·code URL로 검색·시장·종목 선택을 복원하고 모바일 목록/상세 전환을 지원한다. [URL 계약·접근성·검증·PR 의존성](docs/day18-navigation.md)을 참고한다. 관심종목과 가상 포트폴리오는 기존 Mock 모드를 유지한다.

## DAY 19 개인 패널과 기간 선택

개인 /archive의 관심종목(최대 100개)·최근 본(최대 20개)과 30/90/365일 일봉 선택을 제공한다. 저장 키는 공개 Mock과 분리하고 코드·조회 시각만 영속화한다. 좁은 화면에서는 개인 목록 열기로 패널을 사용한다. [저장·기간·오류 복구·실행 계약](docs/day19-personal-panel.md)을 참고한다.

## DAY 20 종목 마스터와 조회 범위

개인 저장 카탈로그의 영문 포함 6자리 코드, 정확한 전체 검색 건수·50개씩 이어 불러오기, 종목별 메타데이터 출처·기준일·저장 일봉 범위를 제공한다. 공개 Mock은 기존 계약을 유지한다. 마스터 파일 미리보기·명시적 반영과 데이터 보존형 v2 마이그레이션은 [실행 계약](docs/day20-catalog.md)을 따른다. 자동 전체 마스터 갱신·거래정지 판정·운영 반영은 포함하지 않는다. 기존 npm run dev 실행 방식과 개인 화면 서버 전용 설정을 재사용한다.

## DAY 21 WTS 통합 품질

키보드 탐색·관심/최근 목록·기간/새로고침을 통합 검증하고 모바일 닫힌 패널 조회와 Tab 경계를 보완했다. 패널/화면 이탈 시 요청 취소·차트 observer 정리를 확인한다. npm run bench:archive로 합성 UI의 동일 환경 검색·패널 요청 측정을 재현할 수 있다. 실제 측정값과 한계는 상단 문서를 참고한다. 운영 배포·PR 병합은 포함하지 않는다.

## DAY 22 릴리스 후보 점검

서버 전용 CLI check로 지원 스키마의 최소 조건을 읽기 전용으로 검사한다. npm run test:release:archive는 별도 테스트 PostgreSQL부터 실제 Nest·Next·브라우저까지 영문 코드·차트·저장·API 재시작/재시도를 검증하며 KIS를 호출하지 않는다. 실행 조건·CI 증빙·의존 PR·전환과 복구 순서는 [DAY 22](docs/day22-release-check.md)를 따른다. 운영 환경에는 아직 반영하지 않았다.

## DAY 23 운영 전환

공개/개인 런타임·프록시를 분리하고 보안 패치와 읽기 전용 운영 smoke를 제공한다. compose.production.yaml과 [운영 전환 계약](docs/day23-production-rollout.md)을 따른다. 실제 반영 여부는 해당 릴리스 실행 증빙·완료 보고를 기준으로 확인한다.

## DAY 24 개인 수집 상태

개인 /archive에 수집 상태·마지막 성공 종료·DB 전체 최신 저장 거래일·마지막 일봉 저장 시각(KST)을 표시한다. 기존 개인 모드 실행 방법을 사용하며 조회만 수행한다. [계약·실행 의미·검증 범위](docs/day24-collection-status.md)를 따른다. 운영 반영은 별도다.

## DAY 25 수집 복구 설계

[실제 실패 처리 조사와 재수집 설계](docs/day25-recovery-design.md)에 안전한 오류 분류·재시도 예산·추가형 진단 저장·계획/적용 분리와 인수 기준을 정리했다. 설계 단계이며 복구 명령·새 스키마·운영 재수집은 미구현이다.

## DAY 26 수집 오류·재시도

[오류 분류와 제한된 재시도](docs/day26-collection-errors.md)를 기존 수집기에 연결했다. 인증/검증/DB 실패를 무조건 재호출하지 않으며 비밀 원문을 보관하지 않는다. 운영 적용·진단 DB 저장은 별도다.

## DAY 27 수집 진단 저장·조회

[진단 v3 계약](docs/day27-collection-diagnostics.md)에 실패 구간·원인·시도 횟수와 실행 시작 대상 스냅샷을 저장하고 인증된 관리자 API/Swagger로 조회하는 기능을 추가했다. 과거 기록은 unknown이며 운영 DB 이행·WTS 진단 패널·복구 실행은 별도다.

## DAY 28 재수집 계획·관리자 적용

[계획/적용 CLI와 v4 계약](docs/day28-recovery.md)을 추가했다. 키·네트워크 없이 계획을 검토하고 별도 hash 확인·적용 플래그로 실행한다. 운영 적용·실제 KIS 재수집은 별도이며 이번 검증은 합성 provider만 사용한다. `npm run test:recovery`는 loopback `_test` DB에서 검증한다.

## DAY29 운영 반영 준비

[백업·이미지 이행·롤백 검증](docs/day29-release-readiness.md)을 추가했다. `npm run test:upgrade:images`는 명시한 구·신 이미지와 합성 DB만 사용한다. 실제 운영 백업/일회용 복원과 읽기 전용 사전 검사는 확인했으며 운영 서버·DB 이행은 미실행이다. 구 check의 v4 거부와 복원 DB 롤백의 데이터 대사 조건을 함께 검토한다.

## DAY 30 데이터 보존과 롤백 기준

[쓰기가 없는 전환 구간과 데이터 비교](docs/day30-rollback-data-policy.md)를 정의했다. 기존 이미지 리허설에서 같은 행 수의 가격 갱신·진단·claim·사용자 확장 변경을 감지해 과거 DB 전환을 차단한다. 비교 성공은 운영 변경 허가가 아니며 실제 서버 교체는 별도 승인 범위다.

## DAY 31 운영 반영

[승인된 운영 전환 결과](docs/day31-production-rollout.md)에 따라 main19a5bf5 앱과 DB v4를 기존 데스크톱 운영 경로에 적용했다. 공개 http://localhost/ 및 개인 http://localhost:4500/archive를 유지하며 데이터·인증·수집/백업 일정을 보존했다. 외부 공개나 실제 실시간/주문 연동은 추가하지 않았다.

## DAY 32 API 캐시·백업 상태

[운영 보완 기록](docs/day32-operations-hardening.md)에 개인 조회 API의 성공·오류 응답 캐시 제한과 주말 PC 종료에 따른 백업 미실행 원인을 정리했다. `npm run backup:status -- --directory=/var/backups/stockflow`는 Node가 있는 운영 호스트에서 완료 묶음의 체크섬과 나이를 읽기 전용으로 확인한다. 체크섬 정상/36시간 이내는0, 오래됨·누락·무결성 문제는1, 검사 불가는2다. 운영 배포·백업 자동 보완·예약 변경은 별도다.

## DAY 33 개인 수집 이력·진단

[수집 이력 및 실패 진단 화면](docs/day33-collection-diagnosis-ui.md)을 개인 /archive에 추가했다. 패널을 열고 최근 KIS 실행을 선택하면 대상 코드와 안전한 실패 진단을50개씩 조회한다. 과거 원인 불명/스냅샷 부재·오류·취소·모바일을 처리하며 수집 실행 기능은 제공하지 않는다. 웹/API 조합의 운영 반영은 별도다.

## DAY 34 진단과 종목 분석 연결

[진단에서 종목 분석 이동](docs/day34-diagnosis-stock-navigation.md)에 따라 대상·실패 종목을 기존 개인 상세 화면으로 연결한다. 검색·시장·차트 기간과 진단 실행 선택을 유지하며 키보드/모바일 포커스를 지원한다. 실행·재수집 API는 추가하지 않고 운영 반영은 별도다.

## DAY 35 운영 반영 및 후속 계획

[운영 반영 기록](docs/day35-production-rollout.md)에 따라 main7b8ece4의 웹/API를 기존 공개·개인 진입점에 반영했다. 새 백업/일회용 복원과 실제 화면·진단·종목 이동 검증을 통과했고 schema4·데이터·인증·일정을 보존했다. 다음은 누락 백업 보완 설계이며 새 자동 예약은 미설치다.
