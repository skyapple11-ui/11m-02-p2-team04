import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proposeDesign, applyProposals, renderMarkdown, renderHtml, validateInput, buildMessages } from '../src/index.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
const input = () => read('input.example.json');
const output = () => read('output.example.json');

const ref = {
  시험종목: {
    existing: [{ name: '기존 체험', org: '교육관', minutes: null, fee: 0, maxPeople: 22, use: [] }],
    cases: [
      { name: '가', org: 'A', minutes: 60, fee: 20000, maxPeople: 6, use: ['minutes', 'fee', 'maxPeople'] },
      { name: '나', org: 'B', minutes: 100, fee: 31400, maxPeople: 10, use: ['minutes', 'fee', 'maxPeople'] },
      { name: '다', org: 'C', minutes: 240, fee: 90000, maxPeople: 30, use: [] },
      { name: '라', org: 'D', minutes: 90, fee: 0, maxPeople: null, use: ['minutes', 'fee'] },
    ],
  },
};

test('제안: use에 든 값만 쓰고, 가운데 값을 30분·1,000원 단위로 맞춘다', () => {
  const d = proposeDesign('시험종목', ref);
  assert.equal(d.minutes.value, 90);        // 60, 90, 100의 가운데 값 90
  assert.equal(d.minutes.count, 3);
  assert.equal(d.maxPeople.value, 8);       // 6, 10의 가운데 값
  assert.equal(d.fee.value, 26000);         // 20,000과 31,400의 가운데 값 25,700 → 26,000. 무료(0원)는 뺀다
  assert.equal(d.fee.count, 2);
  assert.match(d.fee.basis, /A '가' 20,000원/);
});

test('제안: 참고 사례가 없는 종목은 아무것도 제안하지 않는다', () => {
  const d = proposeDesign('없는종목', ref);
  assert.deepEqual([d.minutes, d.maxPeople, d.fee], [null, null, null]);
});

test('제안: 사례가 1건이면 근거가 약하다고 적는다', () => {
  const one = { 종목: { existing: [], cases: [{ name: '가', org: 'A', minutes: 180, use: ['minutes'] }] } };
  assert.match(proposeDesign('종목', one).minutes.basis, /1건뿐이라 근거가 약함/);
});

test('빈 칸 채우기: 이미 넣은 값은 건드리지 않는다', () => {
  const seed = input();
  seed.heritage.category = '시험종목';
  const { input: filled, proposals } = applyProposals(seed, ref);
  assert.deepEqual(filled, seed);
  assert.equal(proposals.length, 0);
});

test('빈 칸 채우기: 종료 시간·정원·참가비를 채우고, 채운 입력은 검사를 통과한다', () => {
  const seed = input();
  seed.heritage.category = '시험종목';
  delete seed.schedule.endTime;
  delete seed.class.maxPeople;
  delete seed.fee.amount;
  assert.equal(validateInput(seed).ok, false);

  const { input: filled, proposals } = applyProposals(seed, ref);
  assert.equal(filled.schedule.endTime, '15:30');   // 14:00 + 90분
  assert.equal(filled.class.maxPeople, 8);
  assert.equal(filled.fee.amount, 26000);
  assert.deepEqual(proposals.map((p) => p.path), ['schedule.endTime', 'class.maxPeople', 'fee.amount']);
  assert.equal(validateInput(filled).ok, true);
  assert.equal(seed.fee.amount, undefined);          // 원본은 바꾸지 않는다
});

test('양식: 제안값에는 표시가 붙고, 근거가 10번에 실린다', () => {
  const proposals = [{ path: 'fee.amount', label: '1인 참가비', text: '45,000원', basis: '사례 2건의 가운데 값.' }];
  const md = renderMarkdown(input(), output(), [], proposals);
  assert.match(md, /45,000원 \(재료비 포함\) \(사례 기준 제안 · 임시값\)/);
  assert.match(md, /1인 참가비 45,000원은\(는\) 참고 사례에서 뽑은 제안값임/);
  assert.ok(!md.includes('최대 8명 (사례 기준 제안'));   // 제안하지 않은 값에는 표시가 없다
  assert.match(renderHtml(input(), output(), [], proposals), /<span class="tmp">사례 기준 제안 · 임시값<\/span>/);
});

test('양식: 제안이 없으면 예전과 똑같이 나온다', () => {
  assert.equal(renderMarkdown(input(), output(), [], []), renderMarkdown(input(), output()));
  assert.ok(!renderMarkdown(input(), output()).includes('사례 기준 제안'));
});

