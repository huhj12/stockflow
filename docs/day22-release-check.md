# DAY 22 릴리스 후보 점검과 전환·복구 절차

## 현재 범위

2026-12-08 시작 시 PR #33(DAY 20→dev), #34(DAY 21→DAY 20)는 미병합이다. DAY 22는 cd7af2b에서 codex/day22-release-check로 분기하고 DAY 21 브랜치를 대상으로 의존 PR을 만든다. #34 병합 후 DAY 22 PR 대상을 dev로 바꿔야 한다. 사용자의 명시적 요청 없이 PR 병합·태그 발행·운영 교체·운영 DB 마이그레이션·cron 수정은 하지 않는다.

이번 결과는 합성 데이터 기반 로컬/CI 릴리스 준비다. 실제 KIS 호출, 운영 데이터 백업 원문·계좌·키 조회, 외부 배포는 범위 밖이다. 기존 운영 컨테이너·서비스·포트와 미추적 apps/web/AGENTS.md를 보존한다.

## 스키마 읽기 전용 사전 검사

빌드된 API 런타임에서 서버 전용 DATABASE_URL을 설정한 후 실행한다. .env를 자동 로딩하지 않으며 URL·암호를 채팅이나 명령 로그에 출력하지 않는다.

```sh
node apps/api/dist/archive/cli.js check
```

성공은 종료0, 부적합은 종료1이다. DB 연결/권한 오류도 종료1이며 일반 오류 문구만 남긴다. 명령은 REPEATABLE READ READ ONLY 트랜잭션으로 다음 최소 조건만 확인하며 절대 migrate·seed·KIS 호출을 하지 않는다.

- archive_schema_versions의 v2 표식과 최대 버전2. 알 수 없는 미래 버전은 거부하며 명시적 migrate도 미래 버전을 감지하면 변경 전에 중단한다.
- archive_stocks·archive_daily_candles·archive_collection_runs 존재
- archive_stocks.master_as_of의 date 형식

출력 예시:

```json
{
  "compatible": true,
  "requiredVersion": 2,
  "latestVersion": 2,
  "versionApplied": true,
  "archiveTablesPresent": true,
  "masterDateColumn": true
}
```

이 검사는 전체 제약·권한·마스터 정확성·시세 최신성·모든 API/프론트 호환성을 보장하는 DB 감사가 아니다. 사용자 정의 종목코드 제약은 보존하므로 영문 코드 지원은 실제 대상 조건을 따로 확인한다. /api/health가 200이어도 DB v2 호환성을 뜻하지 않는다.

## 실제 연결 리허설

기존 개인 UI E2E는 합성 HTTP 서버를, DB 통합 검사는 Nest와 PostgreSQL을 각각 검증했다. 새 npm run test:release:archive는 합성 행을 넣은 실제 PostgreSQL→실제 실행 파일 apps/api/dist/main.js의 NestJS 프로세스→Next production BFF→Chromium을 한 경로로 검증한다. 새 패키지·새 공개 API는 없다.

입력 DB는 loopback 호스트이고 이름이 _test로 끝나며 별도 연결 옵션이 없는 ARCHIVE_TEST_DATABASE_URL만 허용한다. 내부에 무작위 archive_release_* 스키마를 만들고 종료 시 자신의 스키마만 정리한다. 기존 DATABASE_URL 대신 검사된 테스트 URL을 사용한다. 운영 DB 이름·외부 DB·임의 search_path 옵션은 거부한다. 이 보호를 근거로 테스트용으로 이름만 바꾼 운영 DB를 지정해서는 안 된다.

검증 순서:

