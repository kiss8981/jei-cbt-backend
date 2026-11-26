import { BoundingBox } from './document-ir';
import { SectionKind } from './import-draft';

export interface OutlineRegion {
  id: string;
  kind: Lowercase<SectionKind>;
  label: string;
  round: string | null;
  subject: string | null;
  startRef: string;
  endRef: string;
  expectedQuestionCount: number | null;
  questionStarts: { number: string; ref: string }[];
  groupHeaderRefs: string[];
}
export interface OutlineOutput {
  documentTitle: string | null;
  regions: OutlineRegion[];
}
export interface LocatedText {
  text: string | null;
  refs: string[];
}
export interface Figure {
  page: number;
  bbox: BoundingBox;
}
export interface Material extends LocatedText {
  kind: 'text' | 'image' | 'table';
  figure: Figure | null;
}
export interface SegmentChoice extends LocatedText {
  marker: string;
  figure: Figure | null;
}
export interface SegmentGroup {
  key: string;
  title: string | null;
  numbers: string[];
  passage: LocatedText;
  materials: Material[];
}
export interface SegmentTask {
  kind:
    | 'none'
    | 'fill_slots'
    | 'fill_one'
    | 'place_one'
    | 'pick_target'
    | 'dropdown'
    | 'multi_dropdown';
  slotLabels: string[];
  optionRefs: string[];
  listRefs: string[];
}
export interface SegmentQuestion {
  number: string;
  complete: boolean;
  groupKey: string | null;
  stem: LocatedText;
  materials: Material[];
  choices: SegmentChoice[];
  interaction:
    | 'single_choice'
    | 'multi_choice'
    | 'true_false'
    | 'short_text'
    | 'multi_blank'
    | 'matching'
    | 'drag_drop'
    | 'combo_box'
    | 'essay'
    | 'unknown';
  media: 'none' | 'audio' | 'video';
  dependsOnPrevious: boolean;
  inlineAnswer: LocatedText | null;
  inlineExplanation: LocatedText | null;
  confidence: number;
  notes: string | null;
  task: SegmentTask;
}
export interface SegmentOutput {
  groups: SegmentGroup[];
  questions: SegmentQuestion[];
}
export interface ConvertOutput {
  decision: 'matching' | 'single_choice' | 'split' | 'unsupported';
  reason: string | null;
  options: { image: number; text: string; legible: boolean }[];
  slots: string[];
  pairs: { slot: string; option: number }[];
  choices: { text: string; option: number | null }[];
  answerIndexes: number[];
  parts: { label: string; choices: string[]; answerIndex: number }[];
  confidence: number;
  notes: string | null;
}
export interface SourceCell {
  r: number;
  c: number;
}
export interface AiAnswer {
  regionId: string;
  number: string;
  raw: string;
  choiceIndexes: number[];
  figure?: Figure | null;
  text: string | null;
  alternatives: string[];
  openEnded: boolean;
  ref: string;
  cell: SourceCell | null;
}
export interface AnswersOutput {
  answers: AiAnswer[];
  metadata: {
    regionId: string;
    number: string;
    subArea: string | null;
    standard: string | null;
  }[];
  explanations: {
    regionId: string;
    number: string;
    text: string | null;
    ref: string;
    cell: SourceCell | null;
  }[];
}
