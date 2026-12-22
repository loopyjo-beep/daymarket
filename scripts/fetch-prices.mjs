// 일별 종가를 받아 data/prices/ 에 저장한다.
// 실행: KRX_AUTH_KEY=... MARKETSTACK_KEY=... node scripts/fetch-prices.mjs
//
// 국내(2026-12-22부터): 상장 중인 코스피·코스닥 전 종목. 날짜 하나에 시장 전체가 오므로 날짜마다 2번 호출한다.
//   출처: 한국거래소(KRX) OPEN API 유가증권·코스닥 일별매매정보(2010년~, 2027-01-29 종료, 키당 하루 10,000건).
//         그 뒤나 KRX 키가 없으면 공공데이터포털 금융위원회_주식시세정보(날짜별 전 종목, 1,000줄씩 나눠 받음).
//   저장: data/prices/kr/days.json  {"d":[거래일...]}  모든 종목이 같이 쓰는 달력
//         data/prices/kr/<종목>.json {"v":2,"code","name","market","i0":달력 위치,"c":[원래 종가, 빈 날 null],"splits":[[날짜,배수,종류,메모]...]}
//         data/prices/kr/list.json   {"s":[[종목,이름,P(코스피)|Q(코스닥),첫날,시가총액(억원),상장폐지 추정일 또는 0]...]} 시가총액 큰 순
//   기업 행사 보정: 거래소의 전일대비는 기업 행사 날 '기준가' 대비라서, 기준가 = 종가 - 전일대비 가 전날 종가와 다르면
//         그 비율(전날 종가 ÷ 기준가)만큼 그 전 가격을 나눠 맞춘다(액면분할·병합·무상증자·주식배당·유상증자 권리락).
//         분할·병합은 상장 주식 수 비율이 깔끔한 비율(5배, 1/10 등)이면 그 값을 쓴다(기준가는 호가 단위 반올림으로 4.99처럼 나옴).
//         인적분할은 그날 새로 상장한 회사 주식(같은 종류 주식, 주식 수·액면 비율, 이름으로 찾음, 4개 회사까지)을 그날 종가로 원래 종목에 다시 넣은 것으로 계산한다.
//         자사주에 신설 회사 주식을 주지 않아 신설 주식 수가 모자라면 주주 1주가 받은 몫(액면 비율 × 줄어든 비율)으로 계산한다.
//         현금배당은 기준가를 바꾸지 않으므로 보정하지 않는다(2023-12-27 삼성전자로 확인).
//   종류: R 권리락(주식 수 그대로, 기준가만 바뀜) · S 분할·병합 · D 인적분할 · X 비율 확인 필요(거래소 기준가 비율을 씀)
//   판정 규칙을 바꾸면 KR_RULES를 올리고 backfill=kr로 다시 받는다. 다시 받는 동안은 kr-build에 쓰고 다 받으면 kr과 바꾼다
// 미국: MARKETSTACK_KEY로 Marketstack v2 /eod를 쓴다(무료: 1년·비상업, Basic: 10년·상업 이용). 2026-12-21 결정.
//       TIINGO_KEY가 있으면 Tiingo를 먼저 쓰는 코드가 남아 있지만, 화면 표시 라이선스 비용 때문에 키를 등록하지 않는다.
//       저장 형식: data/prices/<종목>.json {"symbol","market","source","updated","d":[날짜...],"c":[원래 종가...],"splits":[[날짜,배수]...]}
// 분할은 가격을 고치지 않고 splits에만 적는다. 화면이 읽을 때 그 전 가격을 배수로 나눠 맞춘다.
import { readFile, writeFile, mkdir, unlink, rm, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const SYMBOLS = [
  ['AAPL', '애플', 'US'], ['MSFT', '마이크로소프트', 'US'], ['NVDA', '엔비디아', 'US'],
  ['TSLA', '테슬라', 'US'], ['AMZN', '아마존', 'US'], ['GOOGL', '알파벳(구글)', 'US'],
  ['META', '메타', 'US'], ['QQQ', '인베스코 QQQ', 'US'], ['SPY', 'SPDR S&P500', 'US'], ['SCHD', '슈왑 미국배당', 'US'],
];

const DIR = 'data/prices';
const KR_KEY = process.env.DATA_GO_KR_KEY;
const KRX_KEY = process.env.KRX_AUTH_KEY;
const KRX_BASE = process.env.KRX_BASE || 'https://data-dbg.krx.co.kr/svc/apis/sto';
const KRX_START = process.env.KRX_START || '2010-01-04';
// KRX OPEN API는 2027-01-29에 종료된다(KRX 공지 2026-12-14). 그 뒤에는 공공데이터포털(금융위원회_주식시세정보)로 이어서 받는다
const KRX_UNTIL = process.env.KRX_UNTIL || '2027-01-29';
const KRX_MAX_CALLS = +(process.env.KRX_MAX_CALLS || 9000);
// 워크플로 제한 시간(240분)에 걸리면 커밋 단계가 돌지 않아 받은 것이 모두 사라진다. 이 시간이 지나면 저장하고 멈춘다
const KRX_MAX_MINUTES = +(process.env.KRX_MAX_MINUTES || 210);
const T0 = Date.now();
const US_YEARS = +(process.env.US_YEARS || 10);
const US_KEY = process.env.MARKETSTACK_KEY;
const TIINGO_KEY = process.env.TIINGO_KEY;
const TIINGO_BASE = process.env.TIINGO_BASE || 'https://api.tiingo.com';
const US_START = process.env.US_START || '2000-01-01'; // 환율 데이터 시작(2000)에 맞춤. Tiingo는 이 날짜와 상장일 중 늦은 날부터 준다
// 공공데이터포털 주소는 버전이 바뀐다(2026-12 기준 _V3). 앞에서부터 시도해 응답하는 주소를 쓴다
const KR_BASES = [process.env.KR_BASE, 'https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3', 'https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService'].filter(Boolean);
let KR_BASE = KR_BASES[0];
const US_BASE = process.env.US_BASE || 'https://api.marketstack.com/v2';
const KR_START = process.env.KR_START || '2020-01-01';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mask = s => s.replace(/(serviceKey|access_key)=[^&]+/g, '$1=***');

async function getJSON(url, label, headers = {}) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
      const text = await r.text();
      let j; try { j = JSON.parse(text); } catch { throw new Error(`JSON 아님 (HTTP ${r.status}): ${text.slice(0, 200)}`); }
      if (!r.ok) { const e = new Error(`HTTP ${r.status}: ${JSON.stringify(j).slice(0, 300)}`); e.status = r.status; e.body = j; throw e; }
      return j;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500 && e.status !== 429) break; // 키·요금제 오류는 재시도해도 같다
      console.warn(`  재시도 ${i + 1}/3 ${label}: ${e.message}`);
      await sleep(3000 * (i + 1));
    }
  }
  lastErr.message = `${label} 실패: ${lastErr.message} (${mask(url)})`;
  throw lastErr;
}

