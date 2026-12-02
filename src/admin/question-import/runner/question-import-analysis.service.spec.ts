import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { AiPassService } from '../ai/ai-pass.service';
import { SegmentOutput } from '../types/ai-output';
import { IRBlock } from '../types/document-ir';
import { ImportAiWait, ImportStageContext } from './import-stage-context';
import {
  hwpxQuestionRounds,
  QuestionImportAnalysisService,
} from './question-import-analysis.service';

it('uses explicit whole-round answer headings to label preceding HWPX sections', () => {
  const paragraph = (section: number, text: string): IRBlock => ({
    kind: 'para',
    id: `b${section}`,
    section,
    styleKey: '',
    text,
  });
  const rounds = hwpxQuestionRounds([
    paragraph(0, '5. 2회차 전체 문항 답안 52'),
    paragraph(1, '수학 문항'),
    paragraph(3, '1회차 전체 문항 답안'),
    paragraph(4, '영어 문항'),
    paragraph(7, '제2회 전체 문항 답안'),
  ]);
  expect(rounds.get(1)).toBe('1회차');
  expect(rounds.get(4)).toBe('2회차');
  expect(rounds.has(0)).toBe(false);
  expect(rounds.has(3)).toBe(false);
  expect(rounds.has(7)).toBe(false);
});

function deferred<T>() {
  let resolve: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const blocks = Array.from(
  { length: 41 },
  (_, index): IRBlock => ({
    id: `b${index + 1}`,
    section: 1,
    kind: 'para',
    text: `문항 ${index + 1}`,
    styleKey: 'question',
  }),
);
const region: Parameters<QuestionImportAnalysisService['segment']>[2][0] = {
  outline: {
    id: 'r1',
    kind: 'questions',
    label: '문항',
    round: null,
    subject: null,
    startRef: blocks[0].id,
    endRef: blocks.at(-1).id,
    expectedQuestionCount: blocks.length,
    questionStarts: blocks.map((block, index) => ({
      number: String(index + 1),
      ref: block.id,
    })),
    groupHeaderRefs: [],
  },
  role: 'QUESTION',
  document: {
    fileType: 'HWPX',
    role: 'QUESTION',
    title: null,
    blocks,
    stats: {},
  },
  blocks,
};

function output(index: number): SegmentOutput {
  return {
    groups: [],
    questions: [
      {
        number: String(index * 20 + 1),
        complete: true,
        groupKey: null,
        stem: { text: null, refs: [blocks[index * 20].id] },
        materials: [],
        choices: [],
        interaction: 'short_text',
        task: { kind: 'none', slotLabels: [], optionRefs: [], listRefs: [] },
        media: 'none',
        dependsOnPrevious: false,
        inlineAnswer: null,
        inlineExplanation: null,
        confidence: 1,
        notes: null,
      },
    ],
  };
}

function setup(
  analyze: (index: number, signal: AbortSignal) => Promise<SegmentOutput>,
) {
  const controller = new AbortController();
  const active: number[] = [];
  const progress: number[] = [];
  const context: ImportStageContext = {
    lease: 'test',
    signal: controller.signal,
    update: async () => undefined,
    progress: async (_status, _stage, done) => {
      progress.push(done);
    },
  };
  const run: AiPassService['run'] = async <T extends object>(
    _job: QuestionImportJob,
    chunkContext: ImportStageContext,
    _stage: 'SEGMENT',
    index: number,
  ): Promise<T> => {
    active.push(index);
    return (await analyze(index, chunkContext.signal)) as unknown as T;
  };
  const service = new QuestionImportAnalysisService(
    null,
    null,
    { run } as AiPassService,
    null,
    null,
    null,
  );
  return {
    controller,
    active,
    progress,
    result: service['segment']({ id: 1 } as QuestionImportJob, context, [
      region,
    ]),
  };
}

it('runs up to two chunks at once and assembles them in source order', async () => {
  const firstStarted = deferred<void>();
  const thirdStarted = deferred<void>();
  const chunks = Array.from({ length: 3 }, () => deferred<SegmentOutput>());
  const work = setup((index) => {
    if (index === 0) firstStarted.resolve();
    if (index === 2) thirdStarted.resolve();
    return chunks[index].promise;
  });

  await firstStarted.promise;
  expect(work.active).toEqual([0, 1]);
  chunks[1].resolve(output(1));
  await thirdStarted.promise;
  expect(work.progress).toEqual([0, 1]);
  chunks[2].resolve(output(2));
  chunks[0].resolve(output(0));

  const [result] = await work.result;
  expect(result.segment.questions.map((question) => question.number)).toEqual([
    '1',
    '21',
    '41',
  ]);
  expect(work.progress).toEqual([0, 1, 2, 3]);
});

it.each(['cancellation', 'quota'] as const)(
  'stops running chunks and does not start queued chunks on %s',
  async (scenario) => {
    const started = deferred<void>();
    const quota = deferred<void>();
    const reason =
      scenario === 'quota' ? new ImportAiWait('QUOTA') : new Error('canceled');
    const stopped: number[] = [];
    const work = setup((index, signal) => {
      if (index === 1) started.resolve();
      if (scenario === 'quota' && index === 0) {
        return quota.promise.then(() => {
          throw reason;
        });
      }
      return new Promise<SegmentOutput>((_, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            stopped.push(index);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    });
    const finished = expect(work.result).rejects.toBe(reason);

    await started.promise;
    if (scenario === 'quota') quota.resolve();
    else work.controller.abort(reason);

    await finished;
    expect(work.active).toEqual([0, 1]);
    expect(stopped).toEqual(scenario === 'quota' ? [1] : [0, 1]);
  },
);
