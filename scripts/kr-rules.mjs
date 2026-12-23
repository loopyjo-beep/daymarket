// 국내 기업 행사 판정 규칙. 수집(scripts/fetch-prices.mjs)과 다시 판정(scripts/rejudge-kr.mjs)이 같이 쓴다.
// 행사 = 전날 종가 ÷ 거래소 기준가(종가 − 전일대비)가 1이 아닌 날. 종류: R 권리락 · S 분할·병합 · D 인적분할 · X 확인 필요

// 판정 규칙 판. 규칙을 바꾸면 올린다. 과거 행사에도 같은 규칙을 적용하려면
// 2027-01-29(KRX 종료) 전에는 처음부터 다시 받거나(backfill=kr), 저장해 둔 원자료로 다시 판정한다(node scripts/rejudge-kr.mjs --write)
export const KR_RULES = 4;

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
// 4판(2026-12-24): 같은 날 행사가 있는 다른 회사(발행 회사 기준)와도 이름이 겹치는 신설 회사에는 자사주 보정을 하지 않는다.
//   롯데 2017 분할합병에서 롯데칠성·롯데칠성우가 옛 롯데제과의 신설 회사(롯데제과)·롯데지주우를 자사주 보정으로 잘못 붙였다
const KO_LETTER = { A: '에이', B: '비', C: '씨', D: '디', E: '이', F: '에프', G: '지', H: '에이치', I: '아이', J: '제이', K: '케이', L: '엘', M: '엠', N: '엔', O: '오', P: '피', Q: '큐', R: '알', S: '에스', T: '티', U: '유', V: '브이', W: '더블유', X: '엑스', Y: '와이', Z: '제트' };
const koFlat = s => String(s || '').toUpperCase().replace(/[^0-9A-Z가-힣]/g, '').replace(/[A-Z]/g, ch => KO_LETTER[ch]);
const latinRuns = s => (String(s || '').toUpperCase().match(/[A-Z]{2,}/g) || []).map(koFlat);
const NAME_STOP = new Set(['홀딩', '딩스', '지주', '산업', '전자', '화학', '건설', '제약', '바이', '이오', '그룹', '코리', '리아', '테크', '인터', '에너', '너지', '시스', '스템', '통신', '금융', '증권', '보험', '은행', '케미', '미칼', '스팩', '기업', '인수', '목적', '글로', '로벌', '엔터', '테인', '인먼', '먼트', '반도', '도체', '소재', '머티', '리얼', '얼즈', '코퍼', '퍼레', '레이', '이션', '디스', '스커', '커버', '버리', '대한', '한국', '중공', '공업']);
const grams = s => { const t = String(s || '').toUpperCase().replace(/\(.*\)$/, '').replace(/[^0-9A-Z가-힣]/g, '').replace(/[0-9]*우B?$/, ''); const g = new Set(); for (let i = 0; i + 2 <= t.length; i++) { const x = t.slice(i, i + 2); if (!NAME_STOP.has(x)) g.add(x); } return g; };
const related = (kidName, names) => {
  const k = grams(kidName), kf = koFlat(kidName), kr = latinRuns(kidName);
  return names.some(n => [...grams(n)].some(x => k.has(x)) || latinRuns(n).some(w => kf.includes(w)) || kr.some(w => koFlat(n).includes(w)));
};
const issuer = code => String(code).slice(0, 5); // 보통주·우선주는 코드 앞 5자리가 같다(000880 한화, 00088K 한화3우B)
const shareClass = (code, name) => /0$/.test(code) ? 'C' : ((String(name || '').replace(/\(.*\)$/, '').match(/(\d?우[A-Z]?)$/) || [])[1] || 'P').replace(/^1우/, '우');
const NICE = [1, 2, 2.5, 5, 10, 12.5, 20, 25, 50, 100];
const niceDev = x => { let best = Infinity; if (x > 0) for (const n of NICE) best = Math.min(best, Math.abs(x / n - 1), Math.abs(x * n - 1)); return best; };
const NICE_ALL = [...NICE, ...NICE.slice(1).map(n => 1 / n)];
// 분할·병합 배수는 상장 주식 수 비율로 정한다. 기준가는 호가 단위로 반올림돼 5가 4.99처럼 나오기 때문(NAVER 2018, 카카오 2021).
// 주식 수 비율이 분할·병합에 쓰는 비율(2~100배, 1/2~1/100, 분모·분자 5 이하 분수)에 0.1% 안으로 맞을 때만 쓰고, 아니면 거래소 기준가 비율을 그대로 쓴다
// (같은 날 전환사채 주식 등이 함께 상장되면 주식 수 비율이 5.09처럼 어긋나므로 그때는 기준가 비율 5가 맞다)
const SPLIT_FRACS = (() => { const c = []; for (let n = 2; n <= 100; n++) c.push(n, 1 / n); for (let p = 1; p <= 5; p++) for (let q = 2; q <= 5; q++) if (p % q) c.push(p / q); return c; })();
const simpleFrac = x => { let best = null, bd = 0.001; for (const v of SPLIT_FRACS) { const dv = Math.abs(x / v - 1); if (dv < bd) { best = v; bd = dv; } } return best; };

