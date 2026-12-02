import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { digest } from 'src/admin/question/question-excel.codec';
import type { ConversionImage } from '../assemble/interaction-converter';
import { createHash } from 'crypto';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import {
  allBlocks,
  blockAssets,
  DocumentIR,
  DocumentRole,
  ExtractedAsset,
  ExtractedDocument,
  IRBlock,
} from '../types/document-ir';
import { importMagic, questionImportConfig } from '../question-import.config';
import { cropImportImage, PreparedImage } from './image.util';
import { extractOnWorker, prepareOnWorker } from './extraction-worker.client';

const maxIrBytes = 96 * 1024 * 1024;

export interface ImportDocument {
  ir: DocumentIR;
  finalized: boolean;
  bundle?: ExtractedDocument;
}

@Injectable()
export class ImportExtractionService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly storage: AwsS3ApiAdapter,
  ) {}

  async conversionAttachments(
    jobId: number,
    images: ConversionImage[],
    signal: AbortSignal,
  ) {
    if (!images.length) return undefined;
    const ids = [...new Set(images.map(({ assetId }) => assetId))];
    const assets = await this.manager.findBy(QuestionImportAsset, {
      jobId,
      id: In(ids),
    });
    const byId = new Map(assets.map((asset) => [Number(asset.id), asset]));
    if (ids.some((id) => !byId.has(id))) return undefined;
    return {
      fingerprint: digest(
        images.map(({ assetId, crop }) => [byId.get(assetId).sha256, crop]),
      ),
      write: async (workDir: string) => {
        const paths: string[] = [];
        for (const [index, image] of images.entries()) {
          signal.throwIfAborted();
          const asset = byId.get(image.assetId);
          const raw = await this.storage.getObjectBuffer(
            asset.key,
            20 * 1024 ** 2,
            signal,
          );
          const buffer = image.crop
            ? (await cropImportImage(raw, image.crop, false)).buffer
            : raw;
          const path = join(
            workDir,
            `convert-${index + 1}.${image.crop || asset.mimeType === 'image/png' ? 'png' : 'jpg'}`,
          );
          await writeFile(path, buffer, {
            mode: questionImportConfig().runAs ? 0o640 : 0o600,
          });
          paths.push(path);
        }
        return paths;
      },
    };
  }

  private key(jobId: number, role: DocumentRole) {
    return `imports/${jobId}/ir-${role.toLowerCase()}.json`;
  }

  async read(jobId: number, role: DocumentRole) {
    const key = this.key(jobId, role);
    if (!(await this.storage.getObjectSize(key))) return null;
    const cached: ImportDocument = JSON.parse(
      (await this.storage.getObjectBuffer(key, maxIrBytes)).toString('utf8'),
    );
    if (cached.ir?.role !== role || !Array.isArray(cached.ir?.blocks))
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    return cached;
  }

  async prepare(
    job: QuestionImportJob,
    role: DocumentRole,
    signal: AbortSignal,
  ): Promise<ImportDocument | null> {
    if (role === 'ANSWER' && !job.answerFileKey) return null;
    const cached = await this.read(job.id, role);
    const type = role === 'ANSWER' ? job.answerFileType : job.fileType;
    if (cached?.finalized) return cached;
    const bundle = await this.extractSource(job, role, signal);
    const document = { ir: bundle.ir, finalized: false, bundle };
    if (type === 'PDF')
      return {
        ir: await this.materialize(job, document, bundle.ir.blocks, signal),
        finalized: true,
      };
    await this.store(job.id, bundle.ir, false, signal);
    return document;
  }

  private async store(
    jobId: number,
    ir: DocumentIR,
    finalized: boolean,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const bytes = Buffer.from(JSON.stringify({ ir, finalized }));
    if (bytes.length > maxIrBytes)
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
    await this.storage.putObject(
      this.key(jobId, ir.role),
      bytes,
      'application/json',
      'private',
    );
  }

  private async extractSource(
    job: QuestionImportJob,
    role: DocumentRole,
    signal: AbortSignal,
  ) {
    const primary = role === 'QUESTION';
    const key = primary ? job.fileKey : job.answerFileKey;
    const type = primary ? job.fileType : job.answerFileType;
    const size = primary ? job.fileSize : job.answerFileSize;
    const hash = primary ? job.fileSha256 : job.answerFileSha256;
    const bytes = await this.storage.getObjectBuffer(
      key,
      questionImportConfig().maxBytes,
      signal,
    );
    signal.throwIfAborted();
    if (
      bytes.length !== size ||
      !importMagic(type, bytes) ||
      (hash && createHash('sha256').update(bytes).digest('hex') !== hash)
    )
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    return extractOnWorker(bytes, type, role, signal);
  }

  async materialize(
    job: QuestionImportJob,
    document: ImportDocument,
    chosen: IRBlock[],
    signal: AbortSignal,
  ) {
    if (document.finalized) return document.ir;
    const wanted = new Set(Array.from(allBlocks(chosen)).flatMap(blockAssets));
    for (const page of document.ir.pages ?? []) wanted.add(page.renderAssetId);
    const source =
      document.bundle ??
      (wanted.size
        ? await this.extractSource(job, document.ir.role, signal)
        : null);
    const images = new Map<
      number,
      { id: number; width: number; height: number }
    >();
    const selected = new Map(
      [...wanted].flatMap((id) => {
        const asset = source?.assets.get(id);
        return asset ? [[id, asset] as const] : [];
      }),
    );
    await prepareOnWorker(
      selected,
      async (id, image) => {
        signal.throwIfAborted();
        images.set(
          id,
          await this.saveImage(job.id, selected.get(id), image, signal),
        );
      },
      signal,
    );

    const ir: DocumentIR = structuredClone(document.ir);
    const remap = (blocks: IRBlock[]): IRBlock[] =>
      blocks.flatMap((block): IRBlock[] => {
        if (block.kind === 'image') {
          const image = images.get(block.assetId);
          return [
            {
              ...block,
              assetId: image?.id ?? 0,
              width: image?.width ?? block.width,
              height: image?.height ?? block.height,
            },
          ];
        }
        if (block.kind === 'para') {
          return [
            {
              ...block,
              inlineImages: block.inlineImages?.map((inline) => ({
                ...inline,
                assetId: images.get(inline.assetId)?.id ?? 0,
              })),
            },
          ];
        }
        if (block.kind === 'box')
          return [{ ...block, children: remap(block.children) }];
        if (block.kind === 'table') {
          return [
            {
              ...block,
              renderAssetId: images.get(block.renderAssetId)?.id ?? null,
              cells: block.cells.map((cell) => ({
                ...cell,
                children: remap(cell.children),
              })),
            },
          ];
        }
        return [block];
      });
    ir.blocks = remap(ir.blocks);
    if (ir.pages)
      ir.pages = ir.pages.map((page) => {
        const asset = images.get(page.renderAssetId);
        if (!asset)
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
        return {
          ...page,
          renderAssetId: asset.id,
          width: asset.width,
          height: asset.height,
        };
      });
    ir.stats.assetFailures = wanted.size - images.size;
    await this.store(job.id, ir, true, signal);
    return ir;
  }

  private async saveImage(
    jobId: number,
    raw: ExtractedAsset,
    image: PreparedImage,
    signal: AbortSignal,
  ) {
    const existing = await this.manager.findOneBy(QuestionImportAsset, {
      jobId,
      sha256: image.sha256,
    });
    if (
      raw.kind !== 'PAGE_RENDER' &&
      existing &&
      existing.kind !== 'SOURCE_QUESTION' &&
      existing.kind !== 'SOURCE_ANSWER'
    ) {
      return {
        id: Number(existing.id),
        width: existing.width,
        height: existing.height,
      };
    }
    signal.throwIfAborted();
    const name =
      raw.kind === 'PAGE_RENDER'
        ? `page-${raw.sourceRef.role}-${raw.sourceRef.page}-${image.sha256}`
        : image.sha256;
    const key = `imports/${jobId}/assets/${name}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`;
    await this.storage.putObject(key, image.buffer, image.mimeType, 'private');
    signal.throwIfAborted();
    await this.manager.upsert(
      QuestionImportAsset,
      {
        jobId,
        key,
        kind: raw.kind,
        width: image.width,
        height: image.height,
        mimeType: image.mimeType,
        sha256: image.sha256,
        dhash: image.dhash,
        size: image.buffer.length,
        sourceRef: raw.sourceRef,
      },
      ['key'],
    );
    const asset = await this.manager.findOneByOrFail(QuestionImportAsset, {
      jobId,
      key,
    });
    return { id: Number(asset.id), width: image.width, height: image.height };
  }
}
