# StockFlow 요구사항

## 목적

국내 주식 서비스 경험을 바탕으로 프론트엔드 전문성과 풀스택 설계 역량을 보여주는 포트폴리오.

## MVP

1. 시장 대시보드
2. KOSPI/KOSDAQ 종목 검색
3. WebSocket 실시간 모의 시세
4. 종목 상세 및 가격 차트
5. 관심종목 등록·삭제·브라우저 영속화
6. 가격·등락률·거래량 정렬
   후속: 로그인·실제 실시간 데이터 연동. 개인 일봉의 PostgreSQL 저장은 DAY 15 이후 별도 인증 경계에서 구현했다.

## 화면

- /: 시장 대시보드
- /stocks/[code]: 종목 상세, Mock 현재가, 일봉 캔들·거래량 차트
- /watchlist: 관심종목
- /portfolio: 브라우저 저장 기반 가상 포트폴리오

## 구현된 API

- GET /api/health: 서비스 상태 확인.
- GET /api/stocks: 종목 목록과 검색. 선택 파라미터 query는 단일 문자열이며 최대 100 UTF-16 코드 단위까지 허용한다. 앞뒤 공백을 제거한 뒤 종목명(영문 대소문자 무시) 또는 코드의 일부와 비교한다. 공백뿐인 검색어는 전체를 대상으로 한다.
- market은 선택 파라미터이며 KOSPI 또는 KOSDAQ만 허용한다. 검색어와 시장은 동시에 적용한다. 중복 query/market, 100자 초과 query, 유효하지 않은 market은 400을 반환한다.
- 목록 응답은 종목코드 오름차순의 `{ items: StockListItem[], total: number }`이다. 결과가 없으면 `{ items: [], total: 0 }`이다.
- GET /api/stocks/:code: 정확히 6개의 ASCII 숫자로 구성된 문자열 코드를 받아 Stock을 반환한다. 형식 오류는 400, 미등록 코드는 404다.

모의 데이터는 테스트용으로 선정한 국내 주식 30종목의 코드, 이름, 시장과 단순화한 업종을 담는다. 거래소 전체 종목 목록이나 최신 상장 현황을 보장하지 않으며 목록에 포함된 가격·등락률·거래량은 Mock 고정 스냅샷이다.

- GET /api/stocks/:code/quote: StockQuote 정적 스냅샷. price는 마지막 캔들의 종가, previousClose는 직전 캔들의 종가다. change는 두 가격의 차이, changeRate는 change / previousClose × 100이다. volume과 timestamp는 마지막 캔들과 같고 sequence는 0이다.
- GET /api/stocks/:code/candles: 시간 오름차순의 StockCandle 배열 30개. 일봉 기간은 고정이며 페이지네이션 파라미터는 없다.
- 시세·캔들도 6자리 ASCII 종목코드 검증을 적용한다. 형식 오류는 400, 미등록 코드는 404다.

Mock 일봉은 종목코드에 기반한 고정 합성 데이터다. UTC 자정 간격으로 주말을 포함한 달력 날짜 30개를 사용하며 거래소의 거래일이나 실제 시세와 무관하다. 같은 종목 요청은 동일한 결과를 반환한다.

## 모의 시세 WebSocket

- WS /ws/quotes?code=005930: 연결 하나당 종목 하나를 구독한다. 서버는 WEB_ORIGIN과 일치하는 브라우저 Origin을 허용한다.
- 메시지는 type(snapshot 또는 tick), sessionId, quote(StockQuote), candle(StockCandle)로 구성한다. 연결마다 sequence 0의 REST 기준 스냅샷을 보낸 후 1초 간격으로 sequence를 증가시킨다.
- 마지막 Mock 일봉 안에서 가격과 거래량을 갱신한다. tick의 quote.timestamp는 발행 시각이며 candle.timestamp는 모의 일봉 날짜다.
- 화면을 나가면 연결을 닫는다. 끊긴 연결은 지수 백오프와 지터로 재연결하며 새 세션 스냅샷으로 기준을 재설정한다.

## 모델

- Stock: code(string), name, market(KOSPI|KOSDAQ), sector
- StockQuote: code, price, previousClose, change, changeRate, volume, timestamp, sequence
- StockCandle: timestamp, open, high, low, close, volume
- Watchlist: stockCodes(string[]), updatedAt
- Holding: stockCode, quantity, averagePrice
  종목 코드는 앞자리 0을 보존한다. 가격은 원, 거래량은 주, changeRate는 퍼센트(1 = 1%)다. timestamp와 updatedAt은 Unix epoch 밀리초다.

