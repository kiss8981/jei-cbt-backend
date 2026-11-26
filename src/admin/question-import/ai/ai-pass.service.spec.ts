import { EntityManager } from 'typeorm';
import Ajv from 'ajv';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CodexRunner } from 'src/external/codex/codex.cli.adapter';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { ImportStageContext } from '../runner/import-stage-context';
import { AiPassService } from './ai-pass.service';
import { conversionChunkStart } from './convert-pass';

it('reuses a successful chunk after a restart and reruns it when the input changes', async () => {
  let checkpoint = null;
  const manager = {
    findOneBy: async () => checkpoint,
    upsert: async (_entity: unknown, record: unknown) => {
      checkpoint = record;
    },
  } as unknown as EntityManager;
  const run = jest.fn(async () => ({
    json: { regions: [] },
    durationMs: 2,
    rawLogPath: '',
  }));
  const codex: CodexRunner = { run };
  const job = { id: 10, pipelineVersion: 'test' } as QuestionImportJob;
  const context: ImportStageContext = {
    lease: 'test',
    signal: new AbortController().signal,
    update: async () => undefined,
    progress: async () => undefined,
  };
  const validate = (value: unknown) => Array.isArray(value?.['regions']);
  const service = new AiPassService(manager, codex);
  await service.run(job, context, 'OUTLINE', 0, { input: 1 }, validate);
  await new AiPassService(manager, codex).run(
    job,
    context,
    'OUTLINE',
    0,
    { input: 1 },
    validate,
  );
  expect(run).toHaveBeenCalledTimes(1);
  await service.run(job, context, 'OUTLINE', 0, { input: 2 }, validate);
  expect(run).toHaveBeenCalledTimes(2);
});

it('reuses conversion checkpoints without replacing the normal segmentation chunk', async () => {
  const cache = new Map<number, object>();
  const indexQueries: { stage: string; chunkIndex: number }[] = [];
  const manager = {
    findOneBy: async (
      _entity: unknown,
      key: { stage: string; chunkIndex: number },
    ) => {
      indexQueries.push(key);
      return cache.get(key.chunkIndex);
    },
    upsert: async (_entity: unknown, record: { chunkIndex: number }) => {
      cache.set(record.chunkIndex, record);
    },
  } as unknown as EntityManager;
  const run = jest.fn(async () => ({
    json: { verified: true },
    durationMs: 2,
    rawLogPath: '',
  }));
  const job = { id: 1, pipelineVersion: 'test' } as QuestionImportJob;
  const context: ImportStageContext = {
    lease: 'test',
    signal: new AbortController().signal,
    update: async () => undefined,
    progress: async () => undefined,
  };
  const service = new AiPassService(manager, { run });
  await service.run(job, context, 'SEGMENT', 0, { document: 1 }, () => true);
  await service.run(
    job,
    context,
    'CONVERT',
    conversionChunkStart,
    { document: 1 },
    () => true,
  );
  await new AiPassService(manager, { run }).run(
    job,
    context,
    'CONVERT',
    conversionChunkStart,
    { document: 1 },
    () => true,
  );
  expect(
    indexQueries.map(({ stage, chunkIndex }) => [stage, chunkIndex]),
  ).toEqual([
    ['SEGMENT', 0],
    ['SEGMENT', 100000],
    ['SEGMENT', 100000],
  ]);
  expect(run).toHaveBeenCalledTimes(2);
});

it('requires a task for every segmented question and accepts refs for a fill-slots item', () => {
  const schema = JSON.parse(
    readFileSync(join(__dirname, 'schemas', 'segment.schema.json'), 'utf8'),
  );
  const validate = new Ajv({ strict: true, allowUnionTypes: true }).compile(
    schema,
  );
  const question = {
    number: '7',
    complete: true,
    groupKey: null,
    stem: { refs: ['b1'], text: null },
    materials: [],
    choices: [],
    interaction: 'drag_drop',
    media: 'none',
    dependsOnPrevious: false,
    inlineAnswer: null,
    inlineExplanation: null,
    confidence: 0.9,
    notes: null,
  };
  expect(validate({ groups: [], questions: [question] })).toBe(false);
  expect(
    validate({
      groups: [],
      questions: [
        {
          ...question,
          task: {
            kind: 'fill_slots',
            slotLabels: ['㉠', '㉡'],
            optionRefs: ['b2', 'b3'],
            listRefs: [],
          },
        },
      ],
    }),
  ).toBe(true);
});
