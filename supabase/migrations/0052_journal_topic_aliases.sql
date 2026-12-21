-- Journal topic aliases.
--
-- An alias is another spelling of an existing topic, not a child of it:
-- `job -> work` says the two words are the same subject. The chart folds them
-- together, and the journal stores the canonical label in `journal_links`.
--
-- This lives on `user_settings` rather than beside the logs because
-- `daily_logs` is sealed by the vault. Aliases are a vocabulary preference, not
-- private writing, so keeping them here lets Mind Charts read them without
-- decrypting a single entry.
--
-- JSONB rather than two tables: the whole list is small, always read at once,
-- and has no identity worth a primary key. The check keeps the stored shape an
-- array; individual entries are still validated by the client, because a
-- malformed entry cannot break the column and is cheaper to drop than to reject.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS journal_aliases jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.user_settings
  DROP CONSTRAINT IF EXISTS user_settings_journal_aliases_array;

ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_journal_aliases_array
  CHECK (jsonb_typeof(journal_aliases) = 'array');

COMMENT ON COLUMN public.user_settings.journal_aliases IS
  'Journal topic aliases as [{alias, topic}] canonical labels; read by Mind Charts';
