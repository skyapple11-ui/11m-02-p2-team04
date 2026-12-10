// 설계 제안 단계. 새 클래스를 만들 때 비어 있는 숫자(소요 시간, 정원, 참가비)를
// 참고 사례(reference/cases.json)에서 뽑아 제안한다.
//
// 원칙
// - AI가 아니라 코드가 계산한다. 어떤 사례에서 나온 값인지 근거를 함께 돌려준다.
// - 운영관리자가 이미 넣은 값은 건드리지 않는다. 빈 칸만 채운다.
// - 제안값은 확정값이 아니다. 양식에 "사례 기준 제안 · 임시값" 표시가 붙는다.

import { readFileSync } from 'node:fs';
import { toMinutes, formatDuration, formatWon } from './facts.js';

export const reference = JSON.parse(
  readFileSync(new URL('../reference/cases.json', import.meta.url), 'utf8'),
);

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const roundTo = (value, unit) => Math.round(value / unit + 1e-9) * unit;
const toHHMM = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** 계산에 쓸 사례만 고른다. use에 그 항목이 있고 값이 있는 것. 참가비는 유료(0원 초과)만. */
function pick(entries, key) {
  return entries.filter((c) => (c.use ?? []).includes(key) && typeof c[key] === 'number' && (key !== 'fee' || c[key] > 0));
}

// 칸마다 어느 갈래를 먼저 볼지. 갈래: A 대구 장인 본인, B 같은 종목 다른 지역 장인, C 박물관·재단 초청,
// D 국가·지자체 행사, E 이수자·공방 상설, F 업으로 하는 분, G 같은 공정의 비슷한 물건.
// 시간·정원은 장인이 가까운 갈래부터, 참가비는 가격이 실제로 붙는 갈래(E·F)부터 본다.
export const TIER_ORDER = {
  minutes: [['A'], ['B', 'C', 'D'], ['E', 'F'], ['G']],
  maxPeople: [['A'], ['B', 'C', 'D'], ['E', 'F'], ['G']],
  fee: [['E', 'F'], ['B', 'C', 'D'], ['A'], ['G']],
};
/**
 * 사례의 강사 자격·운영 형태·종목 일치 여부로 갈래(A~G)를 정한다. 경계 논쟁을 없애려고 갈래는 속성에서 도출한다.
 *   G: 종목이 다른 비슷한 물건 / A: 대구 장인 본인 / B·C·D: 타 지역 장인(상설·기타 / 박물관 초청 / 행사)
 *   E: 이수자의 상설 유료 / F: 업으로 하는 분(강사 미확인의 상설 유료 포함)
 *   C: 강사 미확인이지만 박물관·재단이 연 체험
 */
export function deriveTier(c) {
  if (c.sameCategory === false) return 'G';
  if (c.instructor === '대구장인') return 'A';
  if (c.instructor === '타지역장인') return c.format === '박물관초청' ? 'C' : c.format === '행사' ? 'D' : 'B';
  if (c.instructor === '이수자' && c.format === '상설유료') return 'E';
  if (c.instructor === '업자') return 'F';
  if (c.instructor === '미확인' && c.format === '박물관초청') return 'C';
  if (c.instructor === '미확인' && c.format === '상설유료') return 'F';
  return null;
}

export const MIN_CASES = 3; // 앞 묶음부터 모아 이만큼이 되면 멈춘다

/** 갈래 묶음 순서대로 사례를 모은다. MIN_CASES건이 되면 멈추고, 끝까지 모자라면 있는 만큼 쓴다. */
function collect(entries, key) {
  const picked = pick(entries, key);
  const chosen = [];
  for (const group of TIER_ORDER[key]) {
    chosen.push(...picked.filter((c) => group.includes(c.tier ?? 'G')));
    if (chosen.length >= MIN_CASES) break;
  }
  return chosen;
}

function describe(picked, key, format) {
  const tiers = [...new Set(picked.map((c) => c.tier ?? 'G'))].sort().join('·');
  const list = picked.map((c) => `[${c.tier ?? 'G'}] ${c.org} '${c.name}' ${format(c[key])}${(c.unverified ?? []).includes(key) ? ' (원문 재확인 필요)' : ''}`);
  const weak = picked.length === 1 ? ' 사례가 1건뿐이라 근거가 약함.' : picked.length === 2 ? ' 사례가 2건뿐이라 근거가 다소 약함.' : '';
  return `갈래 ${tiers} 사례 ${picked.length}건의 가운데 값.${weak} ${list.join(' / ')}`;
}

