// AI 출력 + 입력값 → 양식대로 된 기획안 문서.
// 양식(10개 항목)의 순서와 제목은 여기서 고정한다. AI는 양식을 바꿀 수 없다.

import { deriveFacts, formatWon, formatPercent } from './facts.js';
import { productMismatch } from './propose.js';

// AI가 제안한 부분에 붙는 표시. 확정된 내용이 아니라, 팀이 정하기 전까지 넣어 둔 임시값(더미)이라는 뜻이다.
// AI가 사람 확인 질문을 표현만 바꿔 다시 적는 경우를 걸러 내기 위한 비교. 글자 두 개씩 묶어 겹치는 비율을 본다.
function bigrams(s) {
  const text = s.replace(/확인\s*필요|확인|여부|[^가-힣A-Za-z0-9]/g, '');
  return new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
}
export function overlapsAny(item, others, threshold = 0.5) {
  const a = bigrams(item);
  if (!a.size) return false;
  return others.some((o) => {
    const b = bigrams(o);
    let same = 0;
    for (const g of a) if (b.has(g)) same++;
    return same / a.size >= threshold;
  });
}

export const AI_MARK = 'AI 제안 · 임시값';
// 설계 제안 단계(src/propose.js)가 참고 사례에서 뽑아 채운 숫자에 붙는 표시. 역시 확정값이 아니다.
const proposalLine = (p) => (p.provisional
  ? `${p.label} ${p.text}은(는) 사람이 임시로 정한 값이며 사례에서 직접 뽑은 값이 아님. 팀이 정한 값으로 교체 필요. 정한 이유: ${p.basis}`
  : `${p.label} ${p.text}은(는) 참고 사례에서 뽑은 제안값임. 전승자와 정한 값으로 교체 필요. 근거: ${p.basis}`);

export const PROPOSAL_MARK = '사례 기준 제안 · 임시값';

const ceil100 = (amount) => Math.ceil(amount / 100 - 1e-9) * 100;

