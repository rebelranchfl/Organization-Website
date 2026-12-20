-- FFN church status project: IRS 14 points + associational test, faith content, decisions, tracked document edits.
-- AI-Agent: Claude (claude-opus-5-5) · Session: Business Org — FFN governing documents and org records (2026-12-19)
-- Owner direction 2026-12-19: "make a place in Supabase … turn this into a project", with a section that tracks edits to
-- existing documents (what changes and why) instead of editing documents directly, and a structure for creed, rites,
-- sacred places and literature that can later be published on the website.
-- Everything is private (no anon/authenticated access) until the owner approves publishing. Every change is audited.
-- The member roll stays in public.ffn_memberships (not duplicated here).

create schema if not exists ffn_church;
revoke all on schema ffn_church from public, anon, authenticated;

-- 1. The tests: IRS 14 points + associational test --------------------------------------
create table ffn_church.criteria (
  code text primary key,                         -- IRS-01 … IRS-14, ASSOC
  sort smallint not null,
  name text not null,
  source text not null,
  what_it_means text not null,
  court_emphasis boolean not null default false, -- one of the 4 courts weigh most (American Guidance Foundation)
  status text not null default 'unknown' check (status in ('have','partial','gap','conflict','unknown')),
  current_evidence text,
  next_step text,
  updated_at timestamptz not null default now()
);

-- 2. Owner decisions ------------------------------------------------------------------------
create table ffn_church.decisions (
  id bigint generated always as identity primary key,
  decided_on date not null,
  topic text not null,
  decision text not null,
  decided_by text not null default 'owner',
  criteria text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- 3. Glossary: standard meanings of the terms ----------------------------------------------
create table ffn_church.glossary (
  term text primary key,
  definition text not null,
  note text
);

-- 4. Faith content: FFN's own creed, rites, sacred places, literature … (drafts → approved → published)
create table ffn_church.faith_content (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('creed','doctrine','form_of_worship','order_of_worship','rite','rite_of_passage',
    'sacred_place','literature','code_of_discipline','ecclesiastical_government','ordination_process',
    'religious_instruction_young','ministry_training','founding_history','worship_calendar','farm_worship_tie')),
  title text not null,
  body text,
  nature_tie text,                               -- how nature appears as worship/teaching in this item
  criteria text[] not null default '{}',
  status text not null default 'not_started' check (status in ('not_started','draft','owner_review','approved','published')),
  public boolean not null default false,         -- may be shown on the website once approved
  version integer not null default 1,
  approved_at timestamptz,
  published_url text,
  updated_at timestamptz not null default now()
);

-- 5. Tracked edits to existing documents (nothing is changed in a document until the owner approves) ------
create table ffn_church.document_edits (
  id bigint generated always as identity primary key,
  target_document text not null,
  target_link text,
  target_location text not null,                 -- section / paragraph being changed
  current_text text,
  proposed_text text not null,
  reason text not null,
  criteria text[] not null default '{}',
  decision_id bigint references ffn_church.decisions(id),
  status text not null default 'proposed' check (status in ('proposed','approved','applied','rejected')),
  proposed_by text not null,
  decided_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);

-- 6. Service log: proof of regular services and a regular congregation (#11, #12, associational test) ------
create table ffn_church.service_log (
  id bigint generated always as identity primary key,
  held_on date not null,
  start_time time,
  place text not null,
  service_type text not null,                    -- e.g. full moon gathering
  rite_id bigint references ffn_church.faith_content(id),
  led_by text not null,
  headcount integer not null check (headcount >= 0),
  members_present integer check (members_present >= 0),
  online_participants integer check (online_participants >= 0),
  how_announced text,                            -- shows services are open to the public
  notes text,
  recorded_by text not null,
  created_at timestamptz not null default now()
);

-- 7. Work list ------------------------------------------------------------------------------
create table ffn_church.work_items (
  id bigint generated always as identity primary key,
  sort integer not null,
  title text not null,
  detail text,
  criteria text[] not null default '{}',
  status text not null default 'open' check (status in ('open','in_progress','waiting_owner','done')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);

-- Lock down + audit ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['criteria','decisions','glossary','faith_content','document_edits','service_log','work_items'] loop
    execute format('alter table ffn_church.%I enable row level security', t);
    execute format('revoke all on ffn_church.%I from public, anon, authenticated', t);
    execute format('create trigger audit_change after insert or update or delete on ffn_church.%I for each row execute function rrm_operations.audit_change()', t);
  end loop;
end $$;
