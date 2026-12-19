-- The media domain moved from media.ebms.store (expired) to media.vocafree.com.
-- Same R2 bucket and keys, so only the host in stored URLs changes.
-- Safe to run on any database: rows without the old host are left alone.
UPDATE "vocabulary_base"
SET "audio_url" = replace("audio_url", 'https://media.ebms.store/', 'https://media.vocafree.com/')
WHERE "audio_url" LIKE 'https://media.ebms.store/%';

UPDATE "vocabulary_base"
SET "image_url" = replace("image_url", 'https://media.ebms.store/', 'https://media.vocafree.com/')
WHERE "image_url" LIKE 'https://media.ebms.store/%';
