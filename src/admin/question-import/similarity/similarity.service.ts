import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionSearchIndex } from 'src/entities/question-search-index.entity';
import { Question } from 'src/entities/question.entity';
import { DuplicateGrade, ImportDuplicate } from '../types/import-draft';
import { questionHashes } from './hashes';
import { ngrams } from './minhash';
import { normalizeText } from './normalize';
import {
  validateImportDraft,
  validationCodes,
} from '../assemble/draft.validator';

export interface SimilarityCandidate {
  questionId?: number;
  itemId?: number;
  unitId: number | null;
  unitKey?: string;
  groupId?: number | null;
  bodyHash: string;
  fullHash: string;
  normText: string;
  contentSig: number[];
  imageSig: string[] | null;
}
const rank: Record<DuplicateGrade, number> = {
  ANSWER_MISMATCH: 0,
  SAME_UNIT_EXACT: 1,
  OTHER_UNIT_EXACT: 2,
  NEAR: 3,
  HINT: 4,
};

const numbers = (value: string) =>
  [...new Set(value.match(/\d+/g) ?? [])].sort().join(',');
const negate = (value: string) =>
  /않[은는]|아닌|없는|틀린|못한|not|except|incorrect/iu.test(value);
const threshold = (value: string, fallback: number) => {
  const number = Number(value);
  return number > 0 && number <= 1 ? number : fallback;
};

export function dice(left: string, right: string) {
  if (left === right) return left ? 1 : 0;
  const a = ngrams(left, 2);
  const b = ngrams(right, 2);
  let same = 0;
  for (const gram of a) if (b.has(gram)) same++;
  return a.size + b.size ? (2 * same) / (a.size + b.size) : 0;
}

function hashDistance(a: string, b: string) {
  if (!/^[a-f0-9]{16}$/i.test(a) || !/^[a-f0-9]{16}$/i.test(b)) return Infinity;
  let mask = BigInt('0x' + a) ^ BigInt('0x' + b);
  let count = 0;
  while (mask) {
    mask &= mask - 1n;
    count++;
  }
  return count;
}

function compareImages(a: string[] | null, b: string[] | null) {
  if (a == null || b == null)
    return { same: false, note: '이미지 비교 불가: 직접 확인' };
  if (a.length !== b.length) return { same: false, note: '이미지 다름' };
  const distance = Math.max(
    0,
    ...a.map((value, index) => hashDistance(value, b[index])),
  );
  return { same: distance <= 4, note: distance > 10 ? '이미지 다름' : null };
}

export function gradeSimilarity(
  a: SimilarityCandidate,
  b: SimilarityCandidate,
): ImportDuplicate | null {
  const body = a.bodyHash === b.bodyHash;
  const full = a.fullHash === b.fullHash;
  const images = compareImages(a.imageSig, b.imageSig);
  const score = body ? 1 : dice(a.normText, b.normText);
  const notes = [];
  if (numbers(a.normText) !== numbers(b.normText)) notes.push('숫자 다름');
  if (negate(a.normText) !== negate(b.normText)) notes.push('부정 표현 다름');
  if (images.note) notes.push(images.note);
  let grade: DuplicateGrade;
  if (body && !full && images.same) grade = 'ANSWER_MISMATCH';
  else if (full && images.same && (a.unitId != null || a.unitKey)) {
    const same =
      (a.unitId != null && Number(a.unitId) === Number(b.unitId)) ||
      (a.unitKey && a.unitKey === b.unitKey);
    grade = same ? 'SAME_UNIT_EXACT' : 'OTHER_UNIT_EXACT';
  } else if (
    body ||
    score >= threshold(process.env.QUESTION_IMPORT_SIM_NEAR, 0.8)
  ) {
    grade = 'NEAR';
    if (full && images.same && a.unitId == null && !a.unitKey)
      notes.push('동일 문항: 능력단위 확정 후 판정');
  } else if (score >= threshold(process.env.QUESTION_IMPORT_SIM_HINT, 0.6))
    grade = 'HINT';
  else return null;
  return { grade, score, notes, questionId: b.questionId, itemId: b.itemId };
}