/** 7번 "참가비와 수익 구조"의 내용. 전부 입력값과 계산값이다. 정산 순서는 공명 BM(2026-12-10)을 따른다. */
function moneyBlocks(input, m, feeProposed = false) {
  const { minPeople, maxPeople } = input.class;
  const { perPerson, fixed } = input.costs;

  // 실비 항목이 하나도 없으면 정산 계산이 의미 없다(전부 0원). 계산 대신 입력 안내를 보여 준다.
  if (perPerson.length === 0 && fixed.length === 0) {
    const verdicts = ['실비 항목(1인당 재료비, 회당 장소·보험 등)이 입력되지 않아 정산 계산을 하지 않음. 실비가 정해지면 입력'];
    return {
      verdicts,
      blocks: [
        { type: 'pairs', rows: [['1인 참가비', `${formatWon(m.fee)} (재료비 ${input.fee.materialsIncluded ? '포함' : '별도'})${feeProposed ? ` (${PROPOSAL_MARK})` : ''}`]] },
        { type: 'list', label: '판단', items: verdicts },
      ],
    };
  }

  const costRows = [
    ...perPerson.map((e) => ['실비 (1인당)', e.item, formatWon(e.amount)]),
    ['실비 (1인당)', '합계', formatWon(m.costPerPerson)],
    ...fixed.map((e) => ['실비 (회당)', e.item, formatWon(e.amount)]),
    ['실비 (회당)', '합계', formatWon(m.fixedTotal)],
    ['공명 수수료', `참가비의 ${m.platformRatePercent}%`, formatWon(m.platformFeePerPerson)],
    ['PG 결제 수수료', `참가비의 ${m.pgRatePercent}%`, formatWon(m.pgFeePerPerson)],
  ];

  const formulaRows = [
    ['1인당 정산 가능 금액', '참가비 − 1인당 실비 − 공명 수수료 − PG 수수료', formatWon(m.settlePerPerson)],
    ['정산률', '1인당 정산 가능 금액 ÷ 참가비', m.settleRate === null ? '계산 불가 (참가비 0원)' : formatPercent(m.settleRate)],
    ['정산 가능 최소 인원', '회당 실비 ÷ 1인당 정산 가능 금액 (올림)', m.minSettlePeople === null ? '없음 (인원이 늘어도 실비가 모자람)' : `${m.minSettlePeople}명`],
    ['최소 참가비', '(회당 실비 ÷ 인원 + 1인당 실비) ÷ (1 − 공명 − PG 수수료율)',
      `${minPeople}명일 때 ${formatWon(ceil100(m.minFeeAtMin))}, ${maxPeople}명일 때 ${formatWon(ceil100(m.minFeeAtMax))}`],
    ...(m.safetyMargin === null ? [] : [['안전 여유율', '(정원 − 정산 가능 최소 인원) ÷ 정원', formatPercent(m.safetyMargin)]]),
  ];

  const cell = (v) => (v === null ? '정산 금액 없음' : formatWon(v));
  const scenarioRows = m.scenarios.map((sc) => [
    `${sc.people}명 (${sc.label})`, formatWon(sc.revenue), formatWon(sc.cost), formatWon(sc.platformFee + sc.pgFee),
    formatWon(sc.settle), cell(sc.master), cell(sc.union),
  ]);

  const verdicts = {
    safe: [`최소 인원(${minPeople}명)만 모여도 회당 실비를 채움. 정산 가능 최소 인원은 ${m.minSettlePeople}명`],
    aboveMin: [
      `정산 가능 최소 인원은 ${m.minSettlePeople}명임. 최소 인원(${minPeople}명)으로 열면 회당 실비가 ${formatWon(-m.atMin.settle)} 모자람`,
      `최소 인원을 ${m.minSettlePeople}명으로 올리거나, 참가비를 ${formatWon(ceil100(m.minFeeAtMin))} 이상으로 올리거나, 실비를 줄여야 함`,
    ],
    overCapacity: [
      `정원(${maxPeople}명)을 채워도 회당 실비가 ${formatWon(-m.atMax.settle)} 모자람. 정산 가능 최소 인원은 ${m.minSettlePeople}명`,
      `정원 기준 최소 참가비는 ${formatWon(ceil100(m.minFeeAtMax))}임. 참가비·정원·실비 조정 필요`,
    ],
    never: ['1인당 정산 가능 금액이 0원 이하라 인원이 늘어도 실비를 채우지 못함. 참가비를 올리거나 1인당 실비를 줄여야 함'],
  }[m.verdict];

  const blocks = [
    { type: 'pairs', rows: [
      ['1인 참가비', `${formatWon(m.fee)} (재료비 ${input.fee.materialsIncluded ? '포함' : '별도'})${feeProposed ? ` (${PROPOSAL_MARK})` : ''}`],
    ] },
    { type: 'table', label: '비용 구조 (실비와 수수료)', head: ['구분', '항목', '금액'], rows: costRows },
    { type: 'table', label: '정산 공식', head: ['지표', '공식', '값'], rows: formulaRows },
    { type: 'table', label: `인원별 정산 (1회 기준, 정산 가능 금액을 장인 ${m.masterShareRate}% · 보존회 ${100 - m.masterShareRate}%로 나눔)`,
      head: ['인원', '참가비 합계', '실비', '수수료(공명+PG)', '정산 가능 금액', '장인', '보존회'], rows: scenarioRows },
    { type: 'list', label: '판단', items: verdicts },
  ];
  return { blocks, verdicts };
}