/**
 * 종목의 참고 사례로 소요 시간·정원·참가비를 제안한다.
 * 사례가 없는 항목은 null이다.
 * @returns {{category: string, existing: object[], minutes: object|null, maxPeople: object|null, fee: object|null}}
 */
export function proposeDesign(category, ref = reference) {
  const entry = ref[category];
  if (!entry) return { category, existing: [], minutes: null, maxPeople: null, fee: null };
  const all = [...entry.existing, ...entry.cases];

  const make = (key, unit, format) => {
    const picked = collect(all, key);
    if (!picked.length) return null;
    return { value: roundTo(median(picked.map((c) => c[key])), unit), count: picked.length, basis: describe(picked, key, format) };
  };

  return {
    category,
    existing: entry.existing,
    minutes: make('minutes', 30, formatDuration),   // 30분 단위
    maxPeople: make('maxPeople', 1, (n) => `${n}명`),
    fee: make('fee', 1000, formatWon),               // 1,000원 단위
  };
}

/**
 * 입력의 빈 칸을 제안값으로 채운다. 이미 있는 값은 그대로 둔다.
 *   - schedule.endTime: startTime이 있고 endTime이 없을 때, 시작 + 제안 소요 시간
 *   - class.maxPeople
 *   - fee.amount
 * @returns {{input: object, proposals: {path: string, label: string, text: string, basis: string}[]}}
 */
/** 완성품이 조사된 완성품과 다른지 본다. 조사된 완성품이 적혀 있지 않으면 다르다고 보지 않는다. */
export function productMismatch(input) {
  const norm = (v) => String(v ?? '').replace(/\s+/g, '');
  const researched = input.class?.researchedProduct;
  if (!researched || !input.class?.product) return null;
  return norm(researched) === norm(input.class.product) ? null : { researched, product: input.class.product };
}

export function applyProposals(seed, ref = reference) {
  const input = structuredClone(seed);
  const design = proposeDesign(input.heritage?.category, ref);
  const proposals = [];
  const empty = (v) => v === undefined || v === null || v === '';

  input.schedule ??= {};
  input.class ??= {};
  input.fee ??= {};

  if (design.minutes && !empty(input.schedule.startTime) && empty(input.schedule.endTime)) {
    const end = toMinutes(input.schedule.startTime) + design.minutes.value;
    if (end < 24 * 60) {
      input.schedule.endTime = toHHMM(end);
      proposals.push({ path: 'schedule.endTime', label: '소요 시간', text: formatDuration(design.minutes.value), basis: design.minutes.basis });
    }
  }
  if (design.maxPeople && empty(input.class.maxPeople)) {
    input.class.maxPeople = design.maxPeople.value;
    proposals.push({ path: 'class.maxPeople', label: '정원(최대 인원)', text: `${design.maxPeople.value}명`, basis: design.maxPeople.basis });
  }
  if (design.fee && empty(input.fee.amount)) {
    input.fee.amount = design.fee.value;
    proposals.push({ path: 'fee.amount', label: '1인 참가비', text: formatWon(design.fee.value), basis: design.fee.basis });
  }

  if (!empty(input.fee.amount) && !empty(input.fee.provisionalNote)) {
    proposals.push({ path: 'fee.amount', label: '1인 참가비', text: formatWon(input.fee.amount), basis: input.fee.provisionalNote, provisional: true });
  }

  // 완성품을 바꿨으면, 이전 완성품을 조사해 만든 참고 입력은 맞지 않으므로 뺀다.
  // 재료비·준비물·도구는 사람이 고쳤을 수도 있어 남기고, 양식 10번에서 확인하라고 알린다.
  const mismatch = productMismatch(input);
  if (mismatch) {
    delete input.class.timetableReference;
    delete input.class.positioningReference;
    delete input.checkQuestions;
    for (const p of proposals) {
      if (!p.provisional) p.basis = `종목 전체 사례에서 나온 값이라 '${mismatch.product}'에는 맞지 않을 수 있음. ${p.basis}`;
    }
  }

  return { input, proposals, design, mismatch };
}
