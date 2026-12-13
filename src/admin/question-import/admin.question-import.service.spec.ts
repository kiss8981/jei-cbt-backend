import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportChunk } from 'src/entities/question-import-chunk.entity';
import { EntityManager } from 'typeorm';
import { AdminQuestionImportService } from './admin.question-import.service';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';

describe('import uploads', () => {
  it('issues private URLs for both files and checks job ownership when generating a read URL', async () => {
    const getUploadPresignedUrl = jest.fn(
      async (key: string) => 'https://test.invalid/' + key,
    );
    const storage = { getUploadPresignedUrl } as unknown as AwsS3ApiAdapter;
    const job = {
      id: 12,
      status: 'CREATED',
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    const manager = {
      transaction: async (callback: (manager: unknown) => unknown) =>
        callback(manager),
      save: async () => job,
      update: async () => undefined,
      findOne: async (entity: unknown) =>
        entity === QuestionImportJob ? job : null,
      findOneBy: async (
        entity: unknown,
        where: { id: number; jobId: number },
      ) =>
        entity === QuestionImportAsset && where.jobId === 12
          ? { key: 'imports/99/source.pdf' }
          : null,
    } as unknown as EntityManager;
    const service = new AdminQuestionImportService(manager, storage);
    await service.create(3, {
      questionFile: { fileName: 'test.hwpx', fileSize: 20, mimeType: '' },
      answerFile: { fileName: 'key.pdf', fileSize: 20, mimeType: '' },
    });
    expect(getUploadPresignedUrl.mock.calls).toEqual([
      [
        'imports/12/source-question.hwpx',
        'application/hwp+zip',
        900,
        'private',
      ],
      ['imports/12/source-answer.pdf', 'application/pdf', 900, 'private'],
    ]);
    await expect(service.assetUrl(12, 1)).rejects.toThrow(
      '파일을 가져오는 데 실패했습니다.',
    );
  });

  it('rejects legacy HWP before touching storage', async () => {
    const service = new AdminQuestionImportService(
      {} as EntityManager,
      {} as AwsS3ApiAdapter,
    );
    await expect(
      service.create(3, {
        questionFile: { fileName: 'legacy.hwp', fileSize: 20, mimeType: '' },
      }),
    ).rejects.toThrow('구버전 HWP');
  });

  it('erases private child data when deleting a job with no registration receipts', async () => {
    const deleted: unknown[] = [];
    const storage = {
      deletePrefix: async () => undefined,
    } as unknown as AwsS3ApiAdapter;
    const manager = {
      transaction: async (callback: (manager: unknown) => unknown) =>
        callback(manager),
      findOne: async () => ({ id: 12, status: 'REVIEW_READY' }),
      existsBy: async () => false,
      delete: async (entity: unknown) => {
        deleted.push(entity);
      },
      softDelete: async () => undefined,
    } as unknown as EntityManager;
    await new AdminQuestionImportService(manager, storage).delete(12);
    expect(deleted).toEqual(
      expect.arrayContaining([
        QuestionImportItem,
        QuestionImportChunk,
        QuestionImportGroup,
        QuestionImportSection,
        QuestionImportAsset,
      ]),
    );
  });
});

describe('import history', () => {
  const update = jest.fn();
  const findOne = jest.fn();
  const manager = {
    transaction: (work: (manager: unknown) => Promise<unknown>) =>
      work({ findOne, update }),
  } as unknown as EntityManager;
  const service = new AdminQuestionImportService(
    manager,
    {} as AwsS3ApiAdapter,
  );

  beforeEach(() => jest.resetAllMocks());

  it.each(['QUEUED', 'EXTRACTING', 'ANALYZING', 'MATCHING', 'WAITING_AI'])(
    'keeps a visible %s job on the list',
    async (status) => {
      findOne.mockResolvedValue({ status, historyHiddenAt: null });
      await expect(service.hideHistory(1)).rejects.toThrow('현재 상태');
      expect(update).not.toHaveBeenCalled();
    },
  );

  it('accepts a repeat even when a hidden job has since restarted', async () => {
    findOne.mockResolvedValue({
      status: 'QUEUED',
      historyHiddenAt: new Date(),
    });
    await expect(service.hideHistory(1)).resolves.toEqual({});
    expect(update).not.toHaveBeenCalled();
  });

  it('reports a missing job and propagates a failed write', async () => {
    findOne.mockResolvedValueOnce(null);
    await expect(service.hideHistory(1)).rejects.toThrow('찾을 수 없습니다');
    expect(update).not.toHaveBeenCalled();
    findOne.mockResolvedValueOnce({
      status: 'COMPLETED',
      historyHiddenAt: null,
    });
    update.mockRejectedValueOnce(new Error('write failed'));
    await expect(service.hideHistory(1)).rejects.toThrow('write failed');
    expect(update).toHaveBeenCalledWith(QuestionImportJob, 1, {
      historyHiddenAt: expect.any(Date),
    });
  });
});
