-- Study Guide Contributor milestones. Safe to run more than once.
create table if not exists public.study_guide_contributions (
  id uuid primary key default gen_random_uuid(),
  user_uuid uuid not null references auth.users(id) on delete cascade,
  study_id text not null,
  created_at timestamptz not null default now(),
  unique (user_uuid, study_id)
);

alter table public.study_guide_contributions enable row level security;
revoke all on public.study_guide_contributions from anon, authenticated;

insert into public.badge_catalog (slug, name, description, icon_path) values
('guide-first-steps', 'First Steps', 'Published your first study guide.', '/assets/badges/guide-first-steps.svg'),
('guide-knowledge-sharer', 'Knowledge Sharer', 'Published 5 study guides for the community.', '/assets/badges/guide-knowledge-sharer.svg'),
('guide-pro', 'Study Guide Pro', 'Published 10 study guides for the community.', '/assets/badges/guide-pro.svg'),
('guide-golden-educator', 'Golden Educator', 'Published 25 study guides for the community.', '/assets/badges/guide-golden-educator.svg')
on conflict (slug) do update set name = excluded.name, description = excluded.description, icon_path = excluded.icon_path;