/** 양식에 들어갈 내용을 한곳에 모은다. 마크다운과 HTML이 같은 내용을 쓴다. */
export function buildDocument(input, ai, warnings = [], proposals = []) {
  const f = deriveFacts(input);
  const proposed = (path) => proposals.some((p) => p.path === path);
  const tag = (path, text) => (proposed(path) ? `${text} (${PROPOSAL_MARK})` : text);
  const cls = input.class;
  const master = input.heritage.masterTitle
    ? `${input.heritage.masterName} (${input.heritage.masterTitle})`
    : input.heritage.masterName;

  const money = moneyBlocks(input, f.money, proposed('fee.amount'));
  const tempParts = [
    '5번 진행 순서',
    ...(ai.safetySuggestions.length ? ['6번 안전 주의사항 중 표시 항목'] : []),
    '8번 당일 역할 분담',
  ];

  const autoChecks = [
    ...proposals.map(proposalLine),
    `"${AI_MARK}" 표시 부분(${tempParts.join(', ')})은 임시값임. 팀과 전승자가 정한 내용으로 교체 필요`,
    ...(f.money.verdict === 'safe' && (input.costs.perPerson.length || input.costs.fixed.length) ? [] : [`수익 구조: ${money.verdicts[0]}. 7번 확인 필요`]),
    ...(!input.place.directions ? ['오시는 길 미입력. 안내 문구 확인 필요'] : []),
    ...(!input.recruit.contact ? ['문의처 미입력'] : []),
  ];

  // 10번: 확인할 것을 성격별로 묶는다 (기존에는 한 줄 목록으로 섞여 있었음)
  const undecided = [
    ...(/^미정/.test(input.recruit.method) ? ['신청 방법 미정'] : []),
    ...(/^미정/.test(input.recruit.refundPolicy) ? ['환불·취소 기준 미정'] : []),
  ];
  // 완성품이 조사된 완성품과 다르면 맨 위에 경고를 싣는다.
  const mismatch = productMismatch(input);
  const mismatchLines = mismatch
    ? [
        `완성품이 '${mismatch.product}'(으)로 입력됐지만, 이 종목의 근거 조사는 '${mismatch.researched}' 기준임. '${mismatch.product}'에 대한 사례 조사는 아직 없음`,
        '진행 순서 참고, 차별화·기대효과 후보, 사람에게 확인할 질문은 이전 완성품 기준이라 뺐음. 5번과 9번은 근거 없이 쓰였으니 전승자와 다시 정해야 함',
        '6번 준비물·도구와 7번 재료비는 입력값 그대로임. 이전 완성품의 값이 남아 있지 않은지 확인 필요',
        ...(proposals.some((p) => !p.provisional) ? ['소요 시간·정원·참가비 제안값은 이 종목의 사례 전체에서 뽑은 값이라 여러 완성품이 섞여 있음. 새 완성품에 맞는지 확인 필요'] : []),
      ]
    : [];
  const groups = [
    ['완성품이 조사된 물건과 다름 (먼저 확인)', mismatchLines],
    ['사례에서 뽑은 제안값', proposals.map(proposalLine)],
    ['사람에게 확인할 질문 (전승자·교육관)', input.checkQuestions ?? []],
    ['미입력·미정 항목', [...autoChecks.filter((c) => /미입력|7번 확인 필요/.test(c)), ...undecided]],
    ['임시값 표시 부분', autoChecks.filter((c) => c.startsWith(`"${AI_MARK}"`))],
    ['AI가 추가한 확인 사항', [...new Set([...ai.needsCheck.filter((c) => !overlapsAny(c, input.checkQuestions ?? [])), ...warnings])]],
  ];
  const checkBlocks = groups.filter(([, items]) => items.length).map(([label, items]) => ({ type: 'list', label, items }));

  return {
    title: '원데이 클래스 개설 기획안',
    subtitle: cls.title,
    notice: `표기 안내: "${AI_MARK}" 표시가 붙은 부분은 확정된 내용이 아님. AI가 넣어 둔 임시값(더미)이며, 팀이 내용을 정하면 그 값으로 바꿈.`
      + (proposals.length ? ` "${PROPOSAL_MARK}" 표시가 붙은 숫자는 다른 클래스 사례에서 뽑은 제안값이며, 근거는 10번에 있음.` : '')
      + (productMismatch(input) ? ` 주의: 완성품이 근거 조사를 한 물건('${productMismatch(input).researched}')과 다름. 10번 맨 위를 먼저 확인.` : ''),
    sections: [
      {
        heading: '1. 클래스 개요',
        blocks: [{ type: 'pairs', rows: [
          ['클래스명', cls.title],
          ['종목', input.heritage.category],
          ['전승자(강사)', master],
          ['완성품', cls.product],
          ['한 줄 소개', ai.oneLine],
        ] }],
      },
      {
        heading: '2. 기획 의도와 목표',
        blocks: [
          { type: 'text', label: '기획 의도', text: ai.intent },
          { type: 'list', label: '목표 (참가자가 가져가는 것)', items: ai.goals },
        ],
      },
      {
        heading: '3. 대상',
        blocks: [{ type: 'pairs', rows: [
          ['대상 연령', cls.targetAge],
          ['난이도', cls.level],
          ['정원', tag('class.maxPeople', `최소 ${cls.minPeople}명 ~ 최대 ${cls.maxPeople}명`)],
          ['추천 대상', ai.targetDescription],
        ] }],
      },
      {
        heading: '4. 일시·장소',
        blocks: [{ type: 'pairs', rows: [
          ['날짜', f.dateText],
          ['시간', tag('schedule.endTime', `${input.schedule.startTime} ~ ${input.schedule.endTime} (${f.durationText})`)],
          ['장소', input.place.name],
          ['주소', input.place.address],
          ['오시는 길', input.place.directions || '미입력 (확인 필요)'],
        ] }],
      },
      {
        heading: `5. 진행 순서 (${AI_MARK})`,
        blocks: [
          {
            type: 'table',
            head: ['시간', '단계', '내용', '진행자'],
            rows: ai.timetable.map((r) => [`${r.start}~${r.end}`, r.stage, r.content, r.lead]),
          },
          ...(cls.timetableReference
            ? [{ type: 'text', label: '시간 배분 근거', text: `${cls.timetableReference.basis}의 단계 순서와 시간 비율을 전체 ${f.durationText}에 맞춰 조정함. 참고: ${cls.timetableReference.steps.map((s) => `${s.stage}(${s.content}) ${s.minutes}분`).join(' → ')}` }]
            : []),
        ],
      },
      {
        heading: '6. 준비물·재료·안전',
        blocks: [
          { type: 'list', label: '주최 준비물', items: input.materials.providedByHost },
          { type: 'list', label: '참가자 준비물', items: input.materials.broughtByParticipant.length ? input.materials.broughtByParticipant : ['없음'] },
          {
            type: 'list',
            label: '안전 주의사항',
            items: [
              ...(input.safetyNotes ?? []),
              ...ai.safetySuggestions.map((s) => `${s} (${AI_MARK})`),
            ].concat((input.safetyNotes ?? []).length + ai.safetySuggestions.length === 0 ? ['제안된 안전 주의사항 없음 (도구·재료를 확인한 뒤 보완 필요)'] : []),
          },
        ],
      },
      {
        heading: '7. 참가비와 수익 구조',
        blocks: money.blocks,
      },
      {
        heading: '8. 모집·운영',
        blocks: [
          { type: 'pairs', rows: [
            ['신청 방법', input.recruit.method],
            ['신청 마감', f.deadlineText],
            ['환불·취소 기준', input.recruit.refundPolicy],
            ['문의처', input.recruit.contact || '미입력 (확인 필요)'],
            ['당일 운영 인원', [master, ...input.staff.map((s) => `${s.name} (${s.role})`)].join(', ')],
          ] },
          {
            type: 'table',
            label: `당일 역할 분담 (${AI_MARK})`,
            head: ['담당', '할 일'],
            rows: ai.roleSuggestions.map((r) => [r.who, r.task]),
          },
        ],
      },
      {
        heading: '9. 차별화 요소와 기대효과',
        blocks: [
          { type: 'list', label: '차별화 요소', items: ai.differentiators },
          { type: 'list', label: '기대효과', items: ai.expectedEffects },
          ...(cls.positioningReference ? [{ type: 'text', label: '근거', text: `${cls.positioningReference.basis}에서 근거가 있는 후보를 골라 씀. 기대효과는 모두 추정이며 일반화하지 않음` }] : []),
          ...(input.masterMessage ? [{ type: 'text', label: '전승자의 말', text: input.masterMessage }] : []),
        ],
      },
      {
        heading: '10. 확인 필요 항목',
        blocks: checkBlocks,
      },
    ],
    footer: `사실 정보(일시·장소·정원·참가비·비용·준비물·모집)는 운영관리자 입력값 그대로이고, 7번의 수익 계산은 프로그램이 입력값으로 계산함. 한 줄 소개, 추천 대상, 2·9번의 서술은 AI가 작성함. "${AI_MARK}" 표시 부분은 확정 전 임시값(더미)임.`,
  };
}

