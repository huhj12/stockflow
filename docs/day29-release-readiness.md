# DAY 29 운영 반영 준비와 이미지 롤백 검증

## 완료 범위

DAY28 PR46을 dev로 병합하고 main 통합 PR47을 CI/리뷰 성공 후 병합했다. 이후 codex/day29-release-readiness에서 운영 준비를 진행했다. 기존 미추적 apps/web/AGENTS.md는 보존한다. 실제 서버 교체·운영 마이그레이션·KIS 수집/주문은 실행하지 않았다.

현재 운영은 DAY23 source 78887b878045c011a7a51b0082a487424f64eb17의 웹/API 이미지와 v2 PostgreSQL이다. 기존 80/4500 프록시·수집·백업 일정·보호 환경을 유지한다. Git 병합과 운영 배포는 구분한다.

## 운영 데이터의 읽기 전용 확인

2026-12-10 기존 DAY16 스크립트로 실제 운영 DB 백업과 새 일회용 DB 복원/manifest 일치를 확인했다. 실제 DB에 복원하지 않았다. 백업 묶음 ID와 해시는 보호된 서버 증빙에 보관하고 덤프·가격·계좌·키를 Git/채팅에 넣지 않는다.

기존 운영 API의 check는 requiredVersion2/latestVersion2/compatible=true였다. 별도 후보 API 이미지의 check는 같은 운영 DB에서 READ ONLY로 requiredVersion4/latestVersion2/compatible=false를 반환했다. 전후 종목·일봉·수집 기록·랭킹 행 수와 지문은 일치했다. 마이그레이션은 필요하지만 자동 실행하지 않는다. 기존 보호 설정 파일을 직접 참조했으며 암호를 새 파일로 복제하지 않았다.

## 재현 가능한 이미지 리허설

npm run test:upgrade:images는 네 개의 명시적 이미지 변수를 요구한다.

- UPGRADE_CANDIDATE_API_IMAGE / UPGRADE_CANDIDATE_WEB_IMAGE
- UPGRADE_BASELINE_API_IMAGE / UPGRADE_BASELINE_WEB_IMAGE

API/웹 각각의 Git revision label40자리와 이미지 ID를 기록하며, 한 쌍의 revision이 일치해야 한다. 로컬은 기존 운영 이미지 자체를 읽기 전용으로 재사용한다. CI는 pinned DAY23 source를 별도 checkout하고 git archive의 추적 파일만으로 baseline/candidate 이미지를 빌드한다. .env·미추적 파일·Git 인증을 컨텍스트에 넣지 않는다.

테스트는 UUID 접두어의 일회용 Docker 컨테이너/네트워크만 생성·정리한다. DB/API/웹은 internal network에만 연결해 외부 통신을 차단한다. 호스트에서 브라우저로 보려면 Docker internal network의 직접 포트 게시가 지원되지 않으므로, 고정 upstream만 있는 Nginx gateway를 별도 bridge와 internal network에 연결하고127.0.0.1 포트만 게시한다. gateway에는 DB/인증 환경변수를 전달하지 않는다. 브라우저도 해당 origin 외 요청을 차단하며 증빙에 외부 요청0을 요구한다.

실제 키는 주입하지 않고 fixture DB/password와 합성 KIS 행만 사용한다. 운영 DB/네트워크/프록시/컨테이너를 입력으로 받거나 조회하지 않는다. Windows는 기존 WSL Docker를, Linux CI는 native Docker를 사용한다. Chromium은 기존 Playwright 설치를 재사용한다.

## 검증 행렬

