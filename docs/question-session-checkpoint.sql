-- Apply once when provisioning the checkpoint feature without TypeORM sync.
-- Existing attempts require no backfill. A feature rollback can keep these columns.
ALTER TABLE question_session ADD COLUMN checkpoint JSON NULL;
ALTER TABLE question_session_map ADD COLUMN draftAnswer JSON NULL;
