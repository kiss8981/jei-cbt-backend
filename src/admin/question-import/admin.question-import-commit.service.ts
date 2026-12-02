import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, Not } from 'typeorm';
import { AdminQuestionService } from '../question/admin.question.service';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { CreateQuestionAdminDto } from 'src/dtos/admin/question/create-question.admin.dto';
import { CommitQuestionImportDto } from 'src/dtos/admin/question-import/commit.admin.dto';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { QuestionSearchIndex } from 'src/entities/question-search-index.entity';
import { Question } from 'src/entities/question.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportCommit } from 'src/entities/question-import-commit.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { Unit } from 'src/entities/unit.entity';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { AdminQuestionImportService } from './admin.question-import.service';
import {
  approvalHash,
  assertApprovable,
  invalidateApproval,
} from './review/approval';
import { importCommitHash, permanentPhotoKey } from './review/commit-identity';
import { activity } from './question-import.config';
import {
  QuestionImportSimilarityService,
  unitFrom,
} from './similarity/similarity.service';
import {
  QUESTION_INDEX_VERSION,
  upsertQuestionSearchIndex,
} from './similarity/question-search-index.service';

type Request = CommitQuestionImportDto['items'];
type Media = {
  key: string;
  asset: QuestionImportAsset;
  position: number;
  kind: 'q' | 'a' | 'g';
  owner: number;
};

/** 등록된 문제의 출처 표시. 예: "공개집.hwpx / 1회차 문제해결" */
export function importSourceLabel(
  fileName: string,
  section: Pick<QuestionImportSection, 'label' | 'round' | 'subject'>,
) {
  const round = section.round?.trim();
  const area = section.subject?.trim() || section.label.trim();
  const part = round
    ? area.startsWith(round)
      ? area
      : `${round} ${area}`
    : area;
  return [fileName, part.replace(/\s+/gu, ' ')].join(' / ').slice(0, 255);
}

function blocked() {
  return new CustomHttpException(ErrorCodes.IMPORT_COMMIT_BLOCKED);
}

