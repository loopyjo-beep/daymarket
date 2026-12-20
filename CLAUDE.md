# 살껄말껄(옛 이름 daymarket) 작업 규칙 (Claude Code가 세션 시작 때 읽는 파일)

## 이 프로젝트
- "그때 샀다면 지금 얼마일까?"를 원화로 계산하는 웹 서비스(베타)다. 미국 주식은 손익을 주가 몫과 환율 몫으로 나눠 보여 준다.
- 운영자는 비개발자 1인 창업자다. 설명은 쉽게 하고, 코드 수정·확인·배포는 Claude가 직접 한다.
- 지금은 수요 확인(PMF) 단계다. 기능을 늘리기보다 측정과 검증을 먼저 한다.
- 전략·리서치·결정 로그 원본은 claude.ai 프로젝트 "daymarket 서비스 프로젝트(스타트업)"에 있다. 이 저장소는 공개 저장소라 개발에 필요한 요약만 둔다.

## 정해진 제품 방향 (바꾸려면 사용자 확인)
- 주력: 환율 성적표. 미국 주식 원화 손익을 주가 몫·환율 몫·환전 비용으로 나누고, 본전 환율과 대안(환헤지 가정, 나눠서 환전)을 비교한다.
- 보조: 범용 "그때 샀다면" 계산기(타임머신), 대결, 보관함.
- 1차 고객: 고환율 구간(1,450~1,550원대)에 미국 주식을 산 투자자.
- 웹 먼저. 안드로이드 앱은 이용 데이터를 보고 정한다.
- 서비스 이름은 '살껄말껄'이다(2026-12-19 확정). '껄'은 일부러 쓴 비표준 표기다(맞춤법 표준은 '-ㄹ걸'). 저장소 이름, 웹 주소, 저장 키에 남은 daymarket은 그대로 둔다.

## 구조
- `index.html`: 화면 전체(HTML·CSS·JS 한 파일). 웹과 앱이 같은 파일을 쓴다.
- `data/prices/<종목>.json`, `data/prices/index.json`: 시세. `data/usdkrw.json`: 한국은행 환율. 모두 Actions가 만든다.
- `scripts/fetch-prices.mjs`: 국내는 KRX OPEN API로 2010년부터 받되, KRX가 종료되는 2027-01-29 뒤(`KRX_UNTIL`)나 KRX 키가 없으면 공공데이터포털 금융위원회_주식시세정보(`_V3`)로 이어받는다. 국내 과거 수집은 210분이 지나거나 호출 9,000회에 닿으면 저장하고 멈추며, 이어받으려면 backfill을 고르지 않고 다시 실행한다(backfill=kr은 처음부터 다시 받는다). 미국은 Marketstack(무료 1년·비상업, Basic 10년·상업). Tiingo는 화면 표시 라이선스 비용 때문에 쓰지 않는다(2026-12-21).
- `scripts/fetch-usdkrw.mjs`: 한국은행 ECOS 원/달러 매매기준율.
- `scripts/build-web.mjs`: 앱에 넣을 `www/`를 만든다. 새 정적 파일을 앱에서도 써야 하면 여기 FILES에 넣는다.
- `.github/workflows/`: update-prices(평일 14:10 KST), update-fx(평일 12:10·18:10 KST), android(디버그 APK를 Releases "android-latest"에 올림).
- 배포: main에 push하면 GitHub Pages가 https://loopyjo-beep.github.io/daymarket/ 에 1~3분 뒤 반영한다.
- 공유 미리보기 `og.png`, 아이콘 `favicon-32.png`·`apple-touch-icon.png`·`icon-192.png`·`icon-512.png`, `manifest.webmanifest`, 정책 페이지 `privacy.html`.

## 계산 규칙 (index.html)
- 환율 순서: `data/usdkrw.json`(ECOS) → Frankfurter(ECB) → 가상 환율(경고 표시).
- `EX_SPREAD = 0.005`: 살 때 기준율 × 1.005, 팔 때 × 0.995.
- 액면분할: 시세 파일은 원래 종가 `c`와 `splits`를 저장하고, 화면이 읽을 때 보정한다.
- 시세 파일이 없는 종목은 가상 시세(MockProvider)로 계산하고 상단 배지에 표시한다. 가상 시세를 실제처럼 보이게 만들지 않는다.
- 환율 성적표(`fxrCompute`): U0 = K / r0e, r1e = r1b × (1 − s), 주가 몫 = (U1 − U0) × r0b, 환율 몫 = U1 × (r1b − r0b), 나머지 = 환전 비용, 본전 환율 = K / (U1 × (1 − s)), 환헤지 가정 = K × U1 / U0.

