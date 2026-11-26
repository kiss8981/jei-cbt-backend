import { QuestionType } from 'src/common/constants/question-type.enum';
import { assembleSection, canonicalSegment } from './assembler';
import { IRBlock } from '../types/document-ir';
import { OutlineRegion, SegmentQuestion } from '../types/ai-output';

const para = (id: string, text: string): IRBlock => ({
  id,
  text,
  kind: 'para',
  section: 1,
  styleKey: 'test',
});
const region = { id: 'r1', round: '1차', subject: '수학' } as OutlineRegion;
const question = (
  number: string,
  groupKey: string,
  ref: string,
): SegmentQuestion => ({
  number,
  groupKey,
  complete: true,
  interaction: 'single_choice',
  task: { kind: 'none', slotLabels: [], optionRefs: [], listRefs: [] },
  media: 'none',
  dependsOnPrevious: false,
  stem: { text: null, refs: [ref] },
  materials: [{ kind: 'text', refs: ['p'], text: null, figure: null }],
  choices: [],
  inlineAnswer: null,
  inlineExplanation: null,
  confidence: 1,
  notes: null,
});

it('retains the material image from the stem and removes option images on conversion', () => {
  const q: SegmentQuestion = {
    ...question('1', null, 'q'),
    interaction: 'drag_drop',
    stem: { refs: ['q', 'figure'], text: null },
    materials: [
      {
        kind: 'image',
        refs: ['option'],
        text: null,
        figure: null,
      },
    ],
    task: {
      kind: 'place_one',
      slotLabels: ['㉠', '㉡'],
      listRefs: [],
      optionRefs: ['option'],
    },
  };
  const photo = (id: string, assetId: number): IRBlock => ({
    kind: 'image',
    id,
    section: 1,
    assetId,
    width: 100,
    height: 100,
    inline: false,
  });
  const blocks = new Map([
    ['q', para('q', '1. 빈칸에 끌어다 놓으시오.')],
    ['figure', photo('figure', 1)],
    ['option', photo('option', 2)],
  ]);
  const conversion = new Map([
    [
      '1',
      {
        type: QuestionType.MULTIPLE_CHOICE as const,
        answers: [],
        issues: [],
      },
    ],
  ]);
  const result = assembleSection(
    region,
    { groups: [], questions: [q] },
    [],
    blocks,
    [],
    false,
    conversion,
  );
  expect(result.items[0].draft.photoAssetIds).toEqual([1]);
});

it('keeps a misclassified multi-field answer unsupported', () => {
  const q = { ...question('1', null, 'q'), materials: [] };
  const blocks = new Map([
    ['q', para('q', '1. 조건을 선택하시오.')],
    ['a', para('a', '1. 종류: 나무, 수량: 5개 이상, 가격: 1만 원 이하')],
  ]);
  const result = assembleSection(
    region,
    { groups: [], questions: [q] },
    [
      {
        answer: {
          regionId: 'r1',
          number: '1',
          ref: 'a',
          cell: null,
          text: null,
          alternatives: [],
          raw: '',
          choiceIndexes: [],
          openEnded: false,
          figure: null,
        },
        label: '정답표',
        source: 'ROUND_TABLE',
      },
    ],
    blocks,
    [],
  );
  expect(result.items[0]).toMatchObject({
    support: 'UNSUPPORTED',
    unsupportedReason: 'COMBO_BOX',
    issues: [expect.objectContaining({ code: 'CONVERT_SKIPPED' })],
  });
});

it('deduplicates repeat group headings and keeps shared data only in the group', () => {
  const segment = canonicalSegment([
    {
      groups: [
        {
          key: 'x',
          title: '공통',
          numbers: ['1', '2'],
          passage: { refs: ['p'], text: null },
          materials: [],
        },
      ],
      questions: [question('1', 'x', 'q1')],
    },
    {
      groups: [
        {
          key: 'z',
          title: '공통',
          numbers: ['1', '2'],
          passage: { refs: ['p'], text: null },
          materials: [],
        },
      ],
      questions: [{ ...question('2', 'z', 'q2'), dependsOnPrevious: true }],
    },
  ]);
  const blocks = new Map([
    ['p', para('p', '공통 지문')],
    ['q1', para('q1', '1. [듣기-동영상 문항] 첫 문항')],
    ['q2', para('q2', '2. 둘째 문항')],
  ]);
  const result = assembleSection(region, segment, [], blocks, []);
  expect(result.groups).toHaveLength(1);
  expect(result.groups[0].passage).toBe('공통 지문');
  expect(
    result.items.map((item) => ({
      reason: item.unsupportedReason,
      title: item.draft.title,
      text: item.draft.additionalText,
      order: item.groupOrder,
    })),
  ).toEqual([
    { reason: 'LISTENING_VIDEO', title: '첫 문항', text: null, order: 1 },
    { reason: 'DEPENDS_ON_PREVIOUS', title: '둘째 문항', text: null, order: 2 },
  ]);
});

it('keeps a set passage once when the source repeats heading and dialogue per question', () => {
  const heading = '[21~24번 문항] 서로 연관된 세트 문항입니다.';
  const intro =
    'OO 회사에서 근무하는 이루리 씨가 다음과 같은 팀장의 지시를 받았다.';
  const dialogue =
    '팀장 : 회의 자료를 준비해 주세요.\n이루리 : 네, 알겠습니다.';
  const numbers = ['21', '22', '23', '24'];
  const blocks = new Map<string, IRBlock>();
  numbers.forEach((number, index) => {
    blocks.set(`h${index}`, para(`h${index}`, heading));
    blocks.set(`i${index}`, para(`i${index}`, intro));
    blocks.set(`d${index}`, para(`d${index}`, dialogue));
    blocks.set(`q${index}`, para(`q${index}`, `${number}. 문제 ${number}`));
  });
  const group = {
    key: 'set',
    title: heading,
    numbers,
    passage: {
      refs: numbers.flatMap((_, i) => [`h${i}`, `i${i}`]),
      text: null,
    },
    materials: [
      {
        kind: 'text' as const,
        refs: numbers.map((_, i) => `d${i}`),
        text: null,
        figure: null,
      },
    ],
  };
  const segment = canonicalSegment(
    [
      {
        groups: [group],
        questions: numbers.map((number, i) => ({
          ...question(number, 'set', `q${i}`),
          materials: [],
        })),
      },
    ],
    blocks,
  );
  const result = assembleSection(region, segment, [], blocks, []);
  const passage = result.groups[0].passage;
  expect(passage).toBe(`${intro}\n\n${dialogue}`);
  expect(passage).not.toContain('세트 문항');
  expect(passage.split('팀장 :')).toHaveLength(2);
  expect(result.groups[0].title).toBe('21~24번');
});

it('prefers the set candidate with more unique content, not more repeated refs', () => {
  const blocks = new Map<string, IRBlock>([
    ['a1', para('a1', '같은 지문')],
    ['a2', para('a2', '같은 지문')],
    ['a3', para('a3', '같은 지문')],
    ['b1', para('b1', '첫 줄')],
    ['b2', para('b2', '둘째 줄')],
  ]);
  const candidate = (refs: string[]) => ({
    groups: [
      {
        key: 'g',
        title: null,
        numbers: ['1', '2'],
        passage: { refs, text: null },
        materials: [],
      },
    ],
    questions: [],
  });
  const segment = canonicalSegment(
    [candidate(['b1', 'b2']), candidate(['a1', 'a2', 'a3'])],
    blocks,
  );
  expect(segment.groups[0].passage.refs).toEqual(['b1', 'b2']);
});