## 실시간 처리 원칙

종목별 sequence로 오래된 메시지와 중복을 제거한다. 재연결 시 스트림 세션 변경을 식별하고 스냅샷을 받은 후 sequence 기준을 재설정한다. 지수 백오프와 지터로 재연결하고, 언마운트·종목 변경 시 구독과 타이머를 정리한다. DAY 5 프로토콜은 위 WebSocket 계약을 따른다.

## DAY 2 완료 기준

모노레포, 시작 화면, 상태 확인 API, 공유 타입, 품질 도구, 문서, 로컬 실행 및 빌드 검증. 실제 시세 기능은 포함하지 않는다.

## 관심종목 저장

DAY 6는 브라우저의 localStorage에 종목코드 배열과 갱신 시각을 저장한다. 검색·상세·관심종목 화면은 하나의 Zustand 스토어를 사용한다. 저장 실패 시 현재 화면 세션에서 목록을 유지하고 알림을 표시한다. 계정 간 동기화는 후속 범위다.

## DAY 8 통합 품질 기준

- 375px 화면에서 검색 → 키보드 상세 진입 → Mock WebSocket 연결·차트 → 관심종목 등록 → 새로고침 후 유지 → 상세에서 삭제 → 검색 복귀가 가능해야 한다.
- 먼저 시작한 검색의 응답이 늦게 도착해도 최신 검색 결과를 덮어쓰지 않는다.
- 관심종목 목록 API 실패 시 저장한 코드를 유지하며 재시도로 종목명을 복구한다.
- 상세 화면을 나가면 진행 중인 WebSocket뿐 아니라 대기 중인 재연결도 취소한다.
- DAY 8은 기존 API 계약을 유지하고 신규 패키지나 실제 시세 연동을 추가하지 않는다.

## DAY 9 배포 계약

- 로컬 npm 실행 시 API는 기본 127.0.0.1:4000, 컨테이너에서는 API_HOST=0.0.0.0을 사용한다. /api prefix, CORS, health API와 WebSocket 계약을 유지한다.
- 웹 NEXT_PUBLIC_API_BASE_URL은 빌드 시 결정되는 공개 절대 URL이고 /api를 포함한다. 브라우저가 접근할 수 있어야 하며 Compose 내부 호스트명을 사용하지 않는다.
- API WEB_ORIGIN은 CORS와 WebSocket 모두에 적용하는 단일 정확한 웹 origin이다. HTTPS 웹은 HTTPS API·WSS를 사용한다.
- Docker CI는 실제 빌드된 컨테이너의 웹·정적 파일·REST·CORS·WebSocket snapshot/tick을 검증한다. 외부 계정·운영 URL·릴리스는 별도로 확정하며 자동 운영 배포를 추가하지 않는다.

## DAY 11 성능 측정 기준

- 기존 30종목 Mock API 계약은 유지한다. 대량 목록은 측정 브라우저의 응답 주입으로만 생성한다.
- React Profiler는 NEXT_PUBLIC_ENABLE_PROFILING=1인 별도 production --profile 빌드에서만 활성화한다. 일반 빌드는 Profiler 경계를 마운트하지 않는다.
- 이벤트→결과 프레임, API 왕복+JSON 파싱, React actualDuration 합산, DOM 수, 긴 작업을 구분한다. 샘플·환경·원본 데이터와 통계의 한계를 함께 기록한다.
- 계측 기준과 결과는 docs/performance/day11-baseline.md를 따른다. 이번 DAY에는 최적화를 추가하지 않으며 후속 가상 스크롤 도입 여부와 비교 기준으로 사용한다.

## DAY 12 대량 목록

- 검색 결과가 100개를 넘으면 가상화하고, 100개 이하는 기존 전체 표로 표시한다. 실제 Mock API는 30종목을 유지한다.
- 전체 데이터에 정렬을 적용한 뒤 가시 행을 선택한다. 새 결과와 정렬 변경 시 스크롤을 초기화한다.
- 키보드로 모든 논리 행에 접근하고 포커스가 있는 행은 제거하지 않는다. 양 끝에서 Tab으로 목록을 벗어날 수 있어야 한다.
- 전체 목록 표시 대안을 제공하고 검색·시장 필터 변경에도 사용자의 표시 선택을 유지한다. 행 수·논리 인덱스를 접근성 속성으로 제공한다.
- 전후 측정은 같은 계측·데이터·환경에서 수행하며 docs/performance/day12-virtualization.md와 양쪽 원본을 기준으로 보고한다.

## DAY 13 가상 포트폴리오

