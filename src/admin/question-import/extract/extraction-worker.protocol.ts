import {
  BoundingBox,
  DocumentRole,
  ExtractedAsset,
  ExtractedDocument,
} from '../types/document-ir';
import { FileType } from '../types/import-draft';
import { PreparedImage } from './image.util';

export type WorkerTask =
  | { op: 'EXTRACT'; bytes: Uint8Array; fileType: FileType; role: DocumentRole }
  | { op: 'PREPARE'; assets: Map<number, ExtractedAsset> }
  | { op: 'CROP'; bytes: Uint8Array; bbox: BoundingBox; snap: boolean };

export type WorkerMessage =
  | { event: 'image'; id: number; image: PreparedImage }
  | { event: 'done'; value?: ExtractedDocument | PreparedImage }
  | { event: 'error'; code?: number };