// 그날 새로 상장한 종목 중 인적분할 신설 회사를 찾는다. 맞는 조합이 여럿이면 이름이 겹치는 쪽, 그다음 오차가 작은 쪽
// e: 그날 행사가 있는 종목 { code, pname(전 이름), rec: { name }(그날 이름), rp, rs, prevShares, r: { close } }
// born: 그날 처음 보인 종목 [{ code, name, shares, close }], evs: 그날 행사가 있는 종목 전부
function findKids(e, born, evs) {
  const { prevShares, rs } = e;
  if (!(prevShares > 0)) return null;
  const pc = shareClass(e.code, e.pname || e.rec.name), names = [e.pname, e.rec.name].filter(Boolean);
  const cand = born.filter(b => b.code !== e.code && b.shares > 0 && b.shares / prevShares <= 60 && shareClass(b.code, b.name) === pc).slice(0, 20);
  let best = null;
  // 같은 날 행사가 있는 다른 회사와도 이름이 겹치면 어느 회사의 신설 회사인지 주식 수로 가릴 수 없다(그룹 재편 날)
  const shared = b => (evs || []).some(o => issuer(o.code) !== issuer(e.code) && related(b.name, [o.pname, o.rec?.name].filter(Boolean)));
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
    if (adj !== null && (!named || shared(ks[0]))) return;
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
}

// 행사 하나를 판정한다. 결과 { ratio(그 전 가격을 나눌 배수), type, note, log(자사주 보정을 했으면 로그 문장) }
export function judge(e, born, evs) {
  let ratio = e.rp, type = 'R', note = '', log = '';
  if (Math.abs(e.rs - 1) >= 0.003) {
    // 인적분할을 먼저 본다(신설 회사 조건이 엄격해서 우연히 맞을 일이 드물다). 그다음 분할·병합, 둘 다 아니면 확인 필요
    const kids = findKids(e, born, evs);
    if (kids) {
      const per = k => k.adj ?? k.shares / e.prevShares;
      ratio = e.rs + kids.reduce((a, k) => a + per(k) * k.close / e.r.close, 0);
      type = 'D'; note = kids.map(k => `${k.name} ${+per(k).toFixed(6)}주`).join(', ');
      if (kids[0].adj != null) log = `신설 주식 수 ${+(kids[0].shares / e.prevShares).toFixed(6)}주가 액면 비율보다 적어 자사주 몫 제외로 보고 ${+kids[0].adj.toFixed(6)}주로 계산`;
    } else if (Math.abs(e.rp / e.rs - 1) < 0.02) { type = 'S'; const f = simpleFrac(e.rs); if (f) ratio = f; }
    else type = 'X';
  }
  return { ratio: +ratio.toFixed(6), type, note, log };
}

// 원자료(kr/_events.json) 한 줄을 판정에 쓰는 모양으로 되돌린다
// e 줄: [코드, 전 이름, 그날 이름, 전날 종가, 종가, 전일대비, 전날 주식 수, 주식 수], b 줄: [코드, 이름, 주식 수, 종가]
export const evFromRaw = ([code, pname, name, prev, close, chg, prevShares, shares]) => {
  const base = close - chg;
  return { code, pname, rec: { name: name || pname }, r: { close, chg, shares, name }, prev, base, rp: base > 0 ? prev / base : 1, prevShares, rs: prevShares > 0 && shares > 0 ? shares / prevShares : 1 };
};
export const bornFromRaw = ([code, name, shares, close]) => ({ code, name, shares, close });