기존 Holding과 GET /api/stocks의 고정 Mock 가격을 재사용한다. 신규 서버 API는 없다. 등록·수정·삭제·새로고침 유지, 저장 실패 복구, 가격 오류 재시도, 모바일 입력과 키보드 포커스를 제공한다. 수량·평균 매수가는 양의 정수이며 종목별 절대 보유 정보를 저장한다. 평가식·저장 형식·제한은 [상세 계약](portfolio.md)을 따른다.

## DAY 14 실시간 Mock 평가

포트폴리오는 등록된 보유 종목만 기존 WS /ws/quotes?code= 계약으로 구독한다. 최대 30개 연결이며 수량·매수가 수정으로 재연결하지 않는다. 종목별 snapshot/sequence/session 검증을 상세 화면과 공유한다. 8초 무응답이면 재연결하며 마지막 가격을 유지한다. 정책 종료(1008)는 재시도하지 않는다. 연결 전 고정 Mock 가격과 연결 중단 시 마지막 수신 가격을 구분한다. 수신 시각은 브라우저 수신 시각이며 Mock 일봉 시각과 다르다. 가격은 영속화하지 않는다. 실데이터 조사 결과는 market-data-api-research.md를 참고한다.

## DAY 15 개인용 일봉 저장

ENABLE_PRIVATE_ARCHIVE=1에서만 별도 PostgreSQL 기반 /api/archive 및 /api/docs를 제공한다. 인증은 StockFlow 전용 HTTP Basic이고 한투 키는 서버의 수집 명령에만 사용한다. 일봉 출처 kis/fixture, KRX, 원주가와 거래일을 명시한다. 최신 종가 조회는 실시간 StockQuote를 사칭하지 않는다. 기존 /api/stocks와 WS는 Mock을 유지한다. 수집은 최근 90일 재조회·구간별 트랜잭션·중복 upsert·중복 실행 잠금·실행 결과 기록을 제공한다. 실키 기반 삼성전자 일봉 60개 수집·반복 저장·매일 KST 19:10 cron을 검증했다. 운영 현황은 docs/day15-live-verification.md를 따른다. 종목 마스터 및 휴장일 자동 수집은 후속 범위이며 docs/private-data-archive.md의 계약을 따른다.

## DAY 16 DB 백업·복원

기존 운영 확장 데이터를 보존하며 curated 30종목의 실제 수집을 검증한다. 백업과 manifest는 하나의 PostgreSQL export snapshot을 공유한다. 완료 묶음의 SHA-256 검증, flock 중복 방지, 성공 후 14일 보관 정리와 실패 시 정상 백업 보존을 제공한다. 복원은 새 일회용 DB로만 실행하고 테이블별 지문 일치를 확인한 뒤 정리한다. 키·백업 데이터는 저장소와 CI에 포함하지 않는다. 일정·운영 경로·실제 결과 및 같은 호스트 백업의 한계는 docs/day16-backup.md를 따른다.

## DAY 17 개인용 저장 일봉 UI

ENABLE_PRIVATE_ARCHIVE_UI=1 및 서버 전용 PRIVATE_ARCHIVE_API_URL 설정 시 /archive를 제공한다. 기존 개인 API Basic 인증을 페이지와 읽기 전용 데이터 경로에 적용하고 공개 기본값은 404다. 최신 저장 종가·거래일·수집 시각·KIS/KRX/원주가를 표시하며 Mock·실시간과 섞지 않는다. 기존 차트·QueryProvider를 재사용한다. 최근 90일 일봉과 표, 검색·시장 필터·선택·반응형·실패 재시도를 제공한다. 개인 영문 포함 코드는 DAY 20의 대문자 영문·숫자 6자리 계약으로 조회한다. 상세 실행·검증 계약은 [DAY 17](day17-private-workspace.md), 제품 방향과 미구현 후속 범위는 [WTS 기획](wts-product-plan.md)을 따른다. DAY 16 운영 백업 PR #28은 이 브랜치 시작 시 미병합이며 해당 기능을 제거하거나 자동 병합하지 않는다.

## DAY 18 공통 WTS 탐색

공통 메뉴와 본문 바로가기를 제공하며 공개 Mock/개인 저장 일봉을 구분한다. 개인 /archive는 query·market·code를 URL 기준으로 복원하고 검색은 275ms 후 replace, 시장·종목 선택은 push한다. 선택 종목은 목록 필터와 독립적으로 조회한다. 부적절한 URL 조건 안내·미등록 종목 복구·모바일 목록/상세 전환과 키보드 포커스를 제공한다. 상세 계약과 후속 PR 의존성은 [DAY 18](day18-navigation.md)을 따른다.