// ── 마크다운 ─────────────────────────────────────────────

const mdCell = (v) => String(v).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ');

function mdTable(head, rows) {
  return [
    `| ${head.map(mdCell).join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`),
  ].join('\n');
}

function mdBlock(block) {
  const label = block.label ? `**${block.label}**\n\n` : '';
  if (block.type === 'pairs') return label + mdTable(['항목', '내용'], block.rows);
  if (block.type === 'table') return label + mdTable(block.head, block.rows);
  if (block.type === 'list') return label + block.items.map((i) => `- ${i}`).join('\n');
  return label + block.text;
}

export function renderMarkdown(input, ai, warnings = [], proposals = []) {
  const doc = buildDocument(input, ai, warnings, proposals);
  return [
    `# ${doc.title}`,
    `**${doc.subtitle}**`,
    `> ${doc.notice}`,
    ...doc.sections.map((s) => [`## ${s.heading}`, ...s.blocks.map(mdBlock)].join('\n\n')),
    '---',
    `*${doc.footer}*`,
    '',
  ].join('\n\n');
}

// ── HTML (A4 인쇄용, 파일 하나로 열림) ────────────────────

const esc = (v) => String(v)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** 임시값 표시를 눈에 띄는 딱지로 바꾼다. (이미 esc()를 거친 글에만 쓴다) */
const badge = (escaped) => [AI_MARK, PROPOSAL_MARK].reduce(
  (text, mark) => text.replaceAll(esc(mark), `<span class="tmp">${esc(mark)}</span>`), escaped);
