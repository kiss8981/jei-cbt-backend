interface GroupOrder {
  id: number;
  groupId?: number | null;
  groupOrder?: number | null;
}

export function shuffleKeepingGroups<T extends GroupOrder>(
  questions: T[],
  limit = questions.length,
): T[] {
  const groups = new Map<string, T[]>();
  for (const question of questions) {
    const key =
      question.groupId == null
        ? `question:${question.id}`
        : `group:${question.groupId}`;
    const members = groups.get(key) ?? [];
    members.push(question);
    groups.set(key, members);
  }

  const blocks = [...groups.values()];
  for (let index = blocks.length - 1; index > 0; index--) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [blocks[index], blocks[randomIndex]] = [blocks[randomIndex], blocks[index]];
  }

  const selected: T[] = [];
  for (const members of blocks) {
    if (selected.length + members.length > limit) continue;
    members.sort(
      (a, b) =>
        (a.groupOrder ?? 0) - (b.groupOrder ?? 0) ||
        Number(a.id) - Number(b.id),
    );
    selected.push(...members);
    if (selected.length === limit) break;
  }
  return selected;
}
