# 살껄말껄 (베타, 옛 이름 daymarket)

"그때 샀다면 지금 얼마일까?"를 원화와 환율까지 반영해 계산합니다.
웹: https://loopyjo-beep.github.io/daymarket/

## 들어 있는 것
| 파일 | 하는 일 |
|---|---|
| `index.html` | 화면 전체. 웹과 앱이 같은 파일을 씁니다 |
| `scripts/fetch-prices.mjs` | 지원 종목 19개의 일별 종가를 `data/prices/`에 저장 |
| `scripts/fetch-usdkrw.mjs` | 한국은행 ECOS 원/달러 매매기준율을 `data/usdkrw.json`에 저장 |
| `.github/workflows/update-prices.yml` | 시세 수집을 평일 한국 시간 14:10에 자동 실행 |
| `.github/workflows/update-fx.yml` | 환율 수집을 평일 12:10, 18:10에 자동 실행 |
| `.github/workflows/android.yml` | 안드로이드 앱 빌드. 테스트용 APK를 Releases에 올림 |
| `package.json`, `capacitor.config.json`, `assets/` | 안드로이드 앱 설정과 아이콘 |

## 데이터 출처
| 항목 | 출처 | 비용 | 범위 |
|---|---|---|---|
| 국내 주가 | 한국거래소(KRX) OPEN API 유가증권·코스닥 일별매매정보(2027-01-29 종료 예정) → 이후 공공데이터포털 금융위원회_주식시세정보(공공누리 제1유형, 출처표시) | 무료(KRX 키당 하루 10,000건, 공공데이터포털 개발계정 하루 10,000건) | KRX 2010년 1월 ~, 공공데이터포털 시작일 미확인 |
| 미국 주가 | Tiingo(무료 플랜, 내부 사용만 허용). 키가 없으면 Marketstack | 무료 / Marketstack Basic 월 9.99달러 | 2000년 1월(상장 이후) ~ 전 거래일 |
| 환율 | 한국은행 ECOS 매매기준율, 없으면 ECB(Frankfurter) | 무료 | 2010년 이후 |

- 모든 주가는 종가 기준이고, 배당은 넣지 않았습니다.
- 액면분할 보정: 미국은 Tiingo(또는 Marketstack)가 주는 분할 배수를 씁니다. 국내는 하루 가격제한폭(±30%)을 넘는 변화를 분할·병합으로 판단해 보정합니다. 보정한 날짜는 Actions 로그에 남습니다.
- 시세 파일이 없는 종목은 가상 주가로 계산하고, 결과 화면에 "실제 주가가 아니에요"라고 표시합니다.
- KRX OPEN API 약관: 비상업 목적으로만 쓸 수 있고 제3자 제공이 금지되며, 화면에 "한국거래소 통계정보"를 사용한 결과임을 명시해야 합니다(화면 하단 출처에 표시). 광고·구독 등 수익화 전에는 KRX·코스콤 정보이용계약을 따로 확인해야 합니다.

## 공개 범위와 데이터 원칙 (베타 기간)
- 지금은 수요 확인(PMF) 단계라 무료 공식 API만 씁니다. 크롤링은 하지 않습니다.
- 광고·유료 기능을 붙이기 전, 또는 언론·대형 커뮤니티 노출이나 월 방문 1,000회를 넘기기 전에 상업 이용이 되는 유료 데이터로 바꿉니다.
- 화면 하단 출처 표기를 지우지 않습니다. 데이터 제공처가 요청하면 해당 데이터를 바로 내립니다.

## 브랜드·공유 미리보기·정책 파일
| 파일 | 하는 일 |
|---|---|
| `og.png` | 카카오톡·SNS에 링크를 붙였을 때 뜨는 미리보기 이미지(1200×630) |
| `favicon-32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `manifest.webmanifest` | 브라우저 탭 아이콘, 홈 화면에 추가했을 때의 아이콘과 이름 |
| `privacy.html` | 개인정보 처리방침·이용 안내·문의. Play 스토어 등록에 필요한 주소 |
| `CLAUDE.md` | Claude Code가 작업을 시작할 때 읽는 규칙과 구조 설명 |

## 저장소에 등록할 비밀값
Settings > Secrets and variables > Actions > New repository secret

| 이름 | 어디서 받나 | 없으면 |
|---|---|---|
| `KRX_AUTH_KEY` | openapi.krx.co.kr 회원가입 → 인증키 신청 → 승인 후 "유가증권 일별매매정보", "코스닥 일별매매정보" API 이용 신청 | 국내 종목이 가상 주가로 남음 |
| `TIINGO_KEY` | tiingo.com 무료 가입 → 우측 상단 계정 메뉴 → API → Token 복사. 미국 종목은 이 키를 우선 사용(상장 이후 전체 종가). 무료·개인 플랜은 내부 사용만 허용되므로 공개 출시 전 라이선스 확인 | 아래 Marketstack 키로 대체, 둘 다 없으면 미국 종목이 가상 주가로 남음 |
| `MARKETSTACK_KEY` | marketstack.com 대시보드의 API Access Key(무료 1년, Basic 10년). `TIINGO_KEY`가 없을 때만 사용 | 미국 종목이 가상 주가로 남음 |
| `ECOS_KEY` | ecos.bok.or.kr/api 인증키 신청 | 환율은 ECB 기준으로 표시 |
| `DATA_GO_KR_KEY` | data.go.kr 로그인 → "금융위원회_주식시세정보" 활용신청(자동승인) → 마이페이지 활용신청 현황의 일반 인증키 **Decoding** 값 | KRX 종료(2027-01-29) 뒤 국내 시세가 갱신되지 않음 |

키를 등록한 뒤 Actions 탭에서 update-prices, update-fx를 한 번씩 수동 실행하면 데이터가 생깁니다. 국내 첫 실행은 2010년부터 받느라 1시간 안팎 걸릴 수 있습니다.

## 안드로이드 앱
- 코드를 올릴 때마다 Actions의 android가 자동으로 돌고, Releases의 "안드로이드 테스트 빌드"에 `salkkeolmalkkeol-debug.apk`가 올라갑니다.
- 휴대폰에서 그 파일을 받아 설치하면 됩니다. 설치할 때 "출처를 알 수 없는 앱 허용"을 한 번 켜야 합니다.
- 앱은 화면만 안에 들어 있고, 시세·환율은 위 웹 주소에서 매번 받아 옵니다. 데이터가 갱신되면 앱을 다시 설치하지 않아도 반영됩니다.

### Play 스토어에 올리려면 (나중에)
1. Google Play 개발자 계정(US$25, 한 번만)
2. 서명 키를 만들어 비밀값 4개 등록: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. 등록하면 android 빌드가 스토어용 `salkkeolmalkkeol-release.aab`도 만듭니다(Actions 실행 결과의 Artifacts).
3. 2023-11-13 이후 만든 개인 계정은 테스터 12명이 14일 연속 참여하는 비공개 테스트를 거쳐야 정식 출시를 신청할 수 있습니다.
4. 신규 앱은 Android 16(API 36) 이상을 대상으로 해야 합니다. 이 프로젝트는 Capacitor 8로 API 36을 대상으로 빌드합니다.
