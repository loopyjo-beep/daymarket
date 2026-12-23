// 저장해 둔 기업 행사 원래 값(data/prices/kr/_events.json)으로 지금 판정 규칙(scripts/kr-rules.mjs)을 과거 행사에 다시 적용한다.
// KRX를 다시 부르지 않으므로 KRX OPEN API가 끝난(2027-01-29) 뒤에도 쓸 수 있다.
// 사용(저장소 맨 위에서):
//   node scripts/rejudge-kr.mjs          달라지는 행사만 보여 준다(파일은 그대로)
//   node scripts/rejudge-kr.mjs --write  종목 파일의 splits와 판 번호(kr/_state.json의 rules, index.json의 kr.rules)를 고친다
import { readFile, writeFile } from 'node:fs/promises';
import { KR_RULES, judge, evFromRaw, bornFromRaw } from './kr-rules.mjs';

const WRITE = process.argv.includes('--write');
const DIR = 'data/prices', KR = `${DIR}/kr`;
const readJSON = async p => JSON.parse(await readFile(p, 'utf8'));
const raw = await readJSON(`${KR}/_events.json`);
const days = (await readJSON(`${KR}/days.json`)).d;
if (raw.from !== days[0]) {
  console.error(`원자료가 ${raw.from}부터라 ${days[0]}부터의 행사를 다시 판정할 수 없음. 처음부터 다시 받아야 함(backfill=kr)`);
  process.exit(1);
}

// 원자료를 날짜순으로 다시 판정한다
const next = new Map();
for (const day of Object.keys(raw.days).sort()) {
  const evs = raw.days[day].e.map(evFromRaw), born = raw.days[day].b.map(bornFromRaw);
  for (const e of evs) {
    const { ratio, type, note } = judge(e, born, evs);
    if (!next.has(e.code)) next.set(e.code, []);
    next.get(e.code).push(note ? [day, ratio, type, note] : [day, ratio, type]);
  }
}

const list = (await readJSON(`${KR}/list.json`)).s;
const counts = {};
let nFiles = 0, nEvents = 0;
for (const [code, name] of list) {
  const path = `${KR}/${code}.json`, f = await readJSON(path), old = f.splits || [];
  // 원자료 마지막 날보다 뒤에 생긴 행사는 그대로 둔다(원자료가 늦게 쌓였을 때)
  const sp = [...(next.get(code) || []), ...old.filter(s => s[0] > raw.last)];
  for (const s of sp) counts[s[2]] = (counts[s[2]] || 0) + 1;
  if (JSON.stringify(sp) === JSON.stringify(old)) continue;
  nFiles++;
  const before = new Map(old.map(s => [s[0], s])), after = new Map(sp.map(s => [s[0], s]));
  for (const d of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const x = before.get(d), y = after.get(d);
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    nEvents++;
    console.log(`${code} ${name} ${d}: ${x ? `${x[2]} ${x[1]}${x[3] ? ` (${x[3]})` : ''}` : '없음'} → ${y ? `${y[2]} ${y[1]}${y[3] ? ` (${y[3]})` : ''}` : '없음'}`);
  }
  if (WRITE) { f.splits = sp; await writeFile(path, JSON.stringify(f)); }
}
console.log(`규칙 ${KR_RULES}판으로 다시 판정: 행사 ${Object.values(counts).reduce((a, b) => a + b, 0)}건(${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ')}), 달라진 행사 ${nEvents}건(${nFiles}종목)${WRITE ? ', 파일에 씀' : ', 파일은 그대로(--write로 씀)'}`);

if (WRITE) {
  const st = await readJSON(`${KR}/_state.json`); st.rules = KR_RULES;
  await writeFile(`${KR}/_state.json`, JSON.stringify(st));
  const index = await readJSON(`${DIR}/index.json`); if (index.kr) index.kr.rules = KR_RULES;
  await writeFile(`${DIR}/index.json`, JSON.stringify(index, null, 1));
}
