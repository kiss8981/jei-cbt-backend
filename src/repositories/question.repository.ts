import { Injectable } from '@nestjs/common';
import { EntityManager, In, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Question } from 'src/entities/question.entity';
import { QuestionType } from 'src/common/constants/question-type.enum';

export interface QuestionListFilters {
  keyword?: string;
  unitIds?: number[];
  questionTypes?: QuestionType[];
  sourceImportJobId?: number;
}

@Injectable()
export class QuestionRepository {
  constructor(
    @InjectRepository(Question)
    private readonly questionRepository: Repository<Question>,
  ) {}

  async findById(id: number) {
    return this.questionRepository.findOne({
      where: { id },
      relations: ['unit', 'group', 'group.photoMaps'],
    });
  }

  async findByIds(ids: number[], withDeleted = false) {
    return this.questionRepository.find({
      where: { id: In(ids) },
      relations: ['group', 'group.photoMaps'],
      withDeleted,
    });
  }

  async findRandomByUnitIdsAndExcludeQuestionIds(
    unitIds: number[],
    excludeQuestionIds: number[],
  ) {
    const queryBuilder = this.questionRepository.createQueryBuilder('question');

    queryBuilder.where('question.unitId IN (:...unitIds)', { unitIds });

    if (excludeQuestionIds && excludeQuestionIds.length > 0) {
      queryBuilder.andWhere('question.id NOT IN (:...excludeQuestionIds)', {
        excludeQuestionIds,
      });
    }

    queryBuilder.orderBy('RAND()').limit(1);

    return queryBuilder.getOne();
  }

  async findByUnitId(unitId: number) {
    return this.questionRepository.find({
      where: { unit: { id: unitId } },
    });
  }

  async findByUnitIdAndQuestionTypes(
    unitId: number,
    questionTypes: QuestionType[],
  ) {
    return this.questionRepository.find({
      where: { unit: { id: unitId }, type: In(questionTypes) },
    });
  }

  async findByUnitIds(unitIds: number[]) {
    return this.questionRepository.find({
      where: { unit: { id: In(unitIds) } },
    });
  }

  async create(question: Partial<Question>, entityManager?: EntityManager) {
    const newQuestion = this.questionRepository.create(question);
    return entityManager
      ? entityManager.save(newQuestion)
      : this.questionRepository.save(newQuestion);
  }

  async update(
    id: number,
    question: Partial<Question>,
    entityManager?: EntityManager,
  ) {
    if (entityManager) {
      await entityManager.update(Question, { id }, question);
      return entityManager.findOne(Question, { where: { id } });
    } else {
      await this.questionRepository.update({ id }, question);
      return this.questionRepository.findOne({ where: { id } });
    }
  }

