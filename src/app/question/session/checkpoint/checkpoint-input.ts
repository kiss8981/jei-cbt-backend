import { createHash } from 'node:crypto';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import {
  QuestionType,
  userAnswerKeyMapping,
} from 'src/common/constants/question-type.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import type { Answer } from 'src/entities/answer.entity';
import type { QuestionSessionMap } from 'src/entities/question-session-map.entity';

function invalid(): never {
  throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasFields(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    record(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

export function checkpointId(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    return String(value);
  if (
    typeof value === 'string' &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  )
    return value;
  return invalid();
}

export function checkpointInput(body: unknown) {
  if (
    !hasFields(body, ['revision', 'currentQuestionMapId', 'drafts']) ||
    typeof body.revision !== 'number' ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    body.revision >= Number.MAX_SAFE_INTEGER ||
    !Array.isArray(body.drafts)
  )
    return invalid();
  const drafts = body.drafts.map((entry) => {
    if (
      !(
        hasFields(entry, ['questionMapId', 'answer']) ||
        hasFields(entry, ['questionMapId', 'answer', 'baseAnsweredAt'])
      ) ||
      !(entry.answer === null || record(entry.answer))
    )
      return invalid();
    const baseAnsweredAt = entry.baseAnsweredAt ?? null;
    if (
      baseAnsweredAt !== null &&
      (typeof baseAnsweredAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(baseAnsweredAt))
    )
      return invalid();
    return {
      questionMapId: checkpointId(entry.questionMapId),
      answer: entry.answer,
      baseAnsweredAt,
    };
  });
  if (new Set(drafts.map((d) => d.questionMapId)).size !== drafts.length)
    return invalid();
  return {
    revision: body.revision,
    currentQuestionMapId: checkpointId(body.currentQuestionMapId),
    drafts: drafts.sort((a, b) =>
      a.questionMapId.localeCompare(b.questionMapId),
    ),
  };
}

export function checkpointHash(input: object): string {
  // Browser retries can serialize object keys in a different order.
  const json = JSON.stringify(input, (_key, value) =>
    record(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  );
  return createHash('sha256').update(json).digest('hex');
}

export function transitionInput(
  body: unknown,
  action: 'start' | 'resume' | 'finish',
) {
  const fields =
    action === 'start' ? ['revision', 'timeLimitMinutes'] : ['revision'];
  if (
    !hasFields(body, fields) ||
    typeof body.revision !== 'number' ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    body.revision >= Number.MAX_SAFE_INTEGER
  )
    return invalid();
  if (
    action === 'start' &&
    (typeof body.timeLimitMinutes !== 'number' ||
      !Number.isSafeInteger(body.timeLimitMinutes) ||
      body.timeLimitMinutes < 1 ||
      !Number.isSafeInteger(body.timeLimitMinutes * 60000))
  )
    return invalid();
  return {
    revision: body.revision,
    timeLimitMinutes: body.timeLimitMinutes as number | undefined,
  };
}

type Option = Pick<Answer, 'id' | 'pairingAnswerId' | 'orderIndex'>;

export function validateDraft(
  answer: unknown,
  type: QuestionType,
  options: Option[],
): QuestionSessionMap['draftAnswer'] {
  if (answer === null) return null;
  const key = userAnswerKeyMapping[type];
  if (!key || !hasFields(answer, [key])) return invalid();
  const value = answer[key];
  switch (type) {
    case QuestionType.TRUE_FALSE:
      if (typeof value !== 'boolean') return invalid();
      break;
    case QuestionType.SHORT_ANSWER:
    case QuestionType.MULTIPLE_CHOICE_INPUT:
    case QuestionType.INTERVIEW:
    case QuestionType.COMPLETION:
      if (typeof value !== 'string') return invalid();
      break;
    case QuestionType.MULTIPLE_CHOICE: {
      const choices = new Set(options.map((option) => String(option.id)));
      if (
        !Array.isArray(value) ||
        !value.every((id) => choices.has(checkpointId(id))) ||
        new Set(value.map(String)).size !== value.length
      )
        return invalid();
      break;
    }
    case QuestionType.MATCHING: {
      const left = new Set(
        options
          .filter((o) => o.pairingAnswerId == null)
          .map((o) => String(o.id)),
      );
      const right = new Set(
        options
          .filter((o) => o.pairingAnswerId != null)
          .map((o) => String(o.id)),
      );
      if (
        !Array.isArray(value) ||
        !value.every(
          (pair) =>
            hasFields(pair, ['leftItemId', 'rightItemId']) &&
            left.has(checkpointId(pair.leftItemId)) &&
            right.has(checkpointId(pair.rightItemId)),
        ) ||
        new Set(value.map((p) => String(p.leftItemId))).size !== value.length
      )
        return invalid();
      break;
    }
    case QuestionType.MULTIPLE_SHORT_ANSWER: {
      const slots = new Set(options.map((o) => o.orderIndex));
      if (
        !Array.isArray(value) ||
        !value.every(
          (item) =>
            hasFields(item, ['orderIndex', 'content']) &&
            typeof item.orderIndex === 'number' &&
            slots.has(item.orderIndex) &&
            typeof item.content === 'string',
        ) ||
        new Set(value.map((item) => item.orderIndex)).size !== value.length
      )
        return invalid();
      break;
    }
    default:
      return invalid();
  }
  return answer;
}