test('사례의 갈래 라벨이 강사 자격·운영 형태·종목 일치 여부와 맞는다', async () => {
  const { deriveTier, reference } = await import('../src/propose.js');
  const wrong = [];
  for (const [category, entry] of Object.entries(reference)) {
    if (category === '_about') continue;
    for (const c of [...entry.existing, ...entry.cases]) {
      if (!c.instructor || !c.format) wrong.push(`${category} '${c.name}': 속성 없음`);
      else if (deriveTier(c) !== c.tier) wrong.push(`${category} '${c.name}': 라벨 ${c.tier}, 속성으로는 ${deriveTier(c)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('일정 기준: 평일은 18시 이후 시작·21시 전 종료, 120분 이상 수업은 주말', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../examples/seeds/', import.meta.url);
  const bad = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.seed.json'))) {
    const seed = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
    const day = new Date(`${seed.schedule.date}T00:00:00Z`).getUTCDay();
    const weekend = day === 0 || day === 6;
    const minutes = proposeDesign(seed.heritage.category).minutes.value;
    if (!weekend && seed.schedule.startTime < '18:00') bad.push(`${f}: 평일 ${seed.schedule.startTime} 시작`);
    if (!weekend && minutes >= 120) bad.push(`${f}: ${minutes}분 수업이 평일`);
    const [h, m] = seed.schedule.startTime.split(':').map(Number);
    if (!weekend && h * 60 + m + minutes > 21 * 60) bad.push(`${f}: 평일 21시 이후 종료`);
  }
  assert.deepEqual(bad, []);
});

test('참가비를 사람이 임시로 넣고 근거를 적으면 임시값 표시와 확인 항목이 붙는다', () => {
  const seed = JSON.parse(JSON.stringify(JSON.parse(readFileSync(new URL('../examples/seeds/대고장.seed.json', import.meta.url), 'utf8'))));
  const { proposals } = applyProposals(seed);
  const fee = proposals.find((p) => p.path === 'fee.amount');
  assert.ok(fee);
  assert.match(fee.basis, /팀 결정/);
});

test('참가비 임시값은 10번에 사례에서 뽑았다고 쓰지 않고 사람이 정한 값이라고 쓴다', () => {
  const seed = JSON.parse(readFileSync(new URL('../examples/seeds/대고장.seed.json', import.meta.url), 'utf8'));
  const { input, proposals } = applyProposals(seed);
  const md = renderMarkdown(input, output(), [], proposals.filter((p) => p.path === 'fee.amount'));
  assert.match(md, /사람이 임시로 정한 값/);
  assert.doesNotMatch(md, /1인 참가비 40,000원은\(는\) 참고 사례/);
});

// ── 완성품 불일치 경고 ─────────────────────────────────

const seed = (name) => JSON.parse(readFileSync(new URL(`../examples/seeds/${name}.seed.json`, import.meta.url), 'utf8'));

test('불일치: 완성품이 조사된 물건과 같으면 아무것도 빼지 않는다', () => {
  const { input: filled, mismatch } = applyProposals(seed('조각장'));
  assert.equal(mismatch, null);
  assert.ok(filled.class.timetableReference && filled.class.positioningReference && filled.checkQuestions.length);
  assert.ok(!renderMarkdown(filled, output()).includes('완성품이 조사된 물건과 다름'));
});

test('불일치: 띄어쓰기만 다르면 같은 물건으로 본다', () => {
  const s = seed('조각장');
  s.class.product = ' 은반지  1개 ';
  assert.equal(applyProposals(s).mismatch, null);
});

test('불일치: 완성품을 바꾸면 이전 물건의 참고 입력을 빼고 10번 맨 위에 경고한다', () => {
  const s = seed('조각장');
  s.class.title = '나만의 동거울 만들기';
  s.class.product = '동거울 1개';
  const { input: filled, proposals, mismatch } = applyProposals(s);
  assert.deepEqual(mismatch, { researched: '은반지 1개', product: '동거울 1개' });
  assert.equal(filled.class.timetableReference, undefined);
  assert.equal(filled.class.positioningReference, undefined);
  assert.equal(filled.checkQuestions, undefined);
  assert.equal(validateInput(filled).ok, true);
  assert.ok(proposals.every((p) => p.provisional || p.basis.includes("'동거울 1개'에는 맞지 않을 수 있음")));

  const md = renderMarkdown(filled, output(), [], proposals);
  assert.match(md, /완성품이 조사된 물건과 다름 \(먼저 확인\)/);
  assert.match(md, /'동거울 1개'에 대한 사례 조사는 아직 없음/);
  assert.match(md, /주의: 완성품이 근거 조사를 한 물건\('은반지 1개'\)과 다름/);
  assert.ok(md.indexOf('**완성품이 조사된 물건과 다름 (먼저 확인)**') < md.indexOf('**사례에서 뽑은 제안값**'));
  assert.ok(!md.includes('은 종류: 925인지'));

  const sent = JSON.stringify(buildMessages(filled));
  assert.match(sent, /주의: 완성품이 바뀜/);
  assert.ok(!sent.includes('진행 순서 참고 (은반지'));
  assert.ok(!sent.includes('차별화 후보'));
});

test('불일치: 조사된 완성품이 적혀 있지 않은 입력은 경고하지 않는다', () => {
  const { mismatch } = applyProposals(input());
  assert.equal(mismatch, null);
});