  async findAndCount(
    page: number,
    limit: number,
    filters: {
      keyword?: string;
      unitIds?: number[];
      questionTypes?: QuestionType[];
      sourceImportJobId?: number;
    },
  ): Promise<[Question[], number]> {
    const queryBuilder = this.questionRepository.createQueryBuilder('question');

    if (filters.sourceImportJobId != null) {
      queryBuilder.andWhere('question.sourceImportJobId = :sourceImportJobId', {
        sourceImportJobId: filters.sourceImportJobId,
      });
    }
    if (filters.keyword) {
      queryBuilder.andWhere('question.title LIKE :keyword', {
        keyword: `%${filters.keyword}%`,
      });
    }

    if (filters.unitIds && filters.unitIds.length > 0) {
      queryBuilder.andWhere('question.unitId IN (:...unitIds)', {
        unitIds: filters.unitIds,
      });
    }

    if (filters.questionTypes && filters.questionTypes.length > 0) {
      queryBuilder.andWhere('question.type IN (:...questionTypes)', {
        questionTypes: filters.questionTypes,
      });
    }

    queryBuilder
      .orderBy('question.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [questions, total] = await queryBuilder.getManyAndCount();
    return [questions, total];
  }

  private filtered(filters: QuestionListFilters, alias = 'question') {
    const queryBuilder = this.questionRepository.createQueryBuilder(alias);
    if (filters.sourceImportJobId != null)
      queryBuilder.andWhere(`${alias}.sourceImportJobId = :sourceImportJobId`, {
        sourceImportJobId: filters.sourceImportJobId,
      });
    if (filters.keyword)
      queryBuilder.andWhere(`${alias}.title LIKE :keyword`, {
        keyword: `%${filters.keyword}%`,
      });
    if (filters.unitIds?.length)
      queryBuilder.andWhere(`${alias}.unitId IN (:...unitIds)`, {
        unitIds: filters.unitIds,
      });
    if (filters.questionTypes?.length)
      queryBuilder.andWhere(`${alias}.type IN (:...questionTypes)`, {
        questionTypes: filters.questionTypes,
      });
    return queryBuilder;
  }

  /**
   * 관리자 목록의 "줄" 단위 조회. 줄 = 세트에 속하지 않은 문제 하나, 또는 세트 하나.
   * 필터는 문제에 적용하고, 조건에 맞는 문제가 하나라도 있는 세트는 한 줄로 나온다.
   * 줄은 최신 등록일(세트는 구성원 전체 중 가장 최근) 내림차순이며 세트가 페이지 사이에서 쪼개지지 않는다.
   */
  async findRowsAndCount(
    page: number,
    limit: number,
    filters: QuestionListFilters,
  ) {
    const rowKey =
      "IF(question.groupId IS NULL, CONCAT('q', question.id), CONCAT('g', question.groupId))";
    const rows = await this.filtered(filters)
      .leftJoin(
        (sub) =>
          sub
            .from(Question, 'member')
            .select('member.groupId', 'groupId')
            .addSelect('MAX(member.createdAt)', 'latest')
            .where('member.groupId IS NOT NULL')
            .andWhere('member.deletedAt IS NULL')
            .groupBy('member.groupId'),
        'groupLatest',
        'groupLatest.groupId = question.groupId',
      )
      .select(rowKey, 'rowKey')
      .addSelect('MAX(question.groupId)', 'groupId')
      .addSelect('MIN(question.id)', 'questionId')
      .addSelect(
        'MAX(COALESCE(groupLatest.latest, question.createdAt))',
        'latest',
      )
      .groupBy('rowKey')
      .orderBy('latest', 'DESC')
      .addOrderBy('rowKey', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<{
        rowKey: string;
        groupId: string | null;
        questionId: string;
      }>();

    const counts = await this.filtered(filters)
      .select(`COUNT(DISTINCT ${rowKey})`, 'rows')
      .addSelect('COUNT(DISTINCT question.groupId)', 'groups')
      .addSelect(
        'SUM(CASE WHEN question.groupId IS NULL THEN 1 ELSE 0 END)',
        'singles',
      )
      .getRawOne<{ rows: string; groups: string; singles: string | null }>();
    const totalGroups = Number(counts?.groups ?? 0);
    let memberCount = 0;
    if (totalGroups) {
      const matched = this.filtered(filters, 'matched')
        .select('DISTINCT matched.groupId')
        .andWhere('matched.groupId IS NOT NULL');
      memberCount = await this.questionRepository
        .createQueryBuilder('question')
        .where(`question.groupId IN (${matched.getQuery()})`)
        .setParameters(matched.getParameters())
        .getCount();
    }

    const groupIds = rows
      .filter((row) => row.groupId != null)
      .map((row) => Number(row.groupId));
    const singleIds = rows
      .filter((row) => row.groupId == null)
      .map((row) => Number(row.questionId));
    const questions =
      groupIds.length || singleIds.length
        ? await this.questionRepository.find({
            where: [
              ...(singleIds.length ? [{ id: In(singleIds) }] : []),
              ...(groupIds.length ? [{ groupId: In(groupIds) }] : []),
            ],
            relations: ['group'],
            order: { groupOrder: 'ASC', id: 'ASC' },
          })
        : [];
    const matchedIds = new Set<number>(
      groupIds.length
        ? (
            await this.filtered(filters)
              .select('question.id', 'id')
              .andWhere('question.groupId IN (:...rowGroupIds)', {
                rowGroupIds: groupIds,
              })
              .getRawMany<{ id: string }>()
          ).map((row) => Number(row.id))
        : [],
    );

    return {
      rows: rows.map((row) => ({
        key: row.rowKey,
        groupId: row.groupId == null ? null : Number(row.groupId),
        questionId: Number(row.questionId),
      })),
      questions,
      matchedIds,
      totalCount: Number(counts?.rows ?? 0),
      totalGroups,
      totalQuestions: Number(counts?.singles ?? 0) + memberCount,
    };
  }

  async countByUnitIds(unitIds: number[]): Promise<number> {
    return this.questionRepository.count({
      where: { unit: { id: In(unitIds) } },
    });
  }

  async countGroupedByUnitIds(unitIds: number[]): Promise<Map<number, number>> {
    if (unitIds.length === 0) {
      return new Map();
    }

    const rows = await this.questionRepository
      .createQueryBuilder('question')
      .select('question.unitId', 'unitId')
      .addSelect('COUNT(question.id)', 'count')
      .where('question.unitId IN (:...unitIds)', { unitIds })
      .groupBy('question.unitId')
      .getRawMany<{ unitId: number; count: string }>();

    return rows.reduce((acc, row) => {
      acc.set(Number(row.unitId), Number(row.count));
      return acc;
    }, new Map<number, number>());
  }
}