## 하지 않는 것
- API 키·비밀번호·토큰을 코드, 커밋, 채팅에 넣지 않는다. 비밀값은 사용자가 GitHub Secrets에 직접 등록한다(`KRX_AUTH_KEY`, `DATA_GO_KR_KEY`, `MARKETSTACK_KEY`, `ECOS_KEY`).
- 네이버·구글 금융 화면을 긁는 크롤링을 하지 않는다. 무료 공식 API만 쓴다.
- 화면 하단 출처 표기를 지우지 않는다.
- 투자 권유로 읽힐 문구를 쓰지 않는다("사세요", "파세요", "추천 종목", "수익 보장", "지금이 기회" 등). 결과는 "지난 가격으로 계산한 가상 결과"로 표현한다.
- localStorage 키(`daymarket_saved_v1`, `daymarket_fxr_v1`, `daymarket_last_visit`) 이름을 바꾸지 않는다. 바꾸면 사용자가 저장한 결과가 사라진다.
- 이메일 등 개인정보를 받는 기능을 붙이기 전에 `privacy.html`을 먼저 고치고 사용자 확인을 받는다.

## 데이터 원칙 (2026-11-21 결정)
- 무료 공식 API로 수요를 확인한다. 광고·유료 기능을 붙이기 전, 또는 언론·대형 커뮤니티 노출이나 월 방문 1,000회를 넘기기 전에 상업 이용이 되는 유료 데이터로 바꾼다.
- 데이터 제공처가 요청하면 해당 데이터를 바로 내린다.
- 금융위원회_주식시세정보는 2026-12-17부터 공공누리 제1유형(출처표시)이다. 출처를 밝히면 상업 이용도 된다. 단, KRX OPEN API로 받은 과거 구간에는 KRX 약관(비상업, 제3자 제공 금지)이 적용된다.
- 공공데이터포털 키는 일반 인증키의 Decoding 값을 쓴다(스크립트가 한 번 인코딩한다).

## 작업 방식
- 수정한 뒤 확인: `python3 -m http.server 8000`으로 띄워 브라우저로 보거나, headless Chrome으로 콘솔 오류와 화면을 확인한다.
- 시세 수집 로컬 실행: 키를 환경변수로 넣고 `node scripts/fetch-prices.mjs`(키가 없으면 건너뛴다).
- 커밋 메시지는 한국어로, 무엇을 왜 바꿨는지 한 줄로 쓴다. 기능 하나에 커밋 하나.
- 큰 변경(화면 구조, 계산식, 데이터 출처)은 사용자에게 계획을 먼저 보여 준다.
- 측정 이벤트를 추가하면 index.html의 "v6: 측정" 주석 목록에도 적는다.

## 이름을 다시 바꿀 때
1. `index.html`: `<title>`, `og:site_name`, `.logo` 글자, `BRAND` 상수
2. `manifest.webmanifest`: `name`, `short_name`
3. `privacy.html`: 제목과 본문의 이름
4. `capacitor.config.json`: `appName`. `appId`(현재 `io.github.loopyjobeep.salkkeolmalkkeol`)는 Play 스토어 등록 전까지만 바꿀 수 있다(등록 후 바꾸면 다른 앱으로 취급된다).
5. `.github/workflows/android.yml`, `README.md`의 이름, `og.png` 이미지
- 저장 키는 그대로 둔다.
- 저장소 이름을 바꾸면 웹 주소도 바뀐다. 이름을 정한 뒤 도메인을 사서 연결하는 편이 낫다.

## 사용자에게 설명할 때
- 사실·추론·가정을 나누고, 확인하지 못한 것은 "미확인"으로 쓴다.
- 금액은 원 단위 정수로 쓴다. 환율과 수익률(%)은 소수를 쓴다.
- 칭찬이나 맞장구로 시작하지 않는다. 근거 → 리스크 → 검증 방법 순서로 쓴다.
