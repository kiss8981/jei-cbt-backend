import { join } from 'path';
import { DataSource } from 'typeorm';
import { AdminQuestionService } from 'src/admin/question/admin.question.service';
import { AdminUploadService } from 'src/admin/upload/admin.upload.service';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { Answer } from 'src/entities/answer.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { Question } from 'src/entities/question.entity';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { Unit } from 'src/entities/unit.entity';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { QuestionRepository } from 'src/repositories/question.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { UnitRepository } from 'src/repositories/unit.repository';
import { AdminQuestionImportService } from './admin.question-import.service';
import { AdminQuestionImportCommitService } from './admin.question-import-commit.service';
import { QuestionImportSimilarityService } from './similarity/similarity.service';
import { approvalHash } from './review/approval';
import { activity } from './question-import.config';
import { QuestionImportCleanup } from './runner/question-import.cleanup';

const isolated =
  process.env.QUESTION_IMPORT_TEST_DB === 'cbt_excel_test'
    ? describe
    : describe.skip;
isolated('question import isolated MySQL integration', () => {
  jest.setTimeout(120_000);
  let db: DataSource;
  let commits: AdminQuestionImportCommitService;
  let cleanup: QuestionImportCleanup;
  const memory = new Map<string, number>();
  const storage = {
    getObjectSize: async (key: string) => memory.get(key) ?? null,
    copyObject: async (source: string, target: string) => {
      if (!memory.has(source)) throw new Error('Missing mock object');
      memory.set(target, memory.get(source));
    },
    deletePrefix: async (prefix: string) => {
      for (const key of memory.keys())
        if (key.startsWith(prefix)) memory.delete(key);
    },
  } as unknown as AwsS3ApiAdapter;

  beforeAll(async () => {
    db = await new DataSource({
      type: 'mysql',
      host: '127.0.0.1',
      port: 33316,
      database: 'cbt_excel_test',
      username: 'root',
      password: 'cbt-excel-local-test',
      entities: [join(__dirname, '../../entities/*.entity.ts')],
      synchronize: true,
    }).initialize();
    const questions = new AdminQuestionService(
      new QuestionRepository(db.getRepository(Question)),
      new AnswerRepository(db.getRepository(Answer)),
      {} as UnitRepository,
      db.manager,
      new PhotoMapRepository(db.getRepository(PhotoMap)),
      {} as AdminUploadService,
    );
    commits = new AdminQuestionImportCommitService(
      db.manager,
      new AdminQuestionImportService(db.manager, storage),
      questions,
      new QuestionImportSimilarityService(),
      storage,
    );
    cleanup = new QuestionImportCleanup(db.manager, storage);
  });
  beforeEach(async () => {
    memory.clear();
    await db.synchronize(true);
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });

  async function create(hold = true) {
    const manager = db.manager;
    const unit = await manager.save(Unit, { name: '검증용 단위' });
    const job = await manager.save(QuestionImportJob, {
      adminId: 1,
      originalName: '합성.hwpx',
      fileType: 'HWPX',
      fileKey: 'test',
      fileSize: 20,
      status: 'REVIEW_READY',
      ...activity(),
    });
    const section = await manager.save(QuestionImportSection, {
      jobId: job.id,
      orderIndex: 1,
      kind: 'QUESTIONS',
      label: '수리 검증',
      unitId: unit.id,
      sourceRange: { startRef: 'b1', endRef: 'b2' },
    });
    const key = `imports/${job.id}/assets/test.png`;
    memory.set(key, 32);
    const asset = await manager.save(QuestionImportAsset, {
      jobId: job.id,
      kind: 'EMBEDDED',
      key,
      mimeType: 'image/png',
      size: 32,
      sha256: 'a'.repeat(64),
      dhash: 'b'.repeat(16),
      sourceRef: {},
    });
    const group = await manager.save(QuestionImportGroup, {
      jobId: job.id,
      sectionId: section.id,
      stableKey: 'group-test',
      passage: '검증용 세트 공통 자료',
      assetIds: [],
      sourceRef: {},
    });
    const items = [];
    for (const [i, title] of [
      '입고 시간 추정',
      '품목 가격 판별',
      '배송 예정일 확인',
      '명세서 금액 확인',
    ].entries()) {
      const draft = {
        type: QuestionType.MULTIPLE_CHOICE as const,
        title,
        additionalText: null,
        explanation: null,
        answers: [
          {
            content: '①',
            orderIndex: 1,
            isCorrect: true,
            assetId: i === 2 ? Number(asset.id) : null,
          },
          { content: '②', orderIndex: 2, isCorrect: false },
        ],
        photoAssetIds: [],
      };
      const item = manager.create(QuestionImportItem, {
        jobId: job.id,
        sectionId: section.id,
        groupId: group.id,
        groupOrder: i + 1,
        orderIndex: i + 1,
        sourceNumber: String(17 + i),
        titlePreview: title,
        support: 'SUPPORTED',
        reviewStatus: hold && i !== 2 ? 'HELD' : 'APPROVED',
        draft,
        aiDraft: draft,
        issues: [],
        answerEvidence: [],
        answerStatus: 'SINGLE',
        sourceRef: {},
        bodyHash: '',
        fullHash: '',
        duplicates: [],
        version: 1,
      });
      item.approvedSnapshotHash = approvalHash(item, section, group);
      items.push(await manager.save(QuestionImportItem, item));
    }
    return { job, section, group, items };
  }
  const refs = (items: QuestionImportItem[]) =>
    items.map((item) => ({ itemId: Number(item.id), version: item.version }));

  it('keeps the same receipt on retry and attaches later members to the original group', async () => {
    const { job, group, section, items } = await create();
    const request = {
      requestKey: 'partial-set-round-one',
      items: refs([items[2]]),
    };
    const results = await Promise.all([
      commits.commit(Number(job.id), 1, request),
      commits.commit(Number(job.id), 2, request),
    ]);
    expect(results[0]).toEqual(results[1]);
    for (const item of [items[0], items[1], items[3]]) {
      item.reviewStatus = 'APPROVED';
      item.approvedSnapshotHash = approvalHash(item, section, group);
      await db.manager.save(QuestionImportItem, item);
    }
    const second = await commits.commit(Number(job.id), 2, {
      requestKey: 'partial-set-round-two',
      items: refs([items[0], items[1], items[3]]),
    });
    expect(second.count).toBe(3);
    const questions = await db.manager.find(Question, {
      order: { groupOrder: 'ASC' },
    });
    expect(questions.map((question) => question.groupOrder)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(
      new Set(questions.map((question) => String(question.groupId))).size,
    ).toBe(1);
    expect(await db.manager.count(QuestionGroup)).toBe(1);
    const answers = await db.manager.find(Answer, {
      where: { questionId: questions[2].id },
      order: { id: 'ASC' },
    });
    const image = await db.manager.findOneByOrFail(PhotoMap, {
      answerId: answers[0].id,
    });
    expect(image.questionId).toBeNull();
    await db.manager.update(QuestionImportJob, job.id, {
      expiresAt: new Date(0),
    });
    await cleanup.expire(Number(job.id), new Date());
    expect(await db.manager.count(Question)).toBe(4);
    expect(memory.has(image.key)).toBe(true);
    expect(
      (await db.manager.findOneBy(QuestionImportItem, { id: items[2].id }))
        .draft,
    ).toBeNull();
  });

  it('rejects a changed approved version without creating a question', async () => {
    const { job, items } = await create(false);
    await db.manager.update(QuestionImportItem, items[2].id, { version: 2 });
    await expect(
      commits.commit(Number(job.id), 1, {
        requestKey: 'stale-approved-ref',
        items: refs(items),
      }),
    ).rejects.toThrow();
    expect(await db.manager.count(Question)).toBe(0);
  });
});