1. v1 스키마·기존 합성 일봉을 만들고 check 실패·자동 변경 없음 확인
2. 기본 종목 시드가 사용자 제약에 걸리면 스키마·시드 전체 취소를 검증한 뒤, 테스트 DB에서만 명시적 migrate·재실행·check 성공과 기존 종가 보존 확인
3. 대문자 영문 포함 종목과 합성 일봉을 추가. UI의 source=kis 계약을 통과시키기 위한 합성 행이며 실제 KIS 데이터가 아니다.
4. API·Swagger·Next 페이지/BFF의 비인증401, 검색·저장 범위 계약 확인
5. 실제 브라우저에서 영문 코드 검색→차트→관심종목→새로고침 복원 확인
6. 이 테스트가 생성한 API만 중단→기간 조회 오류→같은 버전 API 재시작→버튼 재시도로 차트 복구
7. 미등록 코드 안내와 브라우저 외부 요청0, DB 종목/일봉 지문 불변 확인
8. 브라우저·자신의 웹/API 프로세스·임시 스키마 정리 후 성공 증빙 저장

웹 포트3371이 사용 중이면 중단하며 기존 서버를 종료하지 않는다. API는 loopback 3372를 사용하며 같은 방식으로 빈 포트를 확인한다. API 비밀번호는 매번 무작위 생성해 메모리에서만 사용하고 KIS 키는 빈 값으로 실행한다. 이 검증은 production Next 빌드와 컴파일된 API 경로를 확인하지만, 개인 Docker 이미지 조합·외부 TLS·장기 장애·실제 시세 권한까지 검증한 것은 아니다. API 재시작 성공을 이전 이미지 버전으로의 롤백 성공으로 표현하지 않는다.

로컬에서 별도 테스트 PostgreSQL을 준비한 후:

```powershell
npm run build
npx playwright install chromium
# 서버 전용 변수에는 별도 테스트 DB URL만 설정한다. 실제 값을 문서/채팅에 붙이지 않는다.
npm run test:release:archive
```

ARCHIVE_TEST_DATABASE_URL이 없으면 실패한다. 다른 검사/서버와 같은 .next 산출물을 공유하므로 동시에 빌드하지 않는다. 기존 공개/개인 E2E 뒤에 리허설을 실행하면 증빙이 다음 Playwright 실행에서 삭제되지 않는다.

## CI 증빙

기존 read-only CI에 전체 연결 리허설과 archive-release-<run_id> 아티팩트를 추가했다. test-results/archive-release-result.json에는 검사 시각·실제 checkout 커밋/트리·추적 파일 변경 여부·Node/Chromium·스키마 판정·검사/정리 성공만 담는다. DB URL·암호·Basic 헤더·가격 원문을 넣지 않는다. 성공 아티팩트는 7일 보관하며 운영 백업이 아니다.

CI는 PR 임시 병합 checkout을 검사할 수 있으므로 결과의 sourceCommit/sourceTree와 실제 배포할 커밋/산출물을 대조한다. 브랜치 변경 또는 병합 후 최종 릴리스 SHA의 CI를 다시 확인한다. dirty=true 로컬 증빙은 커밋된 최종 후보 증빙으로 간주하지 않는다. 소스 커밋 고정만으로 Node/Docker 기반 이미지의 비트 단위 재현성까지 보장하지 않으며 실제 전환 때 이미지 ID/digest도 별도 기록한다.

## 실제 전환 순서 — 이번 작업에서는 미실행

1. PR #33→#34→DAY 22 순서로 의존 관계를 정리한다. 부모 병합 후 자식 대상을 dev로 변경하고 필요한 통합 CI를 확인한다. dev→main PR은 명시적 병합 요청이 있을 때 merge commit으로 진행한다.
2. 배포 후보 SHA, 웹/API의 동일 검증 버전, 기존 정상 버전과 이미지 ID, 대상 호스트/포트·DB·설정 위치를 기록한다. 공개 Mock과 개인 분석의 환경 변수를 분리한다. 공개에는 ENABLE_PRIVATE_ARCHIVE_UI/PRIVATE_ARCHIVE_API_URL/KIS 키를 넣지 않는다.
3. 기존 [DAY 16 백업·일회용 복원](day16-backup.md)을 대상으로 확인한다. 체크섬·manifest·복원 검증·외부 환경/권한 보존이 준비되기 전에 운영 DB 변경을 진행하지 않는다. 이번 로컬 백업 검증은 별도 합성 DB에서 수행했으며 운영 백업을 새로 실행한 것이 아니다.
4. 승인된 유지보수 구간에 기존 수집/백업 작업과 조율한다. 새 API 런타임의 check가 false이면 새 개인 UI로 전환하지 않는다. 알려진 v1→v2인 경우에만 백업 후 승인된 별도 migrate를 실행한다. 미래 버전/변경된 사용자 제약이면 원인을 검토하며 삭제로 맞추지 않는다.

