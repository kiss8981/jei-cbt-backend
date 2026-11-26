import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { join } from 'path';
import { writeFile } from 'fs/promises';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { digest } from 'src/admin/question/question-excel.codec';
import { DocumentIR, BoundingBox, IRBlock } from '../types/document-ir';
import { Figure, SegmentOutput } from '../types/ai-output';
import { PdfCropService } from '../extract/pdf-crop.service';
import { validImportBox } from '../extract/image.util';
import { questionImportConfig } from '../question-import.config';

export function pdfWindows(blocks: IRBlock[], size: number, overlap = 0) {
  const pages = [...new Set(blocks.map((block) => block.section))];
  const chunks: IRBlock[][] = [];
  for (let i = 0; i < pages.length; i += size) {
    const range = new Set(
      pages.slice(Math.max(0, i - overlap), i + size + overlap),
    );
    chunks.push(blocks.filter((block) => range.has(block.section)));
  }
  return chunks;
}
export function validFigure(
  figure: Figure | null | undefined,
  pages: Set<number>,
) {
  return (
    !figure ||
    (Number.isSafeInteger(figure.page) &&
      pages.has(figure.page) &&
      validImportBox(figure.bbox))
  );
}

export function pdfReference(source: DocumentIR, ref: string) {
  const page = source.pages?.find(
    (page) =>
      ref === `${source.role === 'ANSWER' ? 'A:' : ''}p${page.page}` ||
      page.lines.some((line) => line.id === ref),
  );
  if (!page) return null;
  return {
    page: page.page,
    bbox: page.lines.find((line) => line.id === ref)?.bbox ?? [
      0, 0, 1000, 1000,
    ],
  };
}

@Injectable()
export class PdfAnalysisService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly storage: AwsS3ApiAdapter,
    private readonly crops: PdfCropService,
  ) {}

  async attachments(
    jobId: number,
    ir: DocumentIR,
    blocks: IRBlock[],
    signal: AbortSignal,
  ) {
    const pages = new Set(blocks.map((block) => block.section));
    const selected = (ir.pages ?? []).filter((page) => pages.has(page.page));
    if (!selected.length) return undefined;
    const assets = await this.manager.findBy(QuestionImportAsset, {
      jobId,
      id: In(selected.map((page) => page.renderAssetId)),
      kind: 'PAGE_RENDER',
    });
    const ordered = selected.map((page) =>
      assets.find((asset) => Number(asset.id) === page.renderAssetId),
    );
    if (ordered.some((asset) => !asset))
      throw new Error('PDF 페이지 파일이 없습니다.');
    return {
      fingerprint: digest(ordered.map((asset) => asset.sha256)),
      write: async (workDir: string) => {
        const paths = [];
        for (const [index, asset] of ordered.entries()) {
          const path = join(workDir, `p${selected[index].page}.png`);
          await writeFile(
            path,
            await this.storage.getObjectBuffer(
              asset.key,
              20 * 1024 ** 2,
              signal,
            ),
            {
              mode: questionImportConfig().runAs ? 0o640 : 0o600,
            },
          );
          paths.push(path);
        }
        return paths;
      },
    };
  }

  async addFigures(
    jobId: number,
    ir: DocumentIR,
    segment: SegmentOutput,
    lookup: Map<string, IRBlock>,
    signal: AbortSignal,
  ) {
    const figures = [
      ...segment.questions.flatMap((item) => [
        ...item.materials,
        ...item.choices,
      ]),
      ...segment.groups.flatMap((group) => group.materials),
    ];
    for (const item of figures) {
      if (!item.figure) continue;
      const { page, bbox } = item.figure;
      const source = ir.pages?.find((entry) => entry.page === page);
      if (!source) continue;
      const crop = await this.crops.crop(
        jobId,
        source.renderAssetId,
        bbox,
        signal,
      );
      const id = `figure:${ir.role}:${crop.id}`;
      lookup.set(id, {
        id,
        kind: 'image',
        section: page,
        assetId: Number(crop.id),
        width: crop.width,
        height: crop.height,
        inline: false,
      });
      item.refs = [...item.refs, id];
    }
  }

  regionsFor(ir: DocumentIR, refs: string[], figures: Figure[]) {
    const boxes = new Map<number, number[]>();
    const add = (page: number, bbox: number[]) => {
      const current = boxes.get(page);
      boxes.set(
        page,
        current
          ? [
              Math.min(current[0], bbox[0]),
              Math.min(current[1], bbox[1]),
              Math.max(current[2], bbox[2]),
              Math.max(current[3], bbox[3]),
            ]
          : bbox,
      );
    };
    for (const ref of refs) {
      const location = pdfReference(ir, ref);
      if (location) add(location.page, location.bbox);
    }
    for (const figure of figures) add(figure.page, figure.bbox as BoundingBox);
    return [...boxes].map(([page, bbox]) => ({ page, bbox }));
  }
}
