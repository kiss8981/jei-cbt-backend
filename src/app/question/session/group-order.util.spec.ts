import { shuffleKeepingGroups } from './group-order.util';

describe('shuffleKeepingGroups', () => {
  const one = { id: 1, groupId: null, groupOrder: null };
  const first = { id: 2, groupId: 34, groupOrder: 1 };
  const second = { id: 3, groupId: 34, groupOrder: 2 };
  const third = { id: 4, groupId: 34, groupOrder: 3 };

  it('keeps group members adjacent in original source order', () => {
    const input = [third, one, first, second];
    const output = shuffleKeepingGroups(input);
    expect(
      output.slice(output.indexOf(first), output.indexOf(first) + 3),
    ).toEqual([first, second, third]);
    expect(input).toEqual([third, one, first, second]);
  });

  it('skips oversized groups and fills the limit with smaller candidates', () => {
    const five = { id: 5, groupId: null, groupOrder: null };
    expect(shuffleKeepingGroups([third, one, first, second, five], 2)).toEqual(
      expect.arrayContaining([one, five]),
    );
    expect(shuffleKeepingGroups([third, first, second], 2)).toEqual([]);
  });
});