## DAY 19 개인 목록과 일봉 기간

개인 /archive는 독립된 Zustand 저장소에 관심종목 100개·최근 본 20개를 코드·시각만 저장한다. Web Locks·storage 동기화·실패 의도 재시도·손상/미래 버전 보존을 제공한다. days=30/90/365(기본90)와 명시적 from/to로 기존 인증 일봉 API를 조회한다. 기간 키·취소 signal로 이전 응답과 구분하고 빈 구간·저장 일봉 없음·수집 누락의 불확실성을 안내한다. 3열 개인 패널과 좁은 화면의 dialog·포커스 복귀를 제공한다. [DAY 19 계약](day19-personal-panel.md)을 따른다. 공개 Mock·운영 데이터·기존 API 계약은 유지한다.

## DAY 20 개인 카탈로그 계약

개인 API 목록은 limit(기본50, 1~100)·after 코드 커서와 source(기본kis)를 지원한다. total은 전체 검색 건수이며 nextCursor=null은 마지막 페이지다. 목록은 DB 등록 범위이며 시장 전체가 아니다. GET /api/archive/stocks/:code는 정확한 종목 메타데이터·저장 범위를 반환하며 미등록 404다. 개인 코드 형식은 ^[0-9A-Z]{6}$, 공개 Mock 숫자6자리 규칙은 유지한다. 각 종목에 출처·마스터 기준일·DB 갱신시각·출처별 전체 저장 일봉 개수/날짜를 제공한다. 목록 부재·일봉 부재와 거래상태를 혼동하지 않는다. 마이그레이션·검증 파일 반영·수집 범위 및 한계는 [DAY 20 계약](day20-catalog.md)을 따른다.

## DAY 21 통합 품질

개인 워크스페이스의 키보드 탐색·관심/최근 목록·기간 변경·새로고침·모바일 패널·인증 오류 복구를 하나의 흐름으로 검증한다. 모바일 닫힌 개인 패널은 메타데이터 요청을 만들지 않으며, 열린 패널의 Tab 경계·Escape 복귀·닫을 때 요청 취소를 제공한다. 실제 차트 canvas/ResizeObserver 정리와 대기 검색 취소를 확인한다. 320/640 CSS px·기본 글자200% 자동 검증은 실제 모든 브라우저 줌/스크린리더 검증으로 주장하지 않는다. [검증 범위](day21-wts-quality.md)와 [동일 환경 성능 원본](performance/day21-wts.md)을 따른다. 공개 Mock·개인 DB 모드, 기존 API·DB·운영 서버는 유지한다.

## DAY 22 릴리스 전 호환 검사

API 관리 명령 check는 읽기 전용으로 v2 표식/최대 버전2, 기본 아카이브 테이블, master_as_of의 date 형식을 확인하고 미충족이면 종료1을 반환한다. 자동 마이그레이션·수집·시드·데이터 변경은 하지 않는다. 별도 loopback _test DB의 무작위 스키마에서 PostgreSQL→Nest→Next→브라우저 전체 연결과 v1 거부·명시적 v2 전환·기존 데이터 보존·API 재시작/재시도를 검증한다. CI는 비밀값 없는 증빙을 보관한다. [실제 계약과 한계](day22-release-check.md)를 따른다. 실제 운영 전환·운영 DB 변경·이전 이미지 롤백·PR 병합은 별도다.

## DAY 24 수집 상태 조회

인증된 GET /api/archive/collection-status와 개인 BFF /archive/data/collection-status는 KIS·KRX 원주가의 최근 실행/마지막 성공 및 DB 전체 저장 기준일을 반환한다. source는 생략/kis만 허용한다. 최신 저장 날짜·수집 시각·실행 요청 구간은 독립적이며 전체 종목의 완전성·프로세스 생존·거래일 누락을 판정하지 않는다. 조회 실패·재시도·이전 응답 안내·빈 상태·KST·모바일·취소 처리를 제공한다. [전체 필드와 한계](day24-collection-status.md)를 따른다.

## DAY 25 후속 설계 (미구현)

[수집 복구 설계](day25-recovery-design.md)를 따른다. 과거 실패는 unknown으로 보존하며 원인을 추정하지 않는다. 안전한 오류 분류와 추가형 진단 기록을 먼저 구현하고, 읽기 전용 계획과 별도 로컬 관리자 적용 명령을 분리한다. 기존 GET/Basic 조회 권한에 수집 실행 권한을 추가하지 않는다.

