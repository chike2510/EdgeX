-- Register the first historical football CSV source.
-- The provider's current redistribution/commercial/model-training permissions
-- must be reviewed before any production or commercial use.
insert into public.data_sources (
  source_key, source_name, sport, data_domains, license_name, license_url,
  attribution_required, commercial_use_allowed, model_training_allowed,
  terms_notes, metadata
) values (
  'football-data.co.uk',
  'Football-Data.co.uk historical results, match statistics and odds',
  'football',
  array['fixtures','results','team_match_statistics','historical_odds'],
  null,
  'https://www.football-data.co.uk/',
  true,
  null,
  null,
  'Permission status not verified. Do not redistribute source files or assume commercial use or model-training rights. Review current provider terms and obtain permission where required before commercial deployment.',
  jsonb_build_object(
    'importer', 'scripts/import-football-data.mjs',
    'coverage_leagues', array['E0','SP1','I1','D1','F1','P1','N1','B1'],
    'source_format', 'season CSV',
    'license_review_status', 'pending'
  )
)
on conflict (source_key) do update set
  source_name = excluded.source_name,
  sport = excluded.sport,
  data_domains = excluded.data_domains,
  license_url = excluded.license_url,
  attribution_required = excluded.attribution_required,
  terms_notes = excluded.terms_notes,
  metadata = public.data_sources.metadata || excluded.metadata,
  updated_at = now();
