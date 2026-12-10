import { validateInput } from './validate-input.js';
import { validateOutput, parseOutput } from './validate-output.js';
import { buildMessages, buildRetryMessage } from './build-messages.js';
import { renderMarkdown, renderHtml } from './render.js';

export { validateInput, inputSchema } from './validate-input.js';
export { validateOutput, parseOutput, outputSchema } from './validate-output.js';
export { buildMessages, buildRetryMessage, loadSystemPrompt } from './build-messages.js';
export { renderMarkdown, renderHtml, buildDocument } from './render.js';
export { deriveFacts } from './facts.js';
export { proposeDesign, applyProposals, productMismatch, reference } from './propose.js';

/** 필수 입력이 빠졌을 때 던지는 오류. errors에 빠진 항목 목록이 들어 있다. */
export class InputError extends Error {
  constructor(errors) {
    super(`입력이 완성되지 않았습니다: ${errors.map((e) => e.message).join(' ')}`);
    this.name = 'InputError';
    this.errors = errors;
  }
}

/** AI 출력이 다시 시도해도 검사를 통과하지 못했을 때 던지는 오류 */
export class OutputError extends Error {
  constructor(errors) {
    super(`AI 출력이 검사를 통과하지 못했습니다: ${errors.join(' ')}`);
    this.name = 'OutputError';
    this.errors = errors;
  }
}

/**
 * 입력 → 기획안. API를 부르는 부분(callLLM)만 끼우면 된다.
 *
 * @param {object} input 운영관리자 입력 (schema/input.schema.json)
 * @param {(req: {system: string, messages: {role: 'user'|'assistant', content: string}[]}) => Promise<string|object>} callLLM
 *        AI를 부르는 함수. system과 messages를 받아 AI의 답(글 또는 JSON 객체)을 돌려준다.
 * @param {{maxRetries?: number, proposals?: object[]}} [options] maxRetries: 검사에서 걸렸을 때 다시 시키는 횟수 (기본 1).
 *        proposals: applyProposals()가 돌려준 제안 목록. 넣으면 양식에 "사례 기준 제안" 표시와 근거가 붙는다.
 * @returns {Promise<{markdown: string, html: string, ai: object, warnings: string[], attempts: number}>}
 */
export async function createClassPlan(input, callLLM, { maxRetries = 1, proposals = [] } = {}) {
  const checked = validateInput(input);
  if (!checked.ok) throw new InputError(checked.errors);

  const { system, user } = buildMessages(input);
  const messages = [{ role: 'user', content: user }];
  let lastErrors = [];

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    const reply = await callLLM({ system, messages });

    let ai;
    let result;
    try {
      ai = parseOutput(reply);
      result = validateOutput(ai, input);
    } catch (error) {
      result = { ok: false, errors: [error.message], warnings: [] };
    }

    if (result.ok) {
      return {
        markdown: renderMarkdown(input, ai, result.warnings, proposals),
        html: renderHtml(input, ai, result.warnings, proposals),
        ai,
        warnings: result.warnings,
        attempts: attempt,
      };
    }

    lastErrors = result.errors;
    messages.push(
      { role: 'assistant', content: typeof reply === 'string' ? reply : JSON.stringify(reply) },
      { role: 'user', content: buildRetryMessage(result.errors) },
    );
  }

  throw new OutputError(lastErrors);
}