| 단계                       | 확인                                                                       |
| -------------------------- | -------------------------------------------------------------------------- |
| 구버전 이미지가 만든 v2 DB | 구버전 migrate/check 성공·합성 일봉/실행 기록 생성                         |
| v2 백업과 새 DB 복원       | pg_dump custom→별도 DB pg_restore, 기존 행 수/지문 일치                    |
| 후보 이미지의 v2 사전 검사 | required4/latest2 거부, 데이터 불변                                        |
| 후보 이미지 v2→v4          | 명시적 migrate/check 성공, 기존 행 보존·신규 claim0                        |
| 후보 이미지의 복구 계획    | 키 없이 READ ONLY 계획 성공·데이터 불변, 적용 없음                         |
| 신 웹/API + v4             | 익명401·인증·저장 일봉 차트·기간 변경·브라우저 오류0                       |
| 구 웹/API + v4             | 기존 개인 조회/차트는 동작하지만 구 CLI check는 v4 거부                    |
| 구 웹/API + 복원 v2        | 같은 loopback 진입 포트에 재생성·DB 주소 전환 후 조회/차트와 구 check 성공 |
| 정리                       | 테스트 컨테이너·볼륨·네트워크 제거 후에만 PASS 증빙 저장                   |

증빙은 test-results/upgrade-images-result.json과 CI artifact에 남긴다. 이전 보고서는 시작 시 제거하며 실패/정리 실패를 성공으로 표현하지 않는다. DB dump는 fixture에 한정하고 메모리 안에서만 다룬다. 보고서에는 원문 응답·덤프·인증·스크린샷을 저장하지 않는다.

## 롤백의 실제 한계

구 이미지가 추가형 v4 테이블을 무시하고 읽을 수 있다는 사실은 전체 호환성을 의미하지 않는다. 구 check는 미래버전4를 거부한다. 따라서 **신규 DB를 그대로 두고 구 이미지로 교체하는 것만으로 완전한 롤백을 보장하지 않는다.**

완전한 구버전 조합 검증은 별도로 복원한 v2 DB에 구 웹/API를 연결한 결과다. 운영에서 이 경로를 선택하면 백업 이후 일봉/진단/claim 등 새 쓰기를 어떻게 보존·대사할지 결정해야 한다. KIS 호출처럼 외부에서 이미 일어난 행위는 DB 복원으로 취소되지 않는다. v4 DB와 백업을 자동 삭제하거나 운영 DB에 덮어쓰지 않는다.

이번 리허설은 이미지 쌍 교체와 격리 DB routing이다. 실제 운영 Nginx/TLS/DNS 전환·수집 스케줄 일시 중지/재개·운영 장애 중 복원은 실행하지 않았다. 복원 시점의 데이터 손실 허용치(RPO)나 복구 시간(RTO)을 측정했다고 주장하지 않는다.

## 다음 운영 반영 전 점검

1. 승인 대상 Git commit/이미지 ID와 public/private API origin을 고정하고 public 웹은 기존80, private 웹은4500 설정으로 빌드한다.
2. 수집/백업 실행 시각과 겹치지 않게 작업 창을 잡고, 새 백업·복원 및 DB 지문 기준을 확정한다. 스케줄 변경 자체는 별도 실행 범위다.
3. v2→v4 이행과 후보 포트 기동, 인증된 조회·진단 API·차트·공개 Mock WS를 검증한 뒤에만 프록시를 전환한다.
4. 구버전 복원 DB 경로와 백업 이후 쓰기/claim 대사 정책을 검토한다. 정책 미확정이면 롤백 준비 완료로 간주하지 않는다.
5. 운영 변경/실제 재수집은 사용자의 명시적 승인 후 수행한다. 이번 DAY29는 준비·검증까지만 완료한다.

## 로컬 검증

format:check, lint, typecheck, 단위 테스트165개, 프로덕션 build, 공개 E2E43개, 개인 E2E43개가 통과했다. E2E 기본 포트는 기존 개발 서버가 사용 중이어서 첫 실행은 시작하지 못했고, 기존 서버를 유지한 채 별도3500/4300 포트로 재빌드·재실행했다. 기존 운영 공개 프록시의 웹·REST/CORS·Mock WebSocket smoke도 통과했다. 이미지 교체 검증은 합성 데이터와 일회용 DB에 한정한다. 최종 CI 및 리뷰 결과는 PR에서 확인한다.
