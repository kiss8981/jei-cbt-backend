-- AI 문제 가져오기 참조 DDL. 적용 전 스테이징에서 TypeORM 동기화 SQL과 비교한다.

-- 테이블 생성 뒤 기존 테이블에 nullable 컬럼과 외래 키를 추가한다.

CREATE TABLE `question_import_job` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `historyHiddenAt` DATETIME(6) NULL,
  `adminId` BIGINT NOT NULL,
  `originalName` VARCHAR(255) NOT NULL,
  `fileType` ENUM('HWPX', 'PDF') NOT NULL,
  `fileKey` VARCHAR(255) NOT NULL,
  `fileSize` INT NOT NULL,
  `fileSha256` CHAR(64) NULL,
  `answerFileName` VARCHAR(255) NULL,
  `answerFileType` ENUM('HWPX', 'PDF') NULL,
  `answerFileKey` VARCHAR(255) NULL,
  `answerFileSize` INT NULL,
  `answerFileSha256` CHAR(64) NULL,
  `status` ENUM('CREATED', 'QUEUED', 'EXTRACTING', 'ANALYZING', 'MATCHING', 'REVIEW_READY', 'COMPLETED', 'FAILED', 'WAITING_AI', 'CANCELED', 'EXPIRED') NOT NULL DEFAULT 'CREATED',
  `stage` VARCHAR(30) NULL,
  `progress` JSON NULL,
  `defaultUnitId` BIGINT NULL,
  `stats` JSON NULL,
  `errorCode` VARCHAR(50) NULL,
  `errorMessage` TEXT NULL,
  `attempt` INT NOT NULL DEFAULT 0,
  `lockedBy` VARCHAR(64) NULL,
  `heartbeatAt` DATETIME NULL,
  `resumeAfter` DATETIME NULL,
  `aiModel` VARCHAR(100) NULL,
  `cliVersion` VARCHAR(100) NULL,
  `pipelineVersion` VARCHAR(50) NOT NULL DEFAULT '2026-11-v1',
  `aiUsage` JSON NULL,
  `lastActivityAt` DATETIME NOT NULL,
  `expiresAt` DATETIME NOT NULL,
  `lastReviewedItemId` BIGINT NULL,
  `startedAt` DATETIME NULL,
  `analyzedAt` DATETIME NULL,
  `completedAt` DATETIME NULL,
  KEY `ix_question_import_job_1` (`adminId`, `createdAt`),
  KEY `ix_question_import_job_2` (`status`, `createdAt`),
  KEY `ix_question_import_job_3` (`fileSha256`),
  KEY `ix_question_import_job_4` (`expiresAt`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_section` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `orderIndex` INT NOT NULL,
  `kind` ENUM('QUESTIONS', 'ANSWER_KEY', 'ITEM_METADATA', 'LISTENING_SCRIPT', 'EXPLANATIONS', 'COVER', 'TOC', 'OTHER') NOT NULL,
  `label` VARCHAR(255) NOT NULL,
  `round` VARCHAR(100) NULL,
  `subject` VARCHAR(100) NULL,
  `sourceRange` JSON NOT NULL,
  `suggestedUnitName` VARCHAR(255) NULL,
  `suggestedUnitId` BIGINT NULL,
  `unitId` BIGINT NULL,
  `newUnitName` VARCHAR(255) NULL,
  `linkedQuestionSectionId` BIGINT NULL,
  `expectedCount` INT NULL,
  `itemCount` INT NULL,
  KEY `ix_question_import_section_1` (`jobId`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_group` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `sectionId` BIGINT NOT NULL,
  `stableKey` VARCHAR(100) NOT NULL,
  `title` VARCHAR(255) NULL,
  `passage` TEXT NULL,
  `assetIds` JSON NOT NULL,
  `sourceRef` JSON NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `createdGroupId` BIGINT NULL,
  UNIQUE KEY `uq_question_import_group_1` (`jobId`, `stableKey`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `sectionId` BIGINT NOT NULL,
  `groupId` BIGINT NULL,
  `orderIndex` INT NOT NULL,
  `groupOrder` INT NULL,
  `sourceNumber` VARCHAR(20) NOT NULL,
  `titlePreview` VARCHAR(255) NOT NULL,
  `support` ENUM('SUPPORTED', 'UNSUPPORTED') NOT NULL,
  `unsupportedReason` ENUM('LISTENING_AUDIO', 'LISTENING_VIDEO', 'DRAG_DROP', 'COMBO_BOX', 'COMPOSITE_ANSWER', 'DEPENDS_ON_PREVIOUS', 'NO_CONTENT', 'OTHER') NULL,
  `reviewStatus` ENUM('PENDING', 'APPROVED', 'HELD', 'EXCLUDED', 'REGISTERED') NOT NULL DEFAULT 'PENDING',
  `unitId` BIGINT NULL,
  `newUnitName` VARCHAR(255) NULL,
  `draft` JSON NULL,
  `aiDraft` JSON NULL,
  `issues` JSON NOT NULL,
  `answerEvidence` JSON NULL,
  `answerStatus` ENUM('AGREED', 'SINGLE', 'PARTIAL_MISSING', 'CONFLICT', 'NONE', 'MANUAL') NOT NULL,
  `confidence` DECIMAL(3,2) NULL,
  `metadata` JSON NULL,
  `sourceRef` JSON NOT NULL,
  `normText` TEXT NULL,
  `contentSig` JSON NULL,
  `bodyHash` CHAR(64) NOT NULL,
  `fullHash` CHAR(64) NOT NULL,
  `duplicates` JSON NOT NULL,
  `duplicateDecision` ENUM('NONE', 'REGISTER', 'SKIP') NOT NULL DEFAULT 'NONE',
  `edited` BOOLEAN NOT NULL DEFAULT false,
  `version` INT NOT NULL DEFAULT 1,
  `approvedSnapshotHash` CHAR(64) NULL,
  `decidedBy` BIGINT NULL,
  `decidedAt` DATETIME NULL,
  `firstOpenedAt` DATETIME NULL,
  `commitId` BIGINT NULL,
  `createdQuestionId` BIGINT NULL,
  KEY `ix_question_import_item_1` (`jobId`, `sectionId`, `orderIndex`),
  KEY `ix_question_import_item_2` (`jobId`, `reviewStatus`),
  KEY `ix_question_import_item_3` (`jobId`, `groupId`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_asset` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `kind` ENUM('SOURCE_QUESTION', 'SOURCE_ANSWER', 'EMBEDDED', 'TABLE_RENDER', 'PAGE_RENDER', 'CROP', 'MANUAL') NOT NULL,
  `key` VARCHAR(255) NOT NULL,
  `mimeType` VARCHAR(50) NOT NULL,
  `width` INT NULL,
  `height` INT NULL,
  `size` INT NOT NULL,
  `sha256` CHAR(64) NULL,
  `dhash` CHAR(16) NULL,
  `sourceRef` JSON NOT NULL,
  KEY `ix_question_import_asset_1` (`jobId`, `sha256`),
  UNIQUE KEY `uq_question_import_asset_2` (`key`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_chunk` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `stage` ENUM('OUTLINE', 'SEGMENT', 'ANSWERS') NOT NULL,
  `chunkIndex` INT NOT NULL,
  `inputHash` CHAR(64) NOT NULL,
  `status` ENUM('PENDING', 'DONE', 'FAILED') NOT NULL DEFAULT 'PENDING',
  `attempt` INT NOT NULL DEFAULT 0,
  `durationMs` INT NOT NULL DEFAULT 0,
  `output` JSON NULL,
  `error` TEXT NULL,
  UNIQUE KEY `uq_question_import_chunk_1` (`jobId`, `stage`, `chunkIndex`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `question_import_commit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `createdAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `deletedAt` DATETIME(6) NULL,
  `jobId` BIGINT NOT NULL,
  `requestKey` VARCHAR(64) NOT NULL,
  `requestHash` CHAR(64) NOT NULL,
  `itemRefs` JSON NOT NULL,
  `adminId` BIGINT NOT NULL,
  `result` JSON NOT NULL,
  UNIQUE KEY `uq_question_import_commit_1` (`jobId`, `requestKey`),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE question_group (
  id BIGINT NOT NULL AUTO_INCREMENT,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deletedAt DATETIME(6) NULL,
  unitId BIGINT NOT NULL,
  title VARCHAR(255) NULL,
  passage TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  sourceImportJobId BIGINT NULL,
  PRIMARY KEY (id),
  KEY ix_question_group_unit (unitId),
  FOREIGN KEY (unitId) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE question_search_index (
  questionId BIGINT NOT NULL,
  unitId BIGINT NOT NULL,
  bodyHash CHAR(64) NOT NULL,
  fullHash CHAR(64) NOT NULL,
  normText TEXT NOT NULL,
  contentSig JSON NOT NULL,
  imageSig JSON NULL,
  indexVersion INT NOT NULL,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (questionId),
  KEY ix_question_search_unit_full (unitId, fullHash),
  KEY ix_question_search_body (bodyHash),
  FOREIGN KEY (questionId) REFERENCES question(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE question
  ADD COLUMN groupId BIGINT NULL,
  ADD COLUMN groupOrder INT NULL,
  ADD COLUMN sourceImportJobId BIGINT NULL,
  ADD COLUMN sourceLabel VARCHAR(255) NULL,
  ADD COLUMN sourceNumber VARCHAR(20) NULL,
  ADD KEY ix_question_group_order (groupId, groupOrder),
  ADD KEY ix_question_source_job (sourceImportJobId),
  ADD FOREIGN KEY (groupId) REFERENCES question_group(id);

ALTER TABLE photo_map
  ADD COLUMN answerId BIGINT NULL,
  ADD COLUMN questionGroupId BIGINT NULL,
  ADD KEY ix_photo_map_answer (answerId),
  ADD KEY ix_photo_map_group (questionGroupId),
  ADD FOREIGN KEY (answerId) REFERENCES answer(id),
  ADD FOREIGN KEY (questionGroupId) REFERENCES question_group(id);