```sh
# 다음 명령은 승인 후 실제 후보 버전의 API 런타임에서만 사용한다.
node apps/api/dist/archive/cli.js check
# false를 자동 수정하지 않는다. v1→v2 전환이 승인됐을 때만:
node apps/api/dist/archive/cli.js migrate
node apps/api/dist/archive/cli.js check
```

5. 새 API와 새 개인 웹을 기존 서비스와 다른 내부 주소/포트에서 먼저 확인한다. Basic 인증, read-only BFF, 검색·영문 코드·차트·관심종목·기간·재시도와 실제 대상의 저장 일봉 범위를 확인한다. 일봉을 실시간 시세로 표시하지 않는다. 새 UI와 구형 API를 혼합하지 않는다.
6. 별도 전환 승인 후 개인 접근 경계/TLS/프록시를 새 웹/API 쌍으로 변경한다. 공개 Mock REST/WebSocket·관심/가상 포트폴리오를 회귀 확인한다. 운영 확인 전 기존 정상 버전·DB 볼륨·고정 cron 스크립트를 삭제하지 않는다.

## 중단과 복구

- 사전 검사·인증·데이터 계약 실패: 전환을 중단하고 기존 정상 서비스 유지. 키 재발급·테이블 삭제·볼륨 삭제로 해결하지 않는다.
- v2 마이그레이션: 스키마 변경과 기존 curated 30종목의 ON CONFLICT DO NOTHING 시드를 하나의 트랜잭션으로 묶었다. 하나라도 실패하면 전체 롤백한다. 없는 기본 종목은 추가하지만 기존 메타데이터·일봉을 덮어쓰지 않는다. 성공한 추가형 v2 스키마를 코드 복구 때문에 자동으로 v1로 되돌리거나 master_as_of를 삭제하지 않는다.
- 웹/API 오류: 검증된 직전 호환 웹/API 쌍으로 접근 경로를 되돌린다. DAY 17~19의 숫자 코드 API를 새 UI·영문 코드 계약과 호환된다고 가정하지 않는다. 실제 이전 이미지로의 되돌리기와 전환 시간은 이번에 실증하지 않았으며 별도 전환 리허설이 필요하다.
- DB 손상: 기존 [복원 검증 절차](day16-backup.md)로 새 일회용 DB의 지문을 먼저 확인한다. 운영 원본을 덮어쓰는 복원이나 서비스 DB 교체는 별도 복구 결정이며 이번 자동화가 수행하지 않는다. 같은 호스트 백업의 재해 복구 한계도 유지한다.

이 문서는 릴리스 승인 또는 운영 반영 완료 보고가 아니다. 운영 check·마이그레이션·실데이터 브라우저 확인·TLS/접근 경로 전환·실제 이미지 롤백은 미실행이다.

검토 중 기존 migrate가 스키마를 먼저 커밋하고 시드를 별도로 저장하던 부분 적용 문제를 실제 제약 오류로 재현했다. 수정 후 스키마·기본 시드가 같은 트랜잭션에서 취소되는 회귀를 확인한다. 이는 명시적 migrate의 실패 원자성을 보완한 것이며 check는 여전히 쓰기를 하지 않는다.

## 로컬 검증 기록

성공: format:check·lint·typecheck·단위99개·production build·공개 E2E43개·개인 E2E35개·PostgreSQL/Swagger 통합·별도 합성 DB 백업/일회용 복원·전체 연결 리허설. 마이그레이션 후 시드 실패의 부분 적용 문제는 수정 전 실패를 재현하고 수정 후 전체 롤백을 검증했다. 최종 실패 검사는 없다. Docker 공개 이미지 검증·최종 checkout의 추가 회귀와 증빙 업로드는 PR CI에서 확인한다. 운영 서버/DB에는 사전 검사·변경·수집·전환을 실행하지 않았다.
