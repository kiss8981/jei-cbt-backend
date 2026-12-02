import { QuestionType } from 'src/common/constants/question-type.enum';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { QuestionRepository } from 'src/repositories/question.repository';
import { AppQuestionService } from './app.question.service';

describe('question sets and picture choices', () => {
  const group = {
    id: 12,
    title: '공통 문제',
    passage: '학급별 자료를 보고 답하세요.',
    photoMaps: [{ id: 20, key: 'group.png' }],
  };
  const question = {
    id: 42,
    unitId: 1,
    unit: { name: '단위' },
    group,
    groupId: group.id,
    title: '맞는 그림은?',
    type: QuestionType.MULTIPLE_CHOICE,
    sourceLabel: '관리자 전용 출처',
    answerEvidence: [{ raw: '1' }],
  };
  const answers = [
    { id: 8, content: '①', isCorrect: false },
    { id: 9, content: '②', isCorrect: true },
  ];
  const questionRepo = {
    findById: async () => question,
  } as unknown as QuestionRepository;
  const answerRepo = {
    findByQuestionId: async () => answers,
  } as unknown as AnswerRepository;
  const photos = {
    findByQuestionId: async () => [],
    findByAnswerIds: async () => [{ id: 21, answerId: '9', key: 'choice.png' }],
  } as unknown as PhotoMapRepository;

  it('includes shared and choice media in a single question without disclosing the answer or source', async () => {
    const service = new AppQuestionService(questionRepo, answerRepo, photos);
    const display = await service.getQuestionById(question.id);
    expect(display).toMatchObject({
      group: {
        title: group.title,
        passage: group.passage,
        photos: [{ key: 'group.png' }],
      },
      photos: [],
      choices: [
        { id: 8, option: '①', image: null },
        { id: 9, option: '②', image: { key: 'choice.png' } },
      ],
    });
    expect(display).not.toHaveProperty('sourceLabel');
    expect(display).not.toHaveProperty('answerEvidence');
    expect(display['choices'][1]).not.toHaveProperty('isCorrect');
  });

  it('keeps matching left items in saved order and shuffles only the right side', async () => {
    const matching = { ...question, type: QuestionType.MATCHING, group: null };
    const pairs = [
      { id: 5, content: '㉢', isCorrect: true, pairingAnswerId: null },
      { id: 3, content: '㉠', isCorrect: true, pairingAnswerId: null },
      { id: 4, content: '㉡', isCorrect: true, pairingAnswerId: null },
      { id: 6, content: '가', isCorrect: true, pairingAnswerId: 3 },
      { id: 7, content: '나', isCorrect: true, pairingAnswerId: 4 },
      { id: 8, content: '다', isCorrect: true, pairingAnswerId: 5 },
    ];
    const service = new AppQuestionService(
      { findById: async () => matching } as unknown as QuestionRepository,
      { findByQuestionId: async () => pairs } as unknown as AnswerRepository,
      photos,
    );
    for (let run = 0; run < 5; run++) {
      const display = await service.getQuestionById(matching.id);
      expect(display['leftItems'].map((item) => item.option)).toEqual([
        '㉠',
        '㉡',
        '㉢',
      ]);
      expect(display['rightItems'].map((item) => item.id).sort()).toEqual([
        6, 7, 8,
      ]);
    }
  });
});