async function load(sym) {
  try { return JSON.parse(await readFile(`${DIR}/${sym}.json`, 'utf8')); } catch { return null; }
}

function merge(prev, rows) {
  const m = new Map();
  if (prev) prev.d.forEach((d, i) => m.set(d, prev.c[i]));
  for (const [d, c] of rows) if (c > 0) m.set(d, c);
  const d = [...m.keys()].sort();
  return { d, c: d.map(k => m.get(k)) };
}

const num = v => { const x = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) ? x : null; };

// 공공데이터포털: 날짜 하나의 전 종목(코스피·코스닥만). 필드: srtnCd, itmsNm, mrktCtg, clpr, vs(전일대비), lstgStCnt(상장주식수), mrktTotAmt
async function fscRows(d) {
  const rows = []; let calls = 0;
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ serviceKey: KR_KEY, resultType: 'json', numOfRows: '1000', pageNo: String(page), basDt: d.replace(/-/g, '') });
    let j;
    for (;;) {
      try { j = await getJSON(`${KR_BASE}/getStockPriceInfo?${q}`, `KR ${d} p${page}`); calls++; break; }
      catch (e) {
        const next = KR_BASES[KR_BASES.indexOf(KR_BASE) + 1];
        if (page > 1 || !next) throw e;
        console.warn(`공공데이터포털 주소 실패(${e.message}). 다음 주소로 다시 시도: ${next}`);
        KR_BASE = next;
      }
    }
    const head = j?.response?.header;
    if (head && head.resultCode !== '00') throw new Error(`KR ${d}: ${head.resultCode} ${head.resultMsg}`);
    const body = j?.response?.body || {};
    let items = body.items?.item || [];
    if (!Array.isArray(items)) items = [items];
    for (const it of items) {
      const mkt = String(it.mrktCtg || '').toUpperCase();
      if (mkt !== 'KOSPI' && mkt !== 'KOSDAQ') continue;
      rows.push({ code: String(it.srtnCd || '').replace(/\D/g, '').slice(-6), name: String(it.itmsNm || '').trim(), mkt,
        close: num(it.clpr), chg: num(it.vs), shares: num(it.lstgStCnt), cap: num(it.mrktTotAmt) });
    }
    const total = +body.totalCount || 0;
    if (page * 1000 >= total || !items.length) break;
    await sleep(300);
  }
  return { calls, rows };
}