const cellHtml = (v) => badge(esc(v));

function htmlTable(head, rows, cls = '') {
  return `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${cellHtml(h)}</th>`).join('')}</tr></thead>`
    + `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${cellHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function htmlBlock(block) {
  const label = block.label ? `<h3>${cellHtml(block.label)}</h3>` : '';
  if (block.type === 'pairs') {
    return `${label}<table class="pairs"><tbody>${block.rows.map(([k, v]) => `<tr><th>${cellHtml(k)}</th><td>${cellHtml(v)}</td></tr>`).join('')}</tbody></table>`;
  }
  if (block.type === 'table') return label + htmlTable(block.head, block.rows);
  if (block.type === 'list') return `${label}<ul>${block.items.map((i) => `<li>${cellHtml(i)}</li>`).join('')}</ul>`;
  return `${label}<p>${cellHtml(block.text)}</p>`;
}

const HTML_STYLE = `
@page{size:A4;margin:16mm}
*{box-sizing:border-box}
body{margin:0;background:#eee;color:#111;font-family:"Pretendard","Malgun Gothic","Apple SD Gothic Neo",sans-serif;font-size:13px;line-height:1.55;word-break:keep-all}
main{max-width:210mm;margin:24px auto;background:#fff;padding:16mm}
h1{font-size:22px;margin:0 0 4px;letter-spacing:-.02em}
.sub{font-size:15px;font-weight:600;margin:0 0 18px;padding-bottom:12px;border-bottom:2px solid #111}
h2{font-size:14px;margin:20px 0 8px;padding:4px 8px;background:#f1f1ef;border-left:3px solid #111}
h3{font-size:12.5px;margin:10px 0 4px;color:#333}
p{margin:4px 0}
ul{margin:4px 0;padding-left:18px}
table{width:100%;border-collapse:collapse;margin:4px 0}
th,td{border:1px solid #bbb;padding:5px 8px;text-align:left;vertical-align:top}
thead th{background:#f7f7f5;font-weight:600}
table.pairs th{width:26%;background:#f7f7f5;font-weight:600}
section{break-inside:avoid}
td:nth-child(n+2){word-break:keep-all}
.notice{margin:0 0 14px;padding:8px 10px;border:1px dashed #b45309;background:#fff8eb;font-size:12px}
.tmp{display:inline-block;padding:0 6px;border:1px dashed #b45309;border-radius:3px;background:#fff8eb;color:#92400e;font-size:11px;font-weight:600;white-space:nowrap}
footer{margin-top:20px;padding-top:8px;border-top:1px solid #bbb;font-size:11px;color:#555}
@media print{body{background:#fff}main{margin:0;padding:0;max-width:none}}
`;

export function renderHtml(input, ai, warnings = [], proposals = []) {
  const doc = buildDocument(input, ai, warnings, proposals);
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.title)} - ${esc(doc.subtitle)}</title>
<style>${HTML_STYLE}</style>
</head>
<body>
<main>
<h1>${esc(doc.title)}</h1>
<p class="sub">${esc(doc.subtitle)}</p>
<p class="notice">${cellHtml(doc.notice)}</p>
${doc.sections.map((s) => `<section><h2>${cellHtml(s.heading)}</h2>${s.blocks.map(htmlBlock).join('')}</section>`).join('\n')}
<footer>${cellHtml(doc.footer)}</footer>
</main>
</body>
</html>
`;
}
