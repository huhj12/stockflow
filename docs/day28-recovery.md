# DAY 28 재수집 계획과 관리자 적용

## 범위와 운영 경계

이 기능은 로컬 관리자 CLI다. HTTP GET·Basic 조회 API·브라우저 버튼으로 수집하지 않는다. 이번 검증은 격리 DB와 합성 provider만 사용하며 운영 DB/실제 KIS 호출·재수집은 실행하지 않는다. 기존 PR43·44와 main 통합 PR45는 명시적 요청으로 병합했고 DAY28은 별도 PR로 검토한다.

## 실행 계약

빌드 후 기존 서버 DB 환경을 사용한다. recovery-plan은 KIS_ENV·앱 키·시크릿을 요구하지 않고, 공급자 생성/토큰 발급/네트워크/DB 쓰기 없이 REPEATABLE READ READ ONLY에서 계획을 만든다.

CMD 또는 UTF-8 리다이렉션을 사용하는 터미널 예시:

```text
node apps/api/dist/archive/cli.js recovery-plan <원본UUID> --codes=005930,000660 > recovery-plan.json
node apps/api/dist/archive/cli.js recovery-plan <원본UUID> --codes=005930 --from=2026-11-01 --to=2026-11-02 > recovery-plan.json
```

JSON의 대상·구간·category·reason·예상 요청 수·mayOverwrite를 먼저 검토한다. 실제 적용은 별도 운영 승인 후 KIS_ENV=prod와 서버 키 설정을 준비해 다음 형식을 사용한다. 이번 작업에서 이 실제 CLI 적용은 실행하지 않는다.

```text
node apps/api/dist/archive/cli.js recovery-apply recovery-plan.json --confirm=<계획의64자리hash> --apply
```

파일은128KiB 이하의 일반 JSON 파일이다. 두 적용 플래그가 모두 있어야 하며 알 수 없는/중복 옵션은 거부한다. 키는 계획 파일·출력에 넣지 않는다. 계획에는 코드/구간과 메타데이터의 hash만 있으며 가격/계좌/인증값은 없다. CLI 오류는 고정 메시지로 끝나며 원문 입력/예외를 출력하지 않는다.

## 계획 선택과 제한

- KIS의 failed/partial/interrupted 원본만 허용한다. running·success·fixture·없는 실행은 거부한다.
- 코드6자리 문자열, 중복 금지, DB 등록 확인. 명시적 선택은 최대30종목이다.
- 원래 요청 구간 안의 최대90일(양끝 포함), closedDate 이전만 허용한다. closedDate는 기존 KST19시 경계이며 휴장일 판정은 아니다.
- v3 대상 스냅샷이 있으면 그 안의 코드만 선택한다. 과거 interrupted에 스냅샷이 없으면 코드를 명시해야 한다.
- 기본은 failure_codes, interrupted의 기본은 저장된 전체 대상이다. 기본 대상이 없거나30개를 넘으면 명시적 선택이 필요하다. 과거 원인을 추정하지 않는다.
- 명시적 날짜가 없고 실패 구간 진단이 있으면 empty_result를 제외한 기록된 실패 구간만 선택한다. **실패 뒤 미시도된 꼬리 구간을 자동으로 복원하지 않는다.** 필요한 경우 원본 구간 안에서 from/to를 직접 지정해 검토한다.
- 명시적 날짜 또는 진단이 없는 경우 선택 범위를 재생한다. interrupted도 선택 범위 전체 재생이며 이미 저장된 행을 갱신할 수 있다.
- 기존60일 dateWindows 분할을 재사용한다. 최대60개 구간, estimatedWindowRequests는 최초 daily 호출 수로 토큰·재시도를 제외한다. 실제 공급자 호출 수나 누락 거래일 수가 아니다.

계획은 format1/schemaVersion4, UTC createdAt, 정규화한 request, 원본/대상/진단 및 카탈로그 fingerprint, 구간별 code/from/to/category/reason, 예상 구간 수, mayOverwrite=true, canonical SHA-256 hash를 포함한다. hash는 서명이 아니며 로컬 관리자 검토 대상의 식별자다. 원본/진단은 최대5000개·스냅샷3000개까지만 읽고 초과하면 계획을 거부한다.

