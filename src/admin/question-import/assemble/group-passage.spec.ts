import {
  isSetHeading,
  removeSetHeadings,
  setRangeFromHeading,
  setRangeFromNumbers,
  uniqueTexts,
} from './group-passage';

describe('set heading', () => {
  it('matches only the original set guide line', () => {
    expect(isSetHeading('[21~24번 문항] 서로 연관된 세트 문항입니다.')).toBe(
      true,
    );
    expect(isSetHeading('[1 ~ 3번 문항] 세트 문항')).toBe(true);
    expect(isSetHeading('[21~24번 문항] 다음 글을 읽고 답하시오.')).toBe(false);
    expect(isSetHeading('[보기] 세트 문항입니다.')).toBe(false);
    expect(isSetHeading('[참고] 21~24번 문항은 세트 문항입니다.')).toBe(false);
  });

  it('removes heading lines and leaves other bracket lines', () => {
    expect(
      removeSetHeadings(
        '[21~24번 문항] 서로 연관된 세트 문항입니다.\n[자료 1] 회의록\n본문',
      ),
    ).toBe('[자료 1] 회의록\n본문');
  });

  it('builds the admin range label', () => {
    expect(
      setRangeFromHeading('[21~24번 문항] 서로 연관된 세트 문항입니다.'),
    ).toBe('21~24번');
    expect(setRangeFromHeading('공통 지문')).toBeNull();
    expect(setRangeFromNumbers(['22', '21', '24'])).toBe('21~24번');
    expect(setRangeFromNumbers(['21'])).toBeNull();
    expect(setRangeFromNumbers(['가', '나'])).toBeNull();
  });

  it('dedupes texts by whitespace-normalized content', () => {
    expect(uniqueTexts(['a  b', 'a b', 'a\nb', 'c', ''])).toEqual([
      'a  b',
      'c',
    ]);
  });
});