function estimate(a: number[], b: number[]) {
  if (!a?.length || a.length !== b?.length) return 0;
  let overlap = 0;
  for (let index = 0; index < a.length; index++)
    if (a[index] === b[index]) overlap++;
  return overlap / a.length;
}

export function unitFrom(
  item: QuestionImportItem,
  section: QuestionImportSection,
) {
  return item.unitId != null
    ? { id: Number(item.unitId), newName: null }
    : item.newUnitName
      ? { id: null, newName: item.newUnitName.trim() }
      : {
          id: section.unitId == null ? null : Number(section.unitId),
          newName: section.newUnitName?.trim() || null,
        };
}

export function suggestUnit<T extends { name: string }>(
  name: string,
  units: T[],
) {
  const text = normalizeText(name);
  return units
    .map((unit) => ({ unit, score: dice(text, normalizeText(unit.name)) }))
    .filter((candidate) => candidate.score >= 0.9)
    .sort((a, b) => b.score - a.score)[0]?.unit;
}

@Injectable()
export class QuestionImportSimilarityService {
  async refresh(
    manager: EntityManager,
    jobId: number,
    target?: QuestionImportItem,
    previousTarget?: QuestionImportItem,
  ) {
    const [sections, groups, assets, items, all] = await Promise.all([
      manager.findBy(QuestionImportSection, { jobId }),
      manager.findBy(QuestionImportGroup, { jobId }),
      manager.findBy(QuestionImportAsset, { jobId }),
      manager.find(QuestionImportItem, {
        where: { jobId },
        order: { orderIndex: 'ASC', id: 'ASC' },
      }),
      manager.find(QuestionSearchIndex),
    ]);
    const owned = new Map(assets.map((asset) => [Number(asset.id), asset]));
    const bySection = new Map(
      sections.map((section) => [Number(section.id), section]),
    );
    const byGroup = new Map(groups.map((group) => [Number(group.id), group]));
    let changedPredecessor: SimilarityCandidate[] = [];
    const comparisons: {
      item: QuestionImportItem;
      candidate: SimilarityCandidate;
    }[] = [];
    for (const entry of items) {
      const item =
        target && Number(target.id) === Number(entry.id) ? target : entry;
      const group = byGroup.get(Number(item.groupId));
      const section = bySection.get(Number(item.sectionId));
      if (!section || !item.draft || item.reviewStatus === 'REGISTERED')
        continue;
      const source = this.candidate(item, section, group, owned);
      const selected = Number(target?.id) === Number(item.id);
      if (selected && previousTarget) {
        const previousGroup = byGroup.get(Number(previousTarget.groupId));
        changedPredecessor = [
          source,
          this.candidate(
            previousTarget,
            bySection.get(Number(previousTarget.sectionId)),
            previousGroup,
            owned,
          ),
        ];
      }
      const dependent =
        !selected &&
        changedPredecessor.length > 0 &&
        (item.duplicates.some(
          (match) => Number(match.itemId) === Number(target.id),
        ) ||
          changedPredecessor.some((prior) => {
            const sameGroup =
              source.groupId != null && source.groupId === prior.groupId;
            return sameGroup || Boolean(gradeSimilarity(source, prior));
          }));
      const targetMatches = !target || selected || dependent;
      if (targetMatches) {
        const exact = [];
        const approximate: {
          estimate: number;
          candidate: SimilarityCandidate;
        }[] = [];
        for (const index of all) {
          if (
            index.bodyHash === source.bodyHash ||
            index.fullHash === source.fullHash
          )
            exact.push(index);
          else {
            const value = estimate(source.contentSig, index.contentSig);
            if (value >= 0.45)
              approximate.push({ estimate: value, candidate: index });
          }
        }
        const matches = [
          ...exact,
          ...approximate
            .sort((a, b) => b.estimate - a.estimate)
            .slice(0, 20)
            .map(({ candidate }) => candidate),
        ]
          .map((candidate) => gradeSimilarity(source, candidate))
          .filter(Boolean);
        for (const prior of comparisons) {
          if (
            prior.item.reviewStatus === 'EXCLUDED' ||
            prior.item.support !== 'SUPPORTED'
          )
            continue;
          const sameGroup =
            source.groupId != null &&
            source.groupId === prior.candidate.groupId;
          const a = sameGroup
            ? { ...source, ...questionHashes(item.draft) }
            : source;
          const b = sameGroup
            ? { ...prior.candidate, ...questionHashes(prior.item.draft) }
            : prior.candidate;
          const grade = gradeSimilarity(a, b);
          if (grade) matches.push(grade);
        }
        const duplicates = matches
          .sort((a, b) => rank[a.grade] - rank[b.grade] || b.score - a.score)
          .slice(0, 5);
        const unit = unitFrom(item, section);
        const issues = [
          ...item.issues.filter((issue) => !validationCodes.has(issue.code)),
          ...validateImportDraft(item.draft, {
            answerStatus: item.answerStatus,
            sourceAnswers: item.answerEvidence
              ?.filter((entry) => entry.source !== 'MANUAL')
              .map((entry) => entry.raw),
            unitResolved: unit.id != null || Boolean(unit.newName),
            hasAsset: (id) =>
              owned.has(Number(id)) &&
              !owned.get(Number(id)).kind.startsWith('SOURCE_'),
            groupAssets: group?.assetIds,
            blocked: matches.some((match) => match.grade === 'SAME_UNIT_EXACT'),
          }),
        ];
        const changed =
          JSON.stringify(item.duplicates) !== JSON.stringify(duplicates);
        Object.assign(item, {
          bodyHash: source.bodyHash,
          fullHash: source.fullHash,
          normText: source.normText,
          contentSig: source.contentSig,
          duplicates,
          issues,
          ...(changed ? { duplicateDecision: 'NONE' } : {}),
          ...(changed && item.reviewStatus === 'APPROVED'
            ? {
                reviewStatus: 'PENDING',
                approvedSnapshotHash: null,
                version: item.version + 1,
              }
            : {}),
        });
        await manager.save(QuestionImportItem, item);
      }
      comparisons.push({ item, candidate: source });
    }
    return target;
  }