@Injectable()
export class AdminQuestionImportCommitService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly jobs: AdminQuestionImportService,
    private readonly questions: AdminQuestionService,
    private readonly similarity: QuestionImportSimilarityService,
    private readonly storage: AwsS3ApiAdapter,
  ) {}

  async detail(jobId: number, commitId: number) {
    await this.jobs.getJob(jobId);
    const commit = await this.manager.findOneBy(QuestionImportCommit, {
      jobId,
      id: commitId,
    });
    if (!commit) throw new CustomHttpException(ErrorCodes.IMPORT_JOB_NOT_FOUND);
    return commit;
  }

  async summary(jobId: number) {
    const job = await this.jobs.getJob(jobId);
    if (!['REVIEW_READY', 'COMPLETED', 'EXPIRED'].includes(job.status))
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const sections = await this.manager.findBy(QuestionImportSection, {
      jobId,
    });
    const items = await this.manager.find(QuestionImportItem, {
      where: { jobId },
      order: { orderIndex: 'ASC', id: 'ASC' },
    });
    const approved = items.filter(
      (item) =>
        item.reviewStatus === 'APPROVED' && item.support === 'SUPPORTED',
    );
    const unitIds = [
      ...new Set(
        approved.flatMap((item) => {
          const { id } = unitFrom(
            item,
            sections.find(
              (section) => String(section.id) === String(item.sectionId),
            ),
          );
          return id ? [id] : [];
        }),
      ),
    ];
    const units = unitIds.length
      ? await this.manager.findBy(Unit, { id: In(unitIds) })
      : [];
    const byUnit = new Map<
      string,
      { unitId: number | null; name: string; count: number; isNew: boolean }
    >();
    for (const item of approved) {
      const unit = unitFrom(
        item,
        sections.find(
          (section) => String(section.id) === String(item.sectionId),
        ),
      );
      const name =
        unit.newName ||
        units.find((row) => Number(row.id) === unit.id)?.name ||
        '미지정';
      const key = unit.id ? String(unit.id) : 'new:' + name;
      const counts = byUnit.get(key) ?? {
        unitId: unit.id,
        name,
        count: 0,
        isNew: Boolean(unit.newName),
      };
      counts.count++;
      byUnit.set(key, counts);
    }
    const reviewTimes = items.flatMap((item) =>
      item.firstOpenedAt && item.decidedAt
        ? [
            Math.max(
              0,
              new Date(item.decidedAt).getTime() -
                new Date(item.firstOpenedAt).getTime(),
            ),
          ]
        : [],
    );
    const warnings = approved
      .filter((item) =>
        item.issues.some((issue) => issue.severity === 'warning'),
      )
      .map((item) => Number(item.id));
    const blockers = approved
      .filter((item) => item.issues.some((issue) => issue.severity === 'error'))
      .map((item) => Number(item.id));
    return {
      approved: approved.length,
      held: items.filter((item) => item.reviewStatus === 'HELD').length,
      pending: items.filter((item) => item.reviewStatus === 'PENDING').length,
      excluded: items.filter((item) => item.reviewStatus === 'EXCLUDED').length,
      registered: items.filter((item) => item.reviewStatus === 'REGISTERED')
        .length,
      unsupported: items.filter((item) => item.support === 'UNSUPPORTED')
        .length,
      blocked: items.filter((item) =>
        item.issues.some((issue) => issue.code === 'DUPLICATE_BLOCKED'),
      ).length,
      byUnit: [...byUnit.values()],
      newUnits: [...byUnit.values()]
        .filter((row) => row.isNew)
        .map((row) => row.name),
      groups: new Set(
        approved.flatMap((item) =>
          item.groupId ? [String(item.groupId)] : [],
        ),
      ).size,
      warnings,
      blockers,
      items: approved.map((item) => ({
        itemId: Number(item.id),
        version: item.version,
        sourceNumber: item.sourceNumber,
        title: item.titlePreview,
      })),
      metrics: {
        expected: job.stats?.expected,
        found: job.stats?.found,
        conflicts: items.filter((item) => item.answerStatus === 'CONFLICT')
          .length,
        edited: items.filter((item) => item.edited).length,
        meanReviewMs: reviewTimes.length
          ? Math.round(
              reviewTimes.reduce((a, b) => a + b, 0) / reviewTimes.length,
            )
          : null,
      },
    };
  }

  private async existing(
    manager: EntityManager,
    jobId: number,
    requestKey: string,
    requestHash: string,
  ) {
    const record = await manager.findOneBy(QuestionImportCommit, {
      jobId,
      requestKey,
    });
    if (!record) return null;
    if (record.requestHash !== requestHash)
      throw new CustomHttpException(ErrorCodes.IMPORT_COMMIT_KEY_CONFLICT);
    return { ...record.result, commitId: Number(record.id) };
  }

  async commit(jobId: number, adminId: number, dto: CommitQuestionImportDto) {
    if (
      !dto.items?.length ||
      dto.items.length > 500 ||
      new Set(dto.items.map((item) => item.itemId)).size !== dto.items.length
    )
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    const hash = importCommitHash(dto.items);
    const previous = await this.existing(
      this.manager,
      jobId,
      dto.requestKey,
      hash,
    );
    if (previous) return previous;
    const job = await this.jobs.getJob(jobId);
    if (job.status !== 'REVIEW_READY' || job.expiresAt <= new Date())
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const selection = await this.selection(this.manager, jobId, dto.items);
    const media = await this.prepare(
      jobId,
      selection.ready,
      selection.groups,
      selection.assets,
      dto,
      selection.sections,
      await this.liveVersions(this.manager, selection.groups),
    );
    const work = async (manager: EntityManager) => {
      const job = await this.jobs.getJob(jobId, manager, true);
      const existing = await this.existing(
        manager,
        jobId,
        dto.requestKey,
        hash,
      );
      if (existing) return existing;
      if (job.status !== 'REVIEW_READY' || job.expiresAt <= new Date())
        throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
      const { ready, skippedItemIds, groups, assets, sections } =
        await this.selection(manager, jobId, dto.items, true);

      const units = await this.resolveUnits(manager, ready, sections);
      const unitIds = [...new Set([...units.mapping.values()])].sort(
        (a, b) => a - b,
      );
      if (unitIds.length) {
        const locked = await manager.find(Unit, {
          where: { id: In(unitIds) },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });
        if (locked.length !== unitIds.length) throw blocked();
      }
      if (ready.length) {
        const missing = await manager
          .createQueryBuilder(Question, 'question')
          .leftJoin(
            QuestionSearchIndex,
            'search',
            'search.questionId = question.id',
          )
          .where(
            'search.questionId IS NULL OR search.indexVersion <> :version',
            { version: QUESTION_INDEX_VERSION },
          )
          .getExists();
        if (missing)
          throw new CustomHttpException(
            {
              ...ErrorCodes.IMPORT_COMMIT_BLOCKED,
              message:
                '기존 문제 검색 색인을 만드는 중입니다. 완료 후 다시 등록해 주세요.',
            },
            200,
          );
      }
      const versions = await this.liveVersions(manager, groups);
      for (const item of ready)
        this.validate(
          item,
          dto,
          sections.get(Number(item.sectionId)),
          groups.get(Number(item.groupId)),
          versions.get(Number(item.groupId)),
        );
      const registeredGroups = new Map<number, QuestionGroup>();
      const questionIds: number[] = [];
      const commit = await manager.save(QuestionImportCommit, {
        jobId,
        requestKey: dto.requestKey,
        requestHash: hash,
        adminId,
        itemRefs: dto.items,
        result: {
          questionIds: [],
          groupIds: [],
          unitIds: [],
          count: 0,
          skippedItemIds: [],
        },
      });
      for (const item of ready) {
        const section = sections.get(Number(item.sectionId));
        const group = groups.get(Number(item.groupId));
        const unitId = units.mapping.get(Number(item.id));
        let live: QuestionGroup | undefined;
        if (group) {
          live = registeredGroups.get(Number(group.id));
          if (!live) {
            live = group.createdGroupId
              ? await manager.findOne(QuestionGroup, {
                  where: { id: group.createdGroupId },
                  lock: { mode: 'pessimistic_write' },
                })
              : null;
            if (group.createdGroupId && !live) throw blocked();
            if (!live) {
              live = await manager.save(QuestionGroup, {
                unitId,
                title: group.title,
                passage: group.passage,
                sourceImportJobId: jobId,
              });
              for (const [index, assetId] of group.assetIds.entries())
                await this.mapPhoto(
                  manager,
                  media,
                  assets,
                  jobId,
                  'g',
                  Number(group.id),
                  index + 1,
                  assetId,
                  { questionGroupId: live.id },
                );
              group.createdGroupId = live.id;
              await manager.save(QuestionImportGroup, group);
            }
            registeredGroups.set(Number(group.id), live);
          }
          if (Number(live.unitId) !== unitId) throw blocked();
        }
        const groupForMatch =
          group && live
            ? {
                ...group,
                passage: live.passage,
                assetIds: live.version > 1 ? [] : group.assetIds,
              }
            : group;
        const candidate = {
          ...this.similarity.candidate(item, section, groupForMatch, assets),
          unitId,
          unitKey: undefined,
        };
        if (
          live?.version > 1 &&
          (await manager.existsBy(PhotoMap, { questionGroupId: live.id }))
        )
          candidate.imageSig = null;
        const conflicts = await this.similarity.conflictsAtCommit(
          manager,
          candidate,
        );
        if (
          conflicts.some(
            (match) =>
              match.grade === 'SAME_UNIT_EXACT' ||
              !item.duplicates.some(
                (old) =>
                  old.grade === match.grade &&
                  Number(old.questionId) === Number(match.questionId),
              ),
          )
        )
          throw new CustomHttpException(
            conflicts.some((match) => match.grade === 'SAME_UNIT_EXACT')
              ? ErrorCodes.IMPORT_DUPLICATE_BLOCKED
              : ErrorCodes.IMPORT_COMMIT_BLOCKED,
          );

        const { question, answerIds } = await this.questions.createWithManager(
          this.createDto(item, unitId),
          manager,
          {
            groupId: live ? Number(live.id) : null,
            groupOrder: live ? item.groupOrder : null,
            sourceImportJobId: jobId,
            sourceLabel: importSourceLabel(job.originalName, section),
            sourceNumber: item.sourceNumber,
          },
        );
        for (const [index, assetId] of item.draft.photoAssetIds.entries())
          await this.mapPhoto(
            manager,
            media,
            assets,
            jobId,
            'q',
            Number(item.id),
            index + 1,
            assetId,
            { questionId: question.id },
          );
        for (const [index, answer] of item.draft.answers.entries()) {
          if (answer.assetId == null) continue;
          if (!answerIds[index]) throw blocked();
          await this.mapPhoto(
            manager,
            media,
            assets,
            jobId,
            'a',
            Number(item.id),
            index + 1,
            answer.assetId,
            { answerId: answerIds[index] },
          );
        }
        await upsertQuestionSearchIndex(
          manager,
          question.id,
          candidate.imageSig,
        );
        await manager.update(QuestionImportItem, item.id, {
          reviewStatus: 'REGISTERED',
          commitId: commit.id,
          createdQuestionId: question.id,
        });
        questionIds.push(Number(question.id));
      }
      await this.rememberUnits(manager, jobId, units.created);
      const rest = await manager.findBy(QuestionImportItem, {
        jobId,
        support: 'SUPPORTED',
        reviewStatus: Not('REGISTERED'),
      });
      const remaining = {
        approved: rest.filter((item) => item.reviewStatus === 'APPROVED')
          .length,
        held: rest.filter((item) => item.reviewStatus === 'HELD').length,
        pending: rest.filter((item) => item.reviewStatus === 'PENDING').length,
      };
      const groupIds = [...registeredGroups.values()].map((group) =>
        Number(group.id),
      );
      const result = {
        questionIds,
        groupIds,
        unitIds,
        count: questionIds.length,
        skippedItemIds,
        remaining,
      };
      await manager.update(QuestionImportCommit, commit.id, { result });
      const registered = await manager.countBy(QuestionImportItem, {
        jobId,
        reviewStatus: 'REGISTERED',
      });
      const complete =
        !remaining.approved && !remaining.held && !remaining.pending;
      await manager.update(QuestionImportJob, jobId, {
        ...activity(),
        stats: { ...job.stats, registered },
        ...(complete ? { status: 'COMPLETED', completedAt: new Date() } : {}),
      });
      return { ...result, commitId: Number(commit.id) };
    };
    const hasNewUnits = selection.ready.some(
      (item) =>
        unitFrom(item, selection.sections.get(Number(item.sectionId))).newName,
    );
    return hasNewUnits
      ? this.withUnitNameLock(work)
      : this.manager.transaction('READ COMMITTED', work);
  }

  private async liveVersions(
    manager: EntityManager,
    groups: Map<number, QuestionImportGroup>,
  ) {
    const registered = [...groups.values()].filter(
      (group) => group.createdGroupId != null,
    );
    const live = registered.length
      ? await manager.findBy(QuestionGroup, {
          id: In(registered.map((group) => group.createdGroupId)),
        })
      : [];
    return new Map(
      registered.map((group) => [
        Number(group.id),
        live.find((row) => Number(row.id) === Number(group.createdGroupId))
          ?.version ?? -1,
      ]),
    );
  }

  private async withUnitNameLock<T>(
    work: (manager: EntityManager) => Promise<T>,
  ) {
    const query = this.manager.connection.createQueryRunner();
    await query.connect();
    let locked = false;
    try {
      const [result] = await query.query(
        "SELECT GET_LOCK(CONCAT(LEFT(DATABASE(), 36), ':import_unit_names'), 10) AS acquired",
      );
      locked = Number(result.acquired) === 1;
      if (!locked) throw blocked();
      await query.startTransaction('READ COMMITTED');
      const response = await work(query.manager);
      await query.commitTransaction();
      return response;
    } catch (error) {
      if (query.isTransactionActive) await query.rollbackTransaction();
      throw error;
    } finally {
      try {
        if (locked)
          await query.query(
            "SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(), 36), ':import_unit_names'))",
          );
      } finally {
        await query.release();
      }
    }
  }

  private async selection(
    manager: EntityManager,
    jobId: number,
    refs: Request,
    lock = false,
  ) {
    const items = await manager.find(QuestionImportItem, {
      where: { jobId, id: In(refs.map((ref) => ref.itemId)) },
      order: { orderIndex: 'ASC', id: 'ASC' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (items.length !== refs.length) throw blocked();
    const ready = items.filter((item) => item.reviewStatus !== 'REGISTERED');
    const skippedItemIds = items
      .filter((item) => item.reviewStatus === 'REGISTERED')
      .map((item) => Number(item.id));
    const sections = await manager.findBy(QuestionImportSection, { jobId });
    const groups = await manager.findBy(QuestionImportGroup, { jobId });
    const assets = await manager.findBy(QuestionImportAsset, { jobId });
    return {
      ready,
      skippedItemIds,
      sections: new Map(sections.map((x) => [Number(x.id), x])),
      groups: new Map(groups.map((x) => [Number(x.id), x])),
      assets: new Map(assets.map((x) => [Number(x.id), x])),
    };
  }

  private validate(
    item: QuestionImportItem,
    dto: CommitQuestionImportDto,
    section: QuestionImportSection,
    group?: QuestionImportGroup,
    liveVersion?: number,
  ) {
    const expected = dto.items.find((ref) => ref.itemId === Number(item.id));
    if (
      !expected ||
      item.version !== expected.version ||
      item.reviewStatus !== 'APPROVED' ||
      !section ||
      (item.groupId && !group) ||
      !item.draft ||
      item.approvedSnapshotHash !==
        approvalHash(item, section, group, liveVersion) ||
      (!dto.acknowledgeWarnings &&
        item.issues.some((issue) => issue.severity === 'warning'))
    )
      throw blocked();
    assertApprovable(item, section);
  }

  private async prepare(
    jobId: number,
    items: QuestionImportItem[],
    groups: Map<number, QuestionImportGroup>,
    assets: Map<number, QuestionImportAsset>,
    dto: CommitQuestionImportDto,
    sections: Map<number, QuestionImportSection>,
    versions: Map<number, number>,
  ) {
    const mappings = new Map<string, Media>();
    const add = (
      kind: Media['kind'],
      owner: number,
      position: number,
      assetId: number,
    ) => {
      const asset = assets.get(assetId);
      if (
        !asset?.sha256 ||
        !['image/png', 'image/jpeg'].includes(asset.mimeType) ||
        !/^[a-f\d]{64}$/i.test(asset.sha256) ||
        !asset.key.startsWith(`imports/${jobId}/assets/`)
      )
        throw blocked();
      const key = permanentPhotoKey(
        jobId,
        kind,
        owner,
        position,
        asset.sha256,
        asset.mimeType,
      );
      mappings.set(key, { key, asset, position, kind, owner });
    };
    for (const item of items) {
      const group = groups.get(Number(item.groupId));
      this.validate(
        item,
        dto,
        sections.get(Number(item.sectionId)),
        group,
        versions.get(Number(item.groupId)),
      );
      for (const [i, id] of item.draft.photoAssetIds.entries())
        add('q', Number(item.id), i + 1, id);
      for (const [i, answer] of item.draft.answers.entries())
        if (answer.assetId != null)
          add('a', Number(item.id), i + 1, answer.assetId);
      if (group && !group.createdGroupId)
        for (const [i, id] of group.assetIds.entries())
          add('g', Number(group.id), i + 1, id);
    }
    for (const { key, asset } of mappings.values()) {
      if ((await this.storage.getObjectSize(key)) !== asset.size) {
        await this.storage.copyObject(asset.key, key);
        if ((await this.storage.getObjectSize(key)) !== asset.size)
          throw blocked();
      }
    }
    return mappings;
  }

  private async mapPhoto(
    manager: EntityManager,
    media: Map<string, Media>,
    assets: Map<number, QuestionImportAsset>,
    jobId: number,
    kind: Media['kind'],
    owner: number,
    position: number,
    assetId: number,
    target: Partial<PhotoMap>,
  ) {
    const asset = assets.get(assetId);
    const key =
      asset?.sha256 &&
      permanentPhotoKey(
        jobId,
        kind,
        owner,
        position,
        asset.sha256,
        asset.mimeType,
      );
    if (!key || !media.has(key)) throw blocked();
    await manager.insert(PhotoMap, {
      ...target,
      key,
      mimeType: asset.mimeType,
      size: asset.size,
      orderIndex: position,
    });
  }

  private async resolveUnits(
    manager: EntityManager,
    items: QuestionImportItem[],
    sections: Map<number, QuestionImportSection>,
  ) {
    const mapping = new Map<number, number>();
    const created = new Map<string, number>();
    const get = async (name: string) => {
      let id = created.get(name);
      if (id) return id;
      const existing = await manager.findOne(Unit, {
        where: { name },
        order: { id: 'ASC' },
      });
      const unit = existing ?? (await manager.save(Unit, { name }));
      id = Number(unit.id);
      created.set(name, id);
      return id;
    };
    for (const item of items) {
      const unit = unitFrom(item, sections.get(Number(item.sectionId)));
      if (!unit.id && !unit.newName) throw blocked();
      mapping.set(Number(item.id), unit.id ?? (await get(unit.newName)));
    }
    return { mapping, created };
  }

  private async rememberUnits(
    manager: EntityManager,
    jobId: number,
    unitIds: Map<string, number>,
  ) {
    if (!unitIds.size) return;
    const sections = new Map(
      (await manager.findBy(QuestionImportSection, { jobId })).map((x) => [
        Number(x.id),
        x,
      ]),
    );
    const approved = await manager.findBy(QuestionImportItem, {
      jobId,
      reviewStatus: 'APPROVED',
    });
    const affected = approved.filter((item) =>
      unitIds.has(unitFrom(item, sections.get(Number(item.sectionId))).newName),
    );
    for (const [name, id] of unitIds) {
      await manager.update(
        QuestionImportSection,
        { jobId, newUnitName: name },
        { unitId: id, newUnitName: null },
      );
      await manager.update(
        QuestionImportItem,
        { jobId, newUnitName: name },
        { unitId: id, newUnitName: null },
      );
    }
    for (const item of affected) {
      invalidateApproval(item);
      await manager.update(QuestionImportItem, item.id, {
        version: item.version + 1,
        reviewStatus: item.reviewStatus,
        approvedSnapshotHash: null,
        issues: item.issues,
      });
    }
  }

  private createDto(
    item: QuestionImportItem,
    unitId: number,
  ): CreateQuestionAdminDto {
    const { type, title, additionalText, explanation, answers } = item.draft;
    const base = { type, title, additionalText, explanation, unitId };
    switch (type) {
      case QuestionType.TRUE_FALSE:
        return {
          ...base,
          answersForCorrectAnswerForTrueFalse: answers[0].isCorrect,
        };
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTIPLE_CHOICE_INPUT:
        return {
          ...base,
          answersForMultipleChoice: answers.map(({ content, isCorrect }) => ({
            content,
            isCorrect,
          })),
        };
      case QuestionType.SHORT_ANSWER:
        return {
          ...base,
          answersForShortAnswer: answers.map(({ content }) => content),
        };
      case QuestionType.MULTIPLE_SHORT_ANSWER:
        return {
          ...base,
          answersForMultipleShortAnswer: answers.map(
            ({ content, orderIndex }) => ({ content, orderIndex }),
          ),
        };
      case QuestionType.MATCHING:
        return {
          ...base,
          answersForMatching: answers.map(({ content, rightContent }) => ({
            leftItem: content,
            rightItem: rightContent,
          })),
        };
      case QuestionType.INTERVIEW:
        return { ...base, answersForInterview: answers[0].content };
    }
  }
}
