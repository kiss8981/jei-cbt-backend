import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { QuestionImportAiStatusService } from 'src/admin/question-import/question-import-ai-status.service';
import { CodexCliAdapter } from './codex.cli.adapter';

const itOnWindows = process.platform === 'win32' ? it : it.skip;

describe('Codex CLI adapter', () => {
  let dir: string;
  let previous: string | undefined;
  let secret: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'import-cli-test-'));
    previous = process.env.QUESTION_IMPORT_CODEX_BIN;
    secret = process.env.MYSQL_PASSWORD;
    process.env.QUESTION_IMPORT_CODEX_BIN = process.execPath;
    process.env.MYSQL_PASSWORD = 'synthetic-test-secret';
    await writeFile(
      join(dir, 'schema.json'),
      JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: ['ref'],
        properties: { ref: { type: 'string' } },
      }),
    );
  });
  afterEach(async () => {
    if (previous === undefined) delete process.env.QUESTION_IMPORT_CODEX_BIN;
    else process.env.QUESTION_IMPORT_CODEX_BIN = previous;
    if (secret === undefined) delete process.env.MYSQL_PASSWORD;
    else process.env.MYSQL_PASSWORD = secret;
    await rm(dir, { force: true, recursive: true });
  });
  const adapter = () => new CodexCliAdapter();
  const makeInput = (dir: string) => ({
    prompt: '한글',
    schemaPath: join(dir, 'schema.json'),
    workDir: dir,
    timeoutMs: 5000,
  });
  const success = (ref: string) => `
    const fs = require('fs');
    const input = fs.readFileSync(0, 'utf8');
    if (process.env.MYSQL_PASSWORD || input !== '한글') process.exit(4);
    fs.writeFileSync(process.argv[process.argv.indexOf('-o')+1], JSON.stringify({ref: ${JSON.stringify(ref)}}));
    console.log(JSON.stringify({type: 'turn.completed', usage: {input_tokens: 24, output_tokens: 8}}));
  `;

  it('reads stdin and structured output with a minimal child environment', async () => {
    await writeFile(join(dir, 'exec'), success('b1'));
    expect(
      await adapter().run({
        ...makeInput(dir),
        validate: (value) => value['ref'] === 'b1',
      }),
    ).toMatchObject({
      json: { ref: 'b1' },
      usage: { inputTokens: 24, outputTokens: 8 },
    });
  });
  itOnWindows(
    'uses the npm Codex launcher for status and analysis',
    async () => {
      const binDir = join(dir, 'node_modules', '@openai', 'codex', 'bin');
      await mkdir(binDir, { recursive: true });
      await writeFile(
        join(binDir, 'codex.js'),
        `
        const [command, subcommand] = process.argv.slice(2);
        if (command === '--version') console.log('codex-cli test');
        else if (command === 'exec') { ${success('b1')} }
        else if (command !== 'login' || subcommand !== 'status') process.exit(1);
      `,
      );
      const env = jest.replaceProperty(process, 'env', {
        ...process.env,
        PATH: dir,
        QUESTION_IMPORT_CODEX_BIN: '',
        QUESTION_IMPORT_CODEX_RUN_AS: '',
      });
      try {
        await expect(
          new QuestionImportAiStatusService().status(),
        ).resolves.toMatchObject({
          available: true,
          loggedIn: true,
          cliVersion: 'codex-cli test',
        });
        await expect(adapter().run(makeInput(dir))).resolves.toMatchObject({
          json: { ref: 'b1' },
        });
      } finally {
        env.restore();
      }
    },
  );
  it('rejects an unrecognized block reference', async () => {
    await writeFile(join(dir, 'exec'), success('b999'));
    await expect(
      adapter().run({
        ...makeInput(dir),
        validate: (value) => value['ref'] === 'b1',
      }),
    ).rejects.toMatchObject({
      kind: 'INVALID_OUTPUT',
    });
  });
  it('classifies authentication errors', async () => {
    await writeFile(
      join(dir, 'exec'),
      "console.error('401 Unauthorized'); process.exit(1)",
    );
    await expect(adapter().run(makeInput(dir))).rejects.toMatchObject({
      kind: 'AUTH',
    });
  });
  it('terminates stalled runs', async () => {
    await writeFile(join(dir, 'exec'), 'setTimeout(() => {}, 15000)');
    await expect(
      adapter().run({ ...makeInput(dir), timeoutMs: 200 }),
    ).rejects.toMatchObject({ kind: 'TIMEOUT' });
  });
});