  candidate(
    item: QuestionImportItem,
    section: QuestionImportSection,
    group: QuestionImportGroup | undefined,
    assets: Map<number, QuestionImportAsset>,
  ): SimilarityCandidate {
    const { draft } = item;
    const ids = [
      ...(group?.assetIds ?? []),
      ...draft.photoAssetIds,
      ...draft.answers.flatMap((answer) =>
        answer.assetId == null ? [] : [answer.assetId],
      ),
    ];
    const hashes = ids.map((id) => assets.get(Number(id))?.dhash);
    const unit = unitFrom(item, section);
    return {
      itemId: Number(item.id),
      unitId: unit.id,
      unitKey: unit.newName ? normalizeText(unit.newName) : undefined,
      groupId: item.groupId == null ? null : Number(item.groupId),
      ...questionHashes({ ...draft, passage: group?.passage }),
      imageSig: hashes.every(Boolean) ? hashes : null,
    };
  }

  async conflictsAtCommit(
    manager: EntityManager,
    candidate: SimilarityCandidate,
  ) {
    const indexes = await manager
      .createQueryBuilder(QuestionSearchIndex, 'search')
      .innerJoin(Question, 'q', 'q.id = search.questionId')
      .where('search.bodyHash = :bodyHash', { bodyHash: candidate.bodyHash })
      .getMany();
    return indexes
      .map((index) => gradeSimilarity(candidate, index))
      .filter(
        (match) =>
          match?.grade === 'SAME_UNIT_EXACT' ||
          match?.grade === 'ANSWER_MISMATCH',
      );
  }
}
