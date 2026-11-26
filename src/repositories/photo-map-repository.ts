import { Injectable } from '@nestjs/common';
import { EntityManager, In, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { PhotoMap } from 'src/entities/photo-map.entity';

@Injectable()
export class PhotoMapRepository {
  constructor(
    @InjectRepository(PhotoMap)
    private readonly photoMapRepository: Repository<PhotoMap>,
  ) {}

  async create(photoMap: Partial<PhotoMap>, manager?: EntityManager) {
    const repository =
      manager?.getRepository(PhotoMap) ?? this.photoMapRepository;
    const newPhotoMap = repository.create(photoMap);
    return repository.save(newPhotoMap);
  }

  async updateByKey(key: string, updateData: Partial<PhotoMap>) {
    return this.photoMapRepository.update({ key }, updateData);
  }

  async findByAnswerIds(answerIds: number[], manager?: EntityManager) {
    if (!answerIds.length) return [];
    return (manager?.getRepository(PhotoMap) ?? this.photoMapRepository).find({
      where: { answerId: In(answerIds) },
      order: { id: 'ASC' },
    });
  }

  async findByGroupId(questionGroupId: number, manager?: EntityManager) {
    return (manager?.getRepository(PhotoMap) ?? this.photoMapRepository).find({
      where: { questionGroupId },
      order: { orderIndex: 'ASC', id: 'ASC' },
    });
  }

  async findByQuestionId(questionId: number) {
    return this.photoMapRepository.find({
      where: { questionId },
      order: { orderIndex: 'ASC', id: 'ASC' },
    });
  }

  async deleteByKey(key: string) {
    return this.photoMapRepository.softDelete({ key });
  }
}