## DAY 26 수집 오류 처리

[오류 계약](day26-collection-errors.md)의 분류·구간당 총3회 재시도·대기 상한·선택 취소 신호를 적용한다. DB 오류 후 공급자 재호출은 금지한다. 공유 토큰 발급은 호출자 취소와 수명을 분리한다. 신규 진단 영속화·수집 실행 API는 미구현이다.

## DAY 27 관리자 진단

명시적 v3 스키마 이행과 수집 시작의 대상 스냅샷, 안전한 실패 구간 진단을 추가한다. 인증된 GET /api/archive/collection-runs/:id/issues 및 /targets는 KIS만 기본50·최대100 커서 페이지로 조회한다. 과거 unknown과 미수집 스냅샷을 구분하며 수집 실행은 허용하지 않는다. [전체 필드·이행·한계](day27-collection-diagnostics.md)를 따른다.

## DAY 28 복구 CLI

[재수집 계약](day28-recovery.md)에 따라 READ ONLY 계획과 별도 관리자 적용을 분리한다. 최대30종목·90일·60구간,15분 만료·내용 hash·DB 상태 재검증·수집 잠금·유일 claim을 적용한다. 원본 이력을 보존하고 실제 provider는 시작 커밋 뒤에 생성한다. 신규 HTTP 실행 API는 제공하지 않는다.

## DAY29 운영 준비

[운영 준비 계약](day29-release-readiness.md)의 합성 이미지 이행/복원 DB 롤백을 CI에서 검증한다. 구버전 v4 읽기 성공을 전체 호환으로 표현하지 않는다. 운영 백업·읽기 전용 검사는 가능하지만 실제 마이그레이션·프록시 전환·재수집은 별도 승인 범위다.

## DAY 30 백업 이후 변경 감지

[데이터 보존 계약](day30-rollback-data-policy.md)에 따라 백업/복원(v2), 이행 직후/현재(v4) 증빙을 비교한다. 알려진 추가형 이행만 허용하고 이후 갱신·삭제·새 진단/claim·확장 테이블 변화는 과거 DB 전환 판정을 차단한다. 쓰기 중지/운영 전환·외부 KIS 행위는 비교 함수가 증명하지 않으며 별도 승인과 검증이 필요하다.

## DAY 31 운영 상태

[실제 전환 기록](day31-production-rollout.md)에 따라 main19a5bf5 기반 운영 웹/API와 schema4를 적용했다. 기존 데이터·개인 인증·loopback 경계·예약 일정을 보존했다. 공개는 Mock, 개인은 저장 일봉이며 실제 KIS 수동 수집/주문은 실행하지 않았다. 쓰기 재개 후 과거 DB로 자동 복귀하지 않는다.

## DAY 32 운영 보완

[계약](day32-operations-hardening.md)에 따라 ArchiveGuard는 인증 전 private,no-store를 적용해 기존 개인 조회의 성공/401/400/404/500 응답을 보호한다. 공개 응답·기존 인증/본문 계약은 유지한다. backup:status는 최신 완료 묶음의 dump/manifest 체크섬과 UTC 나이를 점검하고 stale 등을 구분한다. 백업/복원/일정 변경을 자동 수행하지 않는다.

## DAY 33 개인 진단 화면

[계약](day33-collection-diagnosis-ui.md)에 따라 개인 이력/대상/진단 GET BFF를 허용한다. 기존 collection-runs는 선택적 source 필터와 failedCount를 추가하고 기본 최근50 관리자 계약을 유지한다. BFF는 KIS를 강제하고 필요한 필드만 전달한다. bigint/코드 커서·과거 unknown·스냅샷 없음·취소·캐시 이전 결과를 구분하며 실행/재수집·브라우저 영속 저장은 추가하지 않는다.

## DAY 34 진단과 종목 분석 연결

[계약](day34-diagnosis-stock-navigation.md)에 따라 대상·실패 종목을 기존 개인 상세 화면으로 연결한다. 검색·시장·차트 기간과 진단 실행 선택을 유지하며 키보드/모바일 포커스를 지원한다. 실행·재수집 API는 추가하지 않고 운영 반영은 별도다.

## DAY 35 운영 반영 및 후속 계획

[운영 반영 기록](day35-production-rollout.md)에 따라 main7b8ece4의 웹/API를 기존 공개·개인 진입점에 반영했다. 새 백업/일회용 복원과 실제 화면·진단·종목 이동 검증을 통과했고 schema4·데이터·인증·일정을 보존했다. 다음은 누락 백업 보완 설계이며 새 자동 예약은 미설치다.