## 적용과 감사 기록

1. hash 확인, 형식·미래 시각·15분 만료를 거부한다. JSON 키 순서는 canonical 정렬하며 배열 순서는 보존한다.
2. 기존 collectionLock을 try-lock한다. 경쟁 중이면 locked로 끝나며 새 실행·claim·공급자 호출이 없다.
3. 시작 트랜잭션에서 원본과 카탈로그를 공유 잠금으로 읽고, 같은 계획을 재생성해 전체 내용을 비교한다. 범위·대상·상태·메타데이터·진단·스키마가 바뀌면 쓰기 전에 거부한다.
4. 기존 수집기의 새 실행/대상 생성 트랜잭션 안에 plan_hash 유일 claim과 original_run_id→run_id 연결을 INSERT한다. 실패하면 실행/대상/claim과 stale 상태 변경을 함께 롤백한다.
5. 커밋 뒤에만 지연 생성한 KIS provider를 호출한다. 기존 오류 정책·종목/구간 트랜잭션·진단 저장을 재사용한다. 원본 실행은 덮어쓰지 않는다.
6. claim은 실패나 프로세스 종료 후에도 삭제하지 않는다. 같은 hash 재적용은 금지한다. 재실행이 필요하면 현재 기록으로 새 계획을 만들고 다시 검토한다. 이것은 원본 실행에 대한 영구적인 단1회 제한이 아니다.

v4는 archive_recovery_claims(plan_hash PK, original_run_id FK, run_id UNIQUE FK, claimed_at)를 추가한다. 기존 진단 형식 diagnostics_version=3은 유지한다. 명시적 migrate/check는 스키마4를 요구하며 미래5 이상은 변경 전에 거부한다. 운영 v2/v3는 자동 이행하지 않는다.

## 복구 의미와 한계

upsert로 기존 고유 일봉 수가 유지되더라도 OHLCV·collected_at은 갱신될 수 있다. 실제 거래소 전체 완전성이나 수정주가 여부를 새로 보장하지 않는다. 공급자가 빈 데이터를 반환하면 기존 failed 의미를 유지한다. 잠금 획득 후 프로세스가 중단되면 claim·running 실행이 남을 수 있고 다음 실행의 기존 interrupted 정리가 적용된다. 자동 재개·claim 삭제·웹 재수집·계정 주문은 없다.

읽기 전용 계획은 DB 복구나 유효성 수정을 하지 않는다. 계획 적용 중 DB·공급자 장애는 기존 실행/진단에서 확인하며 성공으로 간주하지 않는다. v4 운영 적용 전 백업·일회용 복원과 구버전 이미지/스키마 호환성을 확인해야 한다.

## 검증

단위: canonical hash·변조·15분 만료/미래 시각·확인 플래그·입력 파서.

격리 DB test:recovery: 키 없는 fetch 차단 CLI 계획 성공·DB 지문 불변, 잘못된 대상/구간·변조/만료/카탈로그 변경 거부, 잠금 경쟁·유일 claim·원본 보존·upsert 행 수 불변과 collected_at 변경, 과거 interrupted 명시 선택·스냅샷 외 대상 거부·실패 구간 선택, 별도 합성 프로세스를 claim 커밋 후 강제 종료하고 잠금 해제/같은 계획 재적용 거부를 검증한다. 실제 KIS 호출은 없다.

기존 DB 통합·백업/복원·공개/개인 E2E·실제 서버 연결 리허설·Docker 검사는 유지한다. CLI/서버 API 코드 변경만 있어 로컬 UI E2E 전체 반복은 CI에서 확인한다.

추가 경계 검증: DB 행 잠금 대기 중15분 만료가 지나면 claim 직전 다시 거부한다. 관리자 적용 CLI 자체도 합성 fetch 응답으로 실행해 외부 HTTP 없이 성공/중단 실행 정리를 검증한다.
