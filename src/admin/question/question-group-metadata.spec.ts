import { join } from 'path';
import { DataSource } from 'typeorm';
import { Question } from 'src/entities/question.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { QuestionSearchIndex } from 'src/entities/question-search-index.entity';

class MetadataSource extends DataSource {
  prepare() {
    return this.buildMetadatas();
  }
}

it('builds MySQL metadata for all import tables without opening a connection', async () => {
  const source = new MetadataSource({
    type: 'mysql',
    database: 'cbt_excel_test',
    entities: [join(__dirname, '../../entities/*.entity.ts')],
  });
  await source.prepare();
  expect(source.isInitialized).toBe(false);
  expect(
    source.entityMetadatas.filter((meta) =>
      meta.tableName.startsWith('question_import_'),
    ),
  ).toHaveLength(7);
  const question = source.getMetadata(Question);
  expect(question.findColumnWithPropertyName('groupId')).toMatchObject({
    type: 'bigint',
    isNullable: true,
  });
  const photos = source.getMetadata(PhotoMap);
  expect(photos.relations.map((relation) => relation.propertyName)).toEqual(
    expect.arrayContaining(['question', 'answer', 'questionGroup']),
  );
  expect(
    source
      .getMetadata(QuestionSearchIndex)
      .primaryColumns.map((column) => column.propertyName),
  ).toEqual(['questionId']);
});
