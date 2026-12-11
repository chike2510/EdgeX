-- Register sources with explicit rights boundaries.
insert into public.data_sources (
  source_key, source_name, sport, data_domains, license_name, license_url,
  attribution_required, commercial_use_allowed, model_training_allowed,
  terms_notes, metadata
) values (
  'openfootball/football.json',
  'OpenFootball fixtures and results JSON',
  'football',
  array['fixtures','results'],
  'CC0-1.0',
  'https://github.com/openfootball/football.json/blob/master/LICENSE.md',
  false,
  true,
  true,
  'Repository states that its data and scripts are dedicated to the public domain under CC0-1.0. Keep provenance metadata; CC0 does not grant rights to club/league trademarks, logos, or third-party imagery.',
  jsonb_build_object(
    'importer', 'scripts/import-openfootball.mjs',
    'coverage_leagues', array['E0','SP1','I1','D1','F1','P1','N1','B1'],
    'source_format', 'season JSON',
    'license_review_status', 'repository_declares_CC0',
    'coverage_note', 'Season and league files are not guaranteed to exist; audit actual file availability before backfill.'
  )
)
on conflict (source_key) do update set
  source_name = excluded.source_name,
  sport = excluded.sport,
  data_domains = excluded.data_domains,
  license_name = excluded.license_name,
  license_url = excluded.license_url,
  attribution_required = excluded.attribution_required,
  commercial_use_allowed = excluded.commercial_use_allowed,
  model_training_allowed = excluded.model_training_allowed,
  terms_notes = excluded.terms_notes,
  metadata = public.data_sources.metadata || excluded.metadata,
  updated_at = now();

update public.data_sources
set terms_notes = 'Restricted source: provider states files are intended for private individuals personal betting and/or academic research only, at most light automated download (twice weekly maximum). Not intended for commercial products or AI data-training projects. Do not run automated imports or use commercially; use only after confirming the applicable terms and permitted purpose.',
    commercial_use_allowed = false,
    model_training_allowed = false,
    metadata = metadata || jsonb_build_object(
      'license_review_status', 'restricted_by_published_provider_policy',
      'automated_import_allowed', false,
      'importer_status', 'research_only_disabled_for_production'
    ),
    updated_at = now()
where source_key = 'football-data.co.uk';