// KRX: 하루치 시장 전체에서 필요한 종목만 고른다. ISU_CD가 표준코드(KR7005930003)로 오는 경우도 처리
const krxCode = it => {
  const a = String(it.ISU_SRT_CD || ''), b = String(it.ISU_CD || '');
  if (/^\d{6}$/.test(a)) return a;
  if (/^\d{6}$/.test(b)) return b;
  if (/^KR7\d{6}/.test(b)) return b.slice(3, 9);
  return a || b;
};
async function krxDay(path, date) {
  const url = `${KRX_BASE}/${path}?basDd=${date.replace(/-/g, '')}`;
  // 일시 오류 한 번에 과거 수집 전체가 멈추지 않도록 세 번까지 시도한다
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { AUTH_KEY: KRX_KEY }, signal: AbortSignal.timeout(60000) });
      const t = await r.text();
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} ${t.slice(0, 200)}`), { status: r.status });
      return JSON.parse(t).OutBlock_1 || [];
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500 && e.status !== 429) break; // 키·권한 오류는 다시 해도 같다
      if (i < 2) { console.warn(`  KRX 재시도 ${i + 1}/2 ${path} ${date}: ${e.message}`); await sleep(3000 * (i + 1)); }
    }
  }
  // http로 바꿔 다시 시도하지 않는다. 인증키가 암호화 없이 오가기 때문(2026-12-21 과거 수집 8,850회가 모두 https로 성공)
  throw lastErr;
}
// KRX: 날짜 하나의 코스피·코스닥 전 종목을 같은 모양으로 바꾼다
async function krxRows(d) {
  const [a, b] = await Promise.all([krxDay('stk_bydd_trd', d), krxDay('ksq_bydd_trd', d)]);
  const norm = mkt => it => ({ code: krxCode(it), name: String(it.ISU_NM || '').trim(), mkt,
    close: num(it.TDD_CLSPRC), chg: num(it.CMPPREVDD_PRC), shares: num(it.LIST_SHRS), cap: num(it.MKTCAP) });
  return { calls: 2, rows: [...a.map(norm('KOSPI')), ...b.map(norm('KOSDAQ'))] };
}

// Tiingo: [{date:"2020-08-31T00:00:00.000Z", close(원래 종가), splitFactor(그날 분할 배수, 평소 1)...}]
// 키는 주소가 아니라 Authorization 헤더로 보낸다(로그에 남지 않게).
async function fetchTiingo(sym, from, to) {
  const q = new URLSearchParams({ startDate: from, endDate: to, format: 'json', resampleFreq: 'daily' });
  const j = await getJSON(`${TIINGO_BASE}/tiingo/daily/${encodeURIComponent(sym.toLowerCase())}/prices?${q}`, `Tiingo ${sym}`,
    { Authorization: `Token ${TIINGO_KEY}`, 'Content-Type': 'application/json' });
  if (!Array.isArray(j)) throw new Error(`Tiingo ${sym} 응답 형식 이상: ${JSON.stringify(j).slice(0, 200)}`);
  const rows = []; const splits = [];
  for (const x of j) {
    const d = String(x.date).slice(0, 10);
    rows.push([d, +x.close]);
    if (x.splitFactor && +x.splitFactor !== 1) splits.push([d, +x.splitFactor]);
  }
  return { rows, splits };
}

async function fetchUS(symbols, from, to) {
  const rows = {}; const splits = {};
  symbols.forEach(s => { rows[s] = []; splits[s] = []; });
  let offset = 0;
  for (;;) {
    const q = new URLSearchParams({ access_key: US_KEY, symbols: symbols.join(','), date_from: from, date_to: to, limit: '1000', offset: String(offset), sort: 'ASC' });
    const j = await getJSON(`${US_BASE}/eod?${q}`, `US offset ${offset}`);
    if (j.error) { const e = new Error(`${j.error.code}: ${j.error.message}`); e.body = j; throw e; }
    const data = j.data || [];
    for (const x of data) {
      const s = x.symbol; if (!rows[s]) continue;
      const d = String(x.date).slice(0, 10);
      rows[s].push([d, +x.close]);
      if (x.split_factor && +x.split_factor !== 1) splits[s].push([d, +x.split_factor]);
    }
    const p = j.pagination || {};
    offset += data.length;
    if (!data.length || offset >= (p.total ?? 0)) break;
    await sleep(500);
  }
  return { rows, splits };
}

function mergeSplits(prev, add) {
  const m = new Map((prev || []).map(([d, r]) => [d, r]));
  for (const [d, r] of add) m.set(d, r);
  return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
}

// 점검용: KRX_PROBE="20180504:stk:005930,20130322:ksq:068270" 이면 그날 원자료에서 해당 종목 줄만 출력하고 끝낸다(아무것도 저장하지 않음)
if (process.env.KRX_PROBE) {
  if (!KRX_KEY) { console.error('KRX_AUTH_KEY 없음'); process.exit(1); }
  for (const spec of process.env.KRX_PROBE.split(',').map(s => s.trim()).filter(Boolean)) {
    const [date, mkt, codes = ''] = spec.split(':');
    const d = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    const rows = await krxDay(mkt === 'ksq' ? 'ksq_bydd_trd' : 'stk_bydd_trd', d);
    console.log(`\n[${d} ${mkt}] ${rows.length}줄, 필드: ${rows[0] ? Object.keys(rows[0]).join(',') : '(없음)'}`);
    const want = codes.split('|');
    for (const it of rows) if (want.includes(krxCode(it))) console.log('  ' + JSON.stringify(it));
    await sleep(200);
  }
  process.exit(0);
}

await mkdir(DIR, { recursive: true });
const today = todayKST();
let index = { symbols: {} };
try { index = JSON.parse(await readFile(`${DIR}/index.json`, 'utf8')); } catch { /* 첫 실행 */ }
const results = { ok: [], fail: [], skip: [] }; const okMap = {};

async function save(sym, name, market, source, merged, splits) {
  if (!merged.d.length) { results.fail.push(`${sym}(데이터 0건)`); return; }
  await writeFile(`${DIR}/${sym}.json`, JSON.stringify({ symbol: sym, name, market, source, updated: new Date().toISOString(), d: merged.d, c: merged.c, splits }));
  index.symbols[sym] = { name, market, source, first: merged.d[0], last: merged.d[merged.d.length - 1], n: merged.d.length };
  okMap[sym] = `${sym} ${merged.d[0]}~${merged.d[merged.d.length - 1]} (${merged.d.length}일)`; results.ok = Object.values(okMap);
}

// 국내: 상장 중인 코스피·코스닥 전 종목
const yesterday = addDays(today, -1);
// 화면이 읽는 폴더(kr)와, 다 받아 둔 데이터가 있는데 처음부터 다시 받을 때 쓰는 폴더(kr-build). 다 받으면 바꿔 끼워서
// 다시 받는 도중에도 화면은 기존 시세를 그대로 쓴다
const KR_LIVE = `${DIR}/kr`, KR_BUILD = `${DIR}/kr-build`;
const readJSON = async p => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; } };
// 기업 행사 판정 규칙 판. 규칙을 바꾸면 올리고, 처음부터 다시 받아(backfill=kr) 과거 행사에도 같은 규칙을 적용한다
const KR_RULES = 3;
// 인적분할 신설 회사 찾기(2판 2026-12-22, 3판 2026-12-23). 2010~2026 과거 수집에서 우연히 같은 날 상장한 회사를 신설 회사로 잘못 붙인 7건
// (CS홀딩스·두산 3종·하이소닉·KPX케미칼·한울앤제주)을 막으려고 아래 조건을 모두 본다.
// 1) 같은 종류 주식: 보통주(코드 끝 0)는 보통주끼리, 우선주는 이름 끝(우·2우B…)이 같은 것끼리
// 2) 주식 수가 맞는다: 남은 비율 + 신설 비율 합이 1·2·5·10…(존속·신설이 같은 비율로 액면을 나눔)이거나,
//    존속 회사 주식이 줄었을 때(남은 비율 < 1) 신설 주식 수 ÷ 줄어든 비율이 액면 비율(1·2·2.5·5·10·12.5·20·25·50·100 또는 그 역수)
// 3) 이름에 겹치는 두 글자가 있다. 이름이 달라도(NAVER→NHN엔터테인먼트, 신세계→이마트) 합이 1에 0.1% 안으로 맞으면 받는다
// 3판에서 더한 것(2판 결과 점검에서 놓친 큰 종목 5건):
// - 신설 회사 4개까지 본다(효성 2018: 효성중공업·효성티앤씨·효성첨단소재·효성화학)
// - 영문 두 글자 이상은 한글 읽기로도 이름을 비교한다(KCC 2020 → 케이씨씨글라스)
// - 자사주에 신설 회사 주식을 주지 않으면 신설 주식 수가 자사주 몫만큼 적다(GS리테일 2024, 삼양홀딩스 2025, 한화 2026 보통주).
//   신설 회사 1개이고 이름이 겹치며 모자란 몫이 15% 미만일 때만 받고, 주주 1주가 받은 몫(액면 비율 × 줄어든 비율)으로 계산한다
const KO_LETTER = { A: '에이', B: '비', C: '씨', D: '디', E: '이', F: '에프', G: '지', H: '에이치', I: '아이', J: '제이', K: '케이', L: '엘', M: '엠', N: '엔', O: '오', P: '피', Q: '큐', R: '알', S: '에스', T: '티', U: '유', V: '브이', W: '더블유', X: '엑스', Y: '와이', Z: '제트' };
const koFlat = s => String(s || '').toUpperCase().replace(/[^0-9A-Z가-힣]/g, '').replace(/[A-Z]/g, ch => KO_LETTER[ch]);
const latinRuns = s => (String(s || '').toUpperCase().match(/[A-Z]{2,}/g) || []).map(koFlat);
const NAME_STOP = new Set(['홀딩', '딩스', '지주', '산업', '전자', '화학', '건설', '제약', '바이', '이오', '그룹', '코리', '리아', '테크', '인터', '에너', '너지', '시스', '스템', '통신', '금융', '증권', '보험', '은행', '케미', '미칼', '스팩', '기업', '인수', '목적', '글로', '로벌', '엔터', '테인', '인먼', '먼트', '반도', '도체', '소재', '머티', '리얼', '얼즈', '코퍼', '퍼레', '레이', '이션', '디스', '스커', '커버', '버리', '대한', '한국', '중공', '공업']);
const grams = s => { const t = String(s || '').toUpperCase().replace(/\(.*\)$/, '').replace(/[^0-9A-Z가-힣]/g, '').replace(/[0-9]*우B?$/, ''); const g = new Set(); for (let i = 0; i + 2 <= t.length; i++) { const x = t.slice(i, i + 2); if (!NAME_STOP.has(x)) g.add(x); } return g; };
const related = (kidName, names) => {
  const k = grams(kidName), kf = koFlat(kidName), kr = latinRuns(kidName);
  return names.some(n => [...grams(n)].some(x => k.has(x)) || latinRuns(n).some(w => kf.includes(w)) || kr.some(w => koFlat(n).includes(w)));
};
const shareClass = (code, name) => /0$/.test(code) ? 'C' : ((String(name || '').replace(/\(.*\)$/, '').match(/(\d?우[A-Z]?)$/) || [])[1] || 'P').replace(/^1우/, '우');
const NICE = [1, 2, 2.5, 5, 10, 12.5, 20, 25, 50, 100];
const niceDev = x => { let best = Infinity; if (x > 0) for (const n of NICE) best = Math.min(best, Math.abs(x / n - 1), Math.abs(x * n - 1)); return best; };
const NICE_ALL = [...NICE, ...NICE.slice(1).map(n => 1 / n)];
// 분할·병합 배수는 상장 주식 수 비율로 정한다. 기준가는 호가 단위로 반올림돼 5가 4.99처럼 나오기 때문(NAVER 2018, 카카오 2021).
// 주식 수 비율이 분할·병합에 쓰는 비율(2~100배, 1/2~1/100, 분모·분자 5 이하 분수)에 0.1% 안으로 맞을 때만 쓰고, 아니면 거래소 기준가 비율을 그대로 쓴다
// (같은 날 전환사채 주식 등이 함께 상장되면 주식 수 비율이 5.09처럼 어긋나므로 그때는 기준가 비율 5가 맞다)
const SPLIT_FRACS = (() => { const c = []; for (let n = 2; n <= 100; n++) c.push(n, 1 / n); for (let p = 1; p <= 5; p++) for (let q = 2; q <= 5; q++) if (p % q) c.push(p / q); return c; })();
const simpleFrac = x => { let best = null, bd = 0.001; for (const v of SPLIT_FRACS) { const dv = Math.abs(x / v - 1); if (dv < bd) { best = v; bd = dv; } } return best; };
// 2026-12-21까지 쓰던 9종목 파일(data/prices/<종목>.json). 전 종목 과거 수집이 끝나면 지운다
const KR_LEGACY = ['005930', '000660', '373220', '005380', '000270', '035420', '035720', '068270', '105560'];
const SRC_KRX = '한국거래소(KRX) OPEN API', SRC_FSC = '금융위원회 주식시세정보(공공데이터포털)';
const useKRX = !!KRX_KEY && today <= KRX_UNTIL;
if (useKRX || KR_KEY) {
  try { await updateKR(useKRX ? 'KRX' : 'FSC'); }
  catch (e) { console.error(`국내 실패: ${e.message}`); results.fail.push('KR'); }
} else { console.warn('KRX_AUTH_KEY, DATA_GO_KR_KEY 모두 없음: 국내 종목 건너뜀'); results.skip.push('KR'); }

async function updateKR(src) {
  const getDay = src === 'KRX' ? krxRows : fscRows;
  const MAX_CALLS = src === 'KRX' ? KRX_MAX_CALLS : +(process.env.KR_MAX_CALLS || 9000);
  const liveSt = await readJSON(`${KR_LIVE}/_state.json`), buildSt = await readJSON(`${KR_BUILD}/_state.json`);
  const liveReady = !!index.kr && liveSt?.v === 2 && !liveSt.backfilling && !!liveSt.last;
  let KRDIR = KR_LIVE, st = liveSt, fresh;
  if (process.env.KR_BACKFILL === '1') {
    fresh = true;
    if (liveReady) { KRDIR = KR_BUILD; st = null; await rm(KR_BUILD, { recursive: true, force: true }); }
  } else if (buildSt?.v === 2 && buildSt.backfilling && buildSt.last) { KRDIR = KR_BUILD; st = buildSt; fresh = false; } // 다시 받기 이어서
  else fresh = !st || st.v !== 2 || !st.last;
  const building = KRDIR === KR_BUILD;
  await mkdir(KRDIR, { recursive: true });
  // 다시 받을 때는 지금 달력에 없는 평일(휴장일)을 건너뛴다(호출 약 360회 절약)
  let known = null, knownLast = null;
  if (building) { const ld = (await readJSON(`${KR_LIVE}/days.json`))?.d; if (ld?.length) { known = new Set(ld); knownLast = ld[ld.length - 1]; } }
  if (building) console.log(`KR: ${fresh ? '처음부터 다시 받기 시작' : '다시 받기 이어서'}(${KR_BUILD}). 다 받을 때까지 화면은 ${KR_LIVE}를 그대로 쓴다`);
  let days = [], seen = new Set(), universe = null, srcs = {}, calls = 0;
  const recs = new Map();
  // 기업 행사 원자료(2026-12-23): 판정 규칙을 고쳐도 처음부터 다시 받지 않고 다시 판정할 수 있게 행사 날의 원래 값을 남긴다.
  // KRX OPEN API는 2027-01-29에 끝나서 그 뒤에는 2010년부터의 원자료를 다시 받을 수 없다.
  // days[날짜] = { e: [[코드, 전 이름, 그날 이름, 전날 종가, 종가, 전일대비, 전날 주식 수, 주식 수]], b: [[코드, 이름, 주식 수, 종가]](그날 처음 보인 종목) }
  const raw = (!fresh && await readJSON(`${KRDIR}/_events.json`)) || { v: 1, from: null, days: {} };
  if (!fresh) {
    days = JSON.parse(await readFile(`${KRDIR}/days.json`, 'utf8')).d;
    seen = new Set(st.seen || []); srcs = st.srcs || {};
    if (st.backfilling && st.universe) universe = new Set(st.universe);
    const L = JSON.parse(await readFile(`${KRDIR}/list.json`, 'utf8'));
    for (const e of L.s) {
      const f = JSON.parse(await readFile(`${KRDIR}/${e[0]}.json`, 'utf8'));
      let last = null; for (let k = f.c.length - 1; k >= 0; k--) if (f.c[k] > 0) { last = f.c[k]; break; }
      recs.set(e[0], { name: f.name, mkt: f.market, i0: f.i0, c: f.c, sp: f.splits || [], last, shares: st.prev?.[e[0]] ?? null, cap: (e[4] || 0) * 1e8 });
    }
  }
  let d;
  if (fresh) {
    // 처음부터 받는다. 받을 종목 = 가장 최근 거래일에 상장돼 있는 종목(그 뒤 새로 상장하는 종목은 매일 실행에서 더한다)
    universe = new Set();
    for (let k = 1, tried = 0; k <= 12 && tried < 6 && !universe.size; k++) {
      const x = addDays(today, -k); const w = new Date(x + 'T00:00:00Z').getUTCDay();
      if (w === 0 || w === 6) continue;
      tried++;
      const got = await getDay(x); calls += got.calls;
      for (const r of got.rows) if (r.code && r.close > 0) universe.add(r.code);
      if (universe.size) console.log(`KR 받을 종목: ${x}에 상장된 ${universe.size}개`);
    }
    if (!universe.size) throw new Error('최근 거래일 시세를 찾지 못함');
    // 거래정지 등으로 그날 시세에 없던 종목도 지금 목록에 살아 있으면(상장폐지 추정일 없음) 같이 받는다(2026-12 모다이노칩 주식 병합 정지)
    const liveList = await readJSON(`${KR_LIVE}/list.json`);
    let kept = 0; for (const r of liveList?.s || []) if (!r[5] && !universe.has(r[0])) { universe.add(r[0]); kept++; }
    if (kept) console.log(`  지금 목록에 있지만 그날 시세에 없는 ${kept}개(거래정지 등)도 받음`);
    d = src === 'KRX' ? KRX_START : KR_START;
  } else d = addDays(st.last, 1);

  let backfilling = fresh || !!st?.backfilling, lastDone = fresh ? null : st.last, nDays = 0, failed = false, pendingFrom = null, nEv = 0;
  // 과거 행사가 어느 규칙 판으로 판정됐는지 남긴다(처음부터 받으면 지금 판, 이어받으면 원래 판을 그대로)
  const rulesFrom = fresh ? KR_RULES : (st.rules || 1);
  if (!fresh && rulesFrom < KR_RULES && !building) console.warn(`  과거 기업 행사는 규칙 ${rulesFrom}판으로 판정됨(지금 ${KR_RULES}판). backfill=kr로 다시 받으면 같은 규칙이 적용된다`);
  const track = code => !universe || universe.has(code);

  // 그날 새로 상장한 종목 중 인적분할 신설 회사를 찾는다(조건은 위 NAME_STOP 설명). 맞는 조합이 여럿이면 이름이 겹치는 쪽, 그다음 오차가 작은 쪽
  const findKids = (e, born) => {
    const { prevShares, rs } = e;
    if (!(prevShares > 0)) return null;
    const pc = shareClass(e.code, e.pname || e.rec.name), names = [e.pname, e.rec.name].filter(Boolean);
    const cand = born.filter(b => b.code !== e.code && b.shares > 0 && b.shares / prevShares <= 60 && shareClass(b.code, b.name) === pc).slice(0, 20);
    let best = null;
    const test = ks => {
      const k = ks.reduce((a, b) => a + b.shares / prevShares, 0), sum = rs + k;
      let dev = Math.min(niceDev(sum) < 0.003 ? niceDev(sum) : Infinity, rs < 0.999 && niceDev(k / (1 - rs)) < 0.005 ? niceDev(k / (1 - rs)) : Infinity), adj = null;
      if (dev === Infinity && ks.length === 1 && rs < 0.999 && Math.abs(e.rp / rs - 1) >= 0.02) {
        // 자사주 몫이 빠진 경우: 신설 주식 수 ÷ 줄어든 비율이 액면 비율보다 조금(15% 미만) 작다. 그 액면 비율로 주주 1주의 몫을 정한다
        // (기준가 비율이 주식 수 비율과 같으면 그냥 주식 병합이라 보지 않는다: 같은 날 계열사가 상장해도 붙이지 않게)
        const q = k / (1 - rs); let m = null;
        for (const n of NICE_ALL) if (n >= q * 1.0005 && n * 0.85 <= q && (m === null || n < m)) m = n;
        if (m !== null) { adj = m * (1 - rs); dev = 0.01 + (1 - q / m); }
      }
      if (dev === Infinity) return;
      const named = ks.every(b => related(b.name, names));
      if (adj !== null && !named) return;
      if (!named && Math.abs(sum - 1) >= 0.001) return;
      // 같은 날 이름이 겹치는 신설 회사가 여럿이면 다 넣은 조합을 고른다(한 회사만으로도 액면 비율이 우연히 맞을 수 있어서)
      const score = (named ? 0 : 1) + dev - 0.01 * ks.length;
      if (!best || score < best.score) best = { ks: adj !== null ? [{ ...ks[0], adj }] : ks, score };
    };
    for (let i = 0; i < cand.length; i++) {
      test([cand[i]]);
      for (let j = i + 1; j < cand.length; j++) {
        test([cand[i], cand[j]]);
        for (let k = j + 1; k < cand.length; k++) {
          test([cand[i], cand[j], cand[k]]);
          for (let l = k + 1; l < cand.length; l++) test([cand[i], cand[j], cand[k], cand[l]]);
        }
      }
    }
    return best ? best.ks : null;
  };
  const TAG = { R: '권리락', S: '분할·병합', D: '인적분할', X: '확인 필요' };
  const processDay = (day, byCode) => {
    const idx = days.length; days.push(day);
    const born = [];
    for (const r of byCode.values()) if (!seen.has(r.code)) { seen.add(r.code); if (idx > 0) born.push(r); }
    const evs = [];
    for (const r of byCode.values()) {
      let rec = recs.get(r.code);
      if (!rec) { if (!track(r.code)) continue; rec = { name: r.name, mkt: r.mkt, i0: idx, c: [], sp: [], last: null, shares: null, cap: 0 }; recs.set(r.code, rec); }
      while (rec.i0 + rec.c.length < idx) rec.c.push(null);
      if (rec.last > 0) {
        const base = r.chg === null ? null : r.close - r.chg;
        const rp = base > 0 ? rec.last / base : 1;
        if (Math.abs(rp - 1) >= 0.001) evs.push({ code: r.code, rec, r, rp, prev: rec.last, base, pname: rec.name, prevShares: rec.shares, rs: rec.shares > 0 && r.shares > 0 ? r.shares / rec.shares : 1 });
        else if (Math.abs(r.close / rec.last - 1) > 0.35) console.warn(`  ${r.code} ${r.name} ${day} 하루 ${(100 * (r.close / rec.last - 1)).toFixed(0)}% 변화인데 기준가는 그대로(전날 ${rec.last} → ${r.close}). 확인 필요`);
      }
      rec.c.push(r.close); rec.last = r.close;
      if (r.shares > 0) rec.shares = r.shares;
      if (r.name) rec.name = r.name;
      rec.mkt = r.mkt; if (r.cap > 0) rec.cap = r.cap;
    }
    if (!raw.from) raw.from = day;
    if (evs.length) raw.days[day] = { e: evs.map(e => [e.code, e.pname, e.r.name, e.prev, e.r.close, e.r.chg, e.prevShares, e.r.shares]), b: born.map(r => [r.code, r.name, r.shares, r.close]) };
    for (const e of evs) {
      let ratio = e.rp, type = 'R', note = '';
      if (Math.abs(e.rs - 1) >= 0.003) {
        // 인적분할을 먼저 본다(신설 회사 조건이 엄격해서 우연히 맞을 일이 드물다). 그다음 분할·병합, 둘 다 아니면 확인 필요
        const kids = findKids(e, born);
        if (kids) {
          const per = k => k.adj ?? k.shares / e.prevShares;
          ratio = e.rs + kids.reduce((a, k) => a + per(k) * k.close / e.r.close, 0);
          type = 'D'; note = kids.map(k => `${k.name} ${+per(k).toFixed(6)}주`).join(', ');
          if (kids[0].adj != null) console.log(`  ${e.code} ${day}: 신설 주식 수 ${+(kids[0].shares / e.prevShares).toFixed(6)}주가 액면 비율보다 적어 자사주 몫 제외로 보고 ${+kids[0].adj.toFixed(6)}주로 계산`);
        } else if (Math.abs(e.rp / e.rs - 1) < 0.02) { type = 'S'; const f = simpleFrac(e.rs); if (f) ratio = f; }
        else type = 'X';
      }
      ratio = +ratio.toFixed(6); nEv++;
      e.rec.sp.push(note ? [day, ratio, type, note] : [day, ratio, type]);
      (type === 'X' ? console.warn : console.log)(`  ${e.code} ${e.rec.name} ${day} ${TAG[type]}: 전날 ${e.prev} · 기준가 ${e.base} · 주식 수 ×${e.rs.toFixed(4)} → 배수 ${ratio}${note ? ` (${note})` : ''}`);
    }
  };

  const flush = async () => {
    const now = new Date().toISOString(), lastIdx = days.length - 1;
    await writeFile(`${KRDIR}/days.json`, JSON.stringify({ updated: now, d: days }));
    const L = [];
    for (const [code, rec] of recs) {
      if (!rec.c.length) continue;
      await writeFile(`${KRDIR}/${code}.json`, JSON.stringify({ v: 2, code, name: rec.name, market: rec.mkt, i0: rec.i0, c: rec.c, splits: rec.sp }));
      const end = rec.i0 + rec.c.length - 1;
      L.push([code, rec.name, rec.mkt === 'KOSDAQ' ? 'Q' : 'P', days[rec.i0], Math.round((rec.cap || 0) / 1e8), lastIdx - end >= 5 ? days[end] : 0]);
    }
    L.sort((a, b) => b[4] - a[4] || (a[0] < b[0] ? -1 : 1));
    const source = srcs.KRX && srcs.FSC ? `${SRC_KRX} + ${SRC_FSC}` : srcs.FSC ? SRC_FSC : SRC_KRX;
    await writeFile(`${KRDIR}/list.json`, JSON.stringify({ updated: now, first: days[0], last: days[lastIdx], source, s: L }));
    await writeFile(`${KRDIR}/_events.json`, JSON.stringify({ v: 1, from: raw.from, last: days[lastIdx], updated: now, days: raw.days }));
    await writeFile(`${KRDIR}/_state.json`, JSON.stringify({ v: 2, rules: rulesFrom, last: lastDone, updated: now, backfilling, universe: backfilling && universe ? [...universe] : undefined,
      srcs, seen: [...seen], prev: Object.fromEntries([...recs].filter(([, r]) => r.shares > 0).map(([k, r]) => [k, r.shares])) }));
    // 과거 수집이 다 끝난 뒤에만 화면이 새 파일을 쓰게 한다(도중에 화면이 옛날 날짜에서 멈춘 시세를 보여 주지 않도록)
    if (!backfilling) index.kr = { v: 2, rules: rulesFrom, list: 'kr/list.json', days: 'kr/days.json', n: L.length, first: days[0], last: days[lastIdx], source, updated: now };
    return L.length;
  };

  console.log(`KR(${src}) ${d} ~ ${yesterday}${fresh ? ' (처음부터)' : ''}, 이번 실행 최대 ${MAX_CALLS}회 호출`);
  for (; d <= yesterday; d = addDays(d, 1)) {
    const w = new Date(d + 'T00:00:00Z').getUTCDay();
    if (w === 0 || w === 6) { lastDone = d; continue; }
    if (days.length && d <= days[days.length - 1]) { lastDone = d; continue; } // 이미 받은 날
    if (known && d <= knownLast && !known.has(d)) { lastDone = d; continue; } // 다시 받기: 지금 달력에 없는 평일 = 휴장일
    if (calls + 3 > MAX_CALLS) { console.log(`  호출 한도에 도달해 ${lastDone}까지 저장하고 멈춤. 다음 실행에서 이어받음`); break; }
    if ((Date.now() - T0) / 60000 > KRX_MAX_MINUTES) { console.log(`  ${KRX_MAX_MINUTES}분이 지나 ${lastDone}까지 저장하고 멈춤. 다음 실행에서 이어받음`); break; }
    let got;
    try { got = await getDay(d); calls += got.calls; }
    catch (e) { console.error(`  ${d} 실패: ${e.message}`); failed = true; break; }
    const byCode = new Map(); for (const r of got.rows) if (r.code && r.close > 0) byCode.set(r.code, r);
    if (!byCode.size) {
      // 최근 날짜가 비어 있으면 휴장일이거나 아직 공개 전이다(KRX는 다음 영업일 아침에 공개). 처리 완료로 넘기지 않고 다음 실행에서 다시 본다
      if (d >= addDays(today, -7) && !pendingFrom) { pendingFrom = d; console.log(`  ${d} 데이터 없음(휴장일이거나 아직 공개 전). 다음 실행에서 다시 확인`); }
      lastDone = d; continue;
    }
    processDay(d, byCode);
    srcs[src] = [srcs[src]?.[0] || d, d];
    lastDone = d; nDays++;
    if (nDays % 500 === 0) { await flush(); console.log(`  ${d}까지 저장 (${calls}회 호출, ${recs.size}종목, 기업 행사 ${nEv}건)`); }
    await sleep(+(process.env.KRX_SLEEP ?? 80));
  }
  const completed = !failed && d > yesterday;
  if (pendingFrom && (!lastDone || lastDone >= pendingFrom)) lastDone = addDays(pendingFrom, -1);
  if (completed) backfilling = false;
  if (!days.length) { console.log('  KR 받은 거래일 없음'); if (failed) results.fail.push('KR'); return; }
  if (!nDays && !fresh && !backfilling) { console.log('  KR 새 거래일 없음'); return; }
  const n = await flush();
  if (building && !backfilling) {
    // 다시 받기가 끝났다: 화면이 쓰는 폴더를 새 폴더로 바꾼다(index.json의 kr 경로는 그대로 kr/)
    await rm(KR_LIVE, { recursive: true, force: true });
    await rename(KR_BUILD, KR_LIVE);
    console.log(`  다시 받기 끝: ${KR_BUILD} → ${KR_LIVE}로 교체`);
  }
  if (!backfilling) {
    // 9종목 시절 파일 정리
    for (const s of KR_LEGACY) { delete index.symbols[s]; try { await unlink(`${DIR}/${s}.json`); } catch { /* 이미 없음 */ } }
    try { await unlink(`${DIR}/_krx_state.json`); } catch { /* 이미 없음 */ }
  }
  console.log(`  KR 끝: ${calls}회 호출, ${n}종목, 기업 행사 ${nEv}건, 마지막 처리일 ${lastDone}${backfilling ? ' (과거 수집 진행 중, 다음 실행에서 이어받음)' : ''}${failed ? ' (중간 실패)' : ''}`);
  okMap.KR = `KR ${n}종목 ${days[0]}~${days[days.length - 1]}${backfilling ? ' (수집 중)' : ''}`; results.ok = Object.values(okMap);
  if (failed && !nDays) results.fail.push('KR');
}

// 미국
const us = SYMBOLS.filter(x => x[2] === 'US');
if (TIINGO_KEY) {
  for (const [sym, name] of us) {
    try {
      let prev = await load(sym);
      // 다른 출처(Marketstack)로 받은 파일이거나 처음부터 다시 받을 때는 전체를 새로 받는다(출처 섞임 방지)
      if (process.env.US_BACKFILL === '1' || (prev && !/Tiingo/.test(prev.source || ''))) prev = null;
      const from = prev?.d?.length ? prev.d[prev.d.length - 1] : US_START;
      console.log(`US(Tiingo) ${sym} ${name}: ${from} ~ ${today}`);
      const got = await fetchTiingo(sym, from, today);
      const merged = merge(prev, got.rows);
      await save(sym, name, 'US', 'Tiingo', merged, mergeSplits(prev?.splits, got.splits));
    } catch (e) { console.error(`  실패: ${e.message}`); results.fail.push(sym); }
    await sleep(+(process.env.TIINGO_SLEEP ?? 800)); // 무료: 시간당 50회
  }
} else if (!US_KEY) { console.warn('TIINGO_KEY, MARKETSTACK_KEY 모두 없음: 미국 종목 건너뜀'); results.skip.push(...us.map(x => x[0])); }
else {
  // Marketstack: 새 종목(백필)과 기존 종목(이어받기)을 나눠 한꺼번에 요청한다
  const prevs = Object.fromEntries(await Promise.all(us.map(async ([s]) => [s, await load(s)])));
  // US_BACKFILL=1 이면 기존 파일이 있어도 처음부터(10년) 다시 받는다(유료 플랜으로 바꾼 뒤 과거분 채우기)
  if (process.env.US_BACKFILL === '1') for (const s in prevs) prevs[s] = null;
  const fresh = us.filter(([s]) => !prevs[s]?.d?.length).map(x => x[0]);
  const cont = us.filter(([s]) => prevs[s]?.d?.length).map(x => x[0]);
  const groups = [];
  const startFor = y => addDays(addDays(today, -Math.round(y * 365.25)), 7);
  if (fresh.length) groups.push([fresh, null]);
  if (cont.length) {
    const from = cont.map(s => prevs[s].d[prevs[s].d.length - 1]).sort()[0];
    groups.push([cont, from]);
  }
  for (const [syms, fixedFrom] of groups) {
    // 새 종목은 US_YEARS년 → 5년 → 1년 순서로 시도한다(요금제가 허용하는 가장 긴 기간)
    const tries = fixedFrom ? [fixedFrom] : [...new Set([US_YEARS, 5, 1])].filter(y => y <= US_YEARS).map(startFor);
    let got = null;
    for (const from of tries) {
      try { console.log(`US ${syms.join(',')}: ${from} ~ ${today}`); got = await fetchUS(syms, from, today); break; }
      catch (e) { console.warn(`  거절됨: ${e.message}`); }
    }
    if (!got) { results.fail.push(...syms); continue; }
    for (const s of syms) {
      const name = us.find(x => x[0] === s)[1];
      const merged = merge(prevs[s], got.rows[s]);
      await save(s, name, 'US', 'Marketstack', merged, mergeSplits(prevs[s]?.splits, got.splits[s]));
    }
  }
}

// 받은 종목이 있을 때만 목록 파일을 고친다(키가 없는 날 빈 커밋 방지)
if (results.ok.length) {
  index.updated = new Date().toISOString();
  await writeFile(`${DIR}/index.json`, JSON.stringify(index, null, 1));
}
console.log('\n성공:', results.ok.length, results.ok.join(' | '));
if (results.skip.length) console.log('건너뜀(키 없음):', results.skip.join(','));
if (results.fail.length) { console.log('실패:', results.fail.join(',')); }
// 일부 실패는 기존 파일로 계속 동작하므로 작업 자체를 실패로 끝내지는 않는다. 전부 실패하면 실패 처리
if (!results.ok.length && results.fail.length) process.exit(1);
