-- Synapsed schema for Neon Postgres. Run once as the database owner role.
-- Prerequisite: create the application role first (see the end of this file).

-- Enable pgvector extension for RAG and semantic clustering
create extension if not exists vector;

-- 1. Workspaces and membership (tenant boundary)
create table workspaces (
    id uuid default gen_random_uuid() primary key,
    name text not null,
    company text not null,
    industry text not null,
    domain text,                              -- what the product does, from onboarding
    target_audience text,                     -- who it is for, from onboarding
    owner_role text,                          -- the creator's job title, from onboarding
    created_at timestamptz default timezone('utc', now()) not null
);

create table workspace_members (
    workspace_id uuid references workspaces(id) on delete cascade,
    user_id uuid not null,                    -- Neon Auth user id (JWT sub)
    role text not null default 'owner',   -- owner | pm | researcher | viewer
    primary key (workspace_id, user_id)
);

-- 2. Campaigns / sub-campaigns partitioning
create table campaigns (
    id uuid default gen_random_uuid() primary key,
    workspace_id uuid not null references workspaces(id) on delete cascade,
    name text not null,
    goal text,
    created_at timestamptz default timezone('utc', now()) not null
);

-- 3. Customer segments (drive Business Impact weighting)
create table segments (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    name text not null,                       -- e.g. 'Enterprise'
    tier text not null check (tier in ('enterprise', 'mid_market', 'free', 'other')),
    weight numeric(3,1) not null default 1.0 check (weight > 0),
    description text
);

-- 4. User personas
create table personas (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    segment_id uuid references segments(id) on delete set null,
    name text not null,
    description text not null,
    attributes jsonb default '{}'::jsonb
);

-- 5. Uploaded resources (Knowledge Vault)
create table resources (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    title text not null,
    source_type text not null check (source_type in
        ('transcript','ticket','survey','audio','video','ocr','pdf','web_scrape')),
    source_url text,
    storage_path text,                        -- object key in Neon Object Storage
    content text not null,                    -- PII-scrubbed text
    summary text,                             -- short preview shown while staged
    language text,
    segment_id uuid references segments(id) on delete set null,
    content_hash text not null,               -- sha256 of cleaned text, for de-duplication
    pii_redacted boolean not null default false,
    pii_note text,                            -- set when names may remain (e.g. non-English text)
    status text not null default 'staged' check (status in ('staged','approved','rejected')),
    analyzed_at timestamptz,                  -- set once the analysis graph has extracted its pain points
    created_at timestamptz default timezone('utc', now()) not null,
    unique (campaign_id, content_hash)
);

-- 6. Resource embedding chunks (768-dim gemini-embedding-001)
create table resource_chunks (
    id uuid default gen_random_uuid() primary key,
    resource_id uuid not null references resources(id) on delete cascade,
    chunk_index int not null,
    content text not null,
    start_offset int not null,                -- character offsets into resources.content
    end_offset int not null,
    embedding vector(768)
);
create index resource_chunks_embedding_idx
    on resource_chunks using hnsw (embedding vector_cosine_ops);

-- 7. Semantic cluster themes
create table themes (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    label text not null,
    color_code text not null,
    description text,
    frequency int not null default 0,                         -- number of insights
    business_impact numeric(5,2) not null default 0,          -- 0-100
    created_at timestamptz default timezone('utc', now()) not null
);

-- 8. Extracted insights
create table insights (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    theme_id uuid references themes(id) on delete set null,
    segment_id uuid references segments(id) on delete set null,
    use_case text,
    summary_text text not null,
    severity int not null default 3 check (severity between 1 and 5),
    sentiment text not null default 'neutral' check (sentiment in ('positive','neutral','negative')),
    kind text not null default 'pain_point' check (kind in ('pain_point','feature_request')),
    confidence_score numeric(3,2) check (confidence_score between 0.00 and 1.00),
    embedding vector(768),
    created_at timestamptz default timezone('utc', now()) not null
);
create index insights_embedding_idx on insights using hnsw (embedding vector_cosine_ops);

-- 9. Granular citations (powers click-to-highlight)
create table citations (
    id uuid default gen_random_uuid() primary key,
    insight_id uuid not null references insights(id) on delete cascade,
    resource_id uuid not null references resources(id) on delete cascade,
    chunk_id uuid references resource_chunks(id) on delete set null,
    text_snippet text not null,
    start_offset int not null,
    end_offset int not null
);

-- 10. Roadmap items (ICE = Impact x Confidence x Ease)
create table roadmap_items (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    theme_id uuid references themes(id) on delete set null,
    insight_id uuid references insights(id) on delete set null,
    title text not null,
    description text not null,
    horizon text not null check (horizon in ('now','next','later')),
    impact_score int not null check (impact_score between 1 and 10),
    confidence_score int not null check (confidence_score between 1 and 10),
    ease_score int not null check (ease_score between 1 and 10),
    ice_score int generated always as (impact_score * confidence_score * ease_score) stored,
    created_at timestamptz default timezone('utc', now()) not null
);

-- 11. Generated PRDs
create table prds (
    id uuid default gen_random_uuid() primary key,
    roadmap_item_id uuid not null references roadmap_items(id) on delete cascade,
    content jsonb not null,                   -- structured PRD (validated by Pydantic)
    markdown text not null,
    jira_issue_key text,
    created_at timestamptz default timezone('utc', now()) not null
);

-- 12. Agent runs (Laboratory pipeline view, run history and replay)
create table agent_runs (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    run_id uuid not null,                     -- groups the nodes of one pipeline run
    node text not null,                       -- 'triage' | 'extraction' | 'clustering' | ...
    status text not null check (status in ('running','done','error')),
    model_used text,
    prompt text,
    input jsonb,
    output jsonb,
    tokens int default 0,
    latency_ms int,
    created_at timestamptz default timezone('utc', now()) not null
);

-- 13. Telemetry
create table telemetry_logs (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    model_used text not null,
    tokens_processed integer not null,
    latency_ms int,
    action_type text not null,
    fallback_from text,                       -- set when a provider switch happened
    created_at timestamptz default timezone('utc', now()) not null
);

-- 14. Audit logs (Enterprise Shield)
create table audit_logs (
    id uuid default gen_random_uuid() primary key,
    workspace_id uuid not null references workspaces(id) on delete cascade,
    actor text not null,
    action text not null,
    target_resource text,
    metadata jsonb default '{}'::jsonb,
    created_at timestamptz default timezone('utc', now()) not null
);

-- ---------- Search functions ----------
create or replace function match_chunks(
    query_embedding vector(768), match_campaign uuid,
    match_count int default 8, only_approved boolean default true)
returns table (id uuid, resource_id uuid, content text,
               start_offset int, end_offset int, similarity float)
language sql stable as $$
    select c.id, c.resource_id, c.content, c.start_offset, c.end_offset,
           1 - (c.embedding <=> query_embedding) as similarity
    from resource_chunks c
    join resources r on r.id = c.resource_id
    where r.campaign_id = match_campaign
      and (not only_approved or r.status = 'approved')
    order by c.embedding <=> query_embedding
    limit match_count;
$$;

create or replace function match_insights(
    query_embedding vector(768), match_campaign uuid, match_count int default 5)
returns table (id uuid, theme_id uuid, summary_text text, similarity float)
language sql stable as $$
    select i.id, i.theme_id, i.summary_text,
           1 - (i.embedding <=> query_embedding) as similarity
    from insights i
    where i.campaign_id = match_campaign and i.embedding is not null
    order by i.embedding <=> query_embedding
    limit match_count;
$$;

-- ---------- Row Level Security ----------
-- The browser never connects to Postgres. FastAPI verifies the Neon Auth JWT, then runs
-- each request in a transaction as the non-owner role synapsed_app after
--     select set_config('app.user_id', <jwt sub>, true);
-- so these policies scope every query to the signed-in user's workspaces.
-- Migrations and the demo seed use the owner role (DATABASE_URL_ADMIN).
create or replace function current_app_user() returns uuid
language sql stable as $$
    select nullif(current_setting('app.user_id', true), '')::uuid;
$$;

create or replace function is_member(ws uuid) returns boolean
language sql security definer stable set search_path = public as $$
    select exists (select 1 from workspace_members
                   where workspace_id = ws and user_id = current_app_user());
$$;

-- A new workspace has no members yet, so creation goes through this function,
-- which inserts the workspace and its owner membership in one step.
create or replace function create_workspace(p_name text, p_company text, p_industry text)
returns uuid language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
    if current_app_user() is null then
        raise exception 'not authenticated';
    end if;
    insert into workspaces (name, company, industry)
    values (p_name, p_company, p_industry) returning id into ws;
    insert into workspace_members (workspace_id, user_id, role)
    values (ws, current_app_user(), 'owner');
    return ws;
end;
$$;

create or replace function campaign_workspace(c uuid) returns uuid
language sql security definer stable set search_path = public as $$
    select workspace_id from campaigns where id = c;
$$;

alter table workspaces        enable row level security;
alter table workspace_members enable row level security;
alter table campaigns         enable row level security;
alter table resource_chunks   enable row level security;
alter table citations         enable row level security;
alter table prds              enable row level security;
alter table audit_logs        enable row level security;

create policy ws_member   on workspaces        for all using (is_member(id));
create policy mem_self    on workspace_members for select using (user_id = current_app_user());
create policy camp_member on campaigns         for all using (is_member(workspace_id));
create policy audit_read  on audit_logs        for select using (is_member(workspace_id));
create policy chunk_member on resource_chunks  for all using (
    is_member(campaign_workspace((select campaign_id from resources r where r.id = resource_id))));
create policy cite_member on citations         for all using (
    is_member(campaign_workspace((select campaign_id from insights i where i.id = insight_id))));
create policy prd_member  on prds              for all using (
    is_member(campaign_workspace((select campaign_id from roadmap_items ri where ri.id = roadmap_item_id))));

-- Tables that carry campaign_id share one policy shape
do $$
declare t text;
begin
    foreach t in array array['segments','personas','resources','themes','insights',
                             'roadmap_items','agent_runs','telemetry_logs']
    loop
        execute format('alter table %I enable row level security', t);
        execute format(
            'create policy %I on %I for all using (is_member(campaign_workspace(campaign_id)))',
            t || '_member', t);
    end loop;
end $$;

-- ---------- Audit logging ----------
create or replace function log_audit_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
    rec jsonb;
    ws uuid;
begin
    if TG_OP = 'DELETE' then rec := to_jsonb(old); else rec := to_jsonb(new); end if;

    if rec ? 'workspace_id' then
        ws := (rec->>'workspace_id')::uuid;
    elsif rec ? 'campaign_id' then
        select workspace_id into ws from campaigns where id = (rec->>'campaign_id')::uuid;
    end if;

    if ws is not null then
        insert into audit_logs (workspace_id, actor, action, target_resource, metadata)
        values (ws, coalesce(current_app_user()::text, 'system_agent'), TG_OP, TG_TABLE_NAME,
                jsonb_build_object('row_id', rec->>'id'));
    end if;
    return null;
exception when foreign_key_violation then
    return null;   -- workspace being deleted by cascade
end;
$$;

create trigger audit_insights   after insert or update or delete on insights
    for each row execute function log_audit_event();
create trigger audit_resources  after insert or update or delete on resources
    for each row execute function log_audit_event();
create trigger audit_roadmap    after insert or update or delete on roadmap_items
    for each row execute function log_audit_event();

-- 15. Rate limits: fixed-window counters per user, shared by every server instance
create table if not exists rate_limits (
    user_id uuid not null,
    bucket text not null,                      -- 'chat', 'ingest', ...
    window_kind text not null check (window_kind in ('minute', 'day')),
    window_start timestamp not null,           -- UTC start of the window
    hits int not null default 0,
    primary key (user_id, bucket, window_kind, window_start)
);
create index if not exists rate_limits_window_idx on rate_limits (window_start);
alter table rate_limits enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'rate_limits' and policyname = 'rate_limits_own') then
        create policy rate_limits_own on rate_limits for all
            using (user_id = current_app_user()) with check (user_id = current_app_user());
    end if;
end $$;
grant select, insert, update, delete on rate_limits to synapsed_app;

-- ---------- Application role ----------
-- Create synapsed_app in the Neon console (Roles) or with
--   create role synapsed_app with login password '<strong password>';
-- It is not the table owner, so RLS applies to it.
grant usage on schema public to synapsed_app;
grant select, insert, update, delete on all tables in schema public to synapsed_app;
grant execute on all functions in schema public to synapsed_app;
alter default privileges in schema public
    grant select, insert, update, delete on tables to synapsed_app;

-- 16. Onboarding profile (for databases created before these columns existed)
alter table workspaces add column if not exists domain text;
alter table workspaces add column if not exists target_audience text;
alter table workspaces add column if not exists owner_role text;

-- 17. Per-workspace Jira connection (Atlassian OAuth 2.0). Tokens are encrypted by the API (Fernet); no endpoint returns them.
create table if not exists jira_connections (
    workspace_id uuid primary key references workspaces(id) on delete cascade,
    cloud_id text,                              -- the Jira site; null until chosen
    site_name text,
    site_url text,
    project_key text,
    project_name text,
    issue_type text,
    access_token text not null,                 -- encrypted
    refresh_token text not null,                -- encrypted; rotates on every refresh
    expires_at timestamptz not null,
    status text not null default 'needs_site' check (status in ('needs_site', 'needs_project', 'connected', 'reconnect')),
    connected_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
alter table jira_connections enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'jira_connections' and policyname = 'jira_member') then
        create policy jira_member on jira_connections for all using (is_member(workspace_id)) with check (is_member(workspace_id));
    end if;
end $$;
grant select, insert, update, delete on jira_connections to synapsed_app;

-- 18. Saved canvases: a Laboratory workflow or an Insights dashboard, kept per campaign and shared by its members.
-- `doc` is validated by the API (app/models/canvas_docs.py) before it is stored; `version` lets two people editing
-- at once find out instead of overwriting each other. Not audited: autosave would flood audit_logs.
create table if not exists canvases (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    kind text not null check (kind in ('workflow', 'dashboard')),
    name text not null check (char_length(name) between 1 and 80),
    doc jsonb not null check (pg_column_size(doc) <= 262144),
    version int not null default 1,
    updated_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (campaign_id, kind, name)
);
create index if not exists canvases_campaign_kind_idx on canvases (campaign_id, kind);
alter table canvases enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'canvases' and policyname = 'canvases_member') then
        create policy canvases_member on canvases for all
            using (is_member(campaign_workspace(campaign_id))) with check (is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on canvases to synapsed_app;

-- 19. Near-duplicate sources. At approval a source is compared with the campaign's other approved sources by the
-- mean of their chunk vectors; a match of 0.95 or more is recorded here so the PM can keep both or reject one.
alter table resources add column if not exists duplicate_of uuid references resources(id) on delete set null;
alter table resources add column if not exists similarity real;

-- 20. Notifications. One shared list per campaign (what changed, what needs a decision), created by the server after
-- an analysis run; `dedupe_key` stops the same change being announced twice. Whether a person has seen them is kept
-- per person as a timestamp in notification_prefs (everything newer than read_until is unread), which also holds
-- their weekly-email choice (off until they turn it on).
create table if not exists notifications (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    kind text not null check (kind in ('anomaly', 'review', 'info')),
    title text not null check (char_length(title) between 1 and 200),
    body text,
    link text,
    dedupe_key text not null,
    created_at timestamptz not null default now(),
    unique (campaign_id, dedupe_key)
);
create index if not exists notifications_campaign_idx on notifications (campaign_id, created_at desc);
alter table notifications enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'notifications' and policyname = 'notifications_member') then
        create policy notifications_member on notifications for all
            using (is_member(campaign_workspace(campaign_id))) with check (is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on notifications to synapsed_app;

create table if not exists notification_prefs (
    user_id uuid primary key,
    weekly_email boolean not null default false,
    read_until timestamptz not null default now()
);
alter table notification_prefs enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'notification_prefs' and policyname = 'notification_prefs_own') then
        create policy notification_prefs_own on notification_prefs for all
            using (user_id = current_app_user()) with check (user_id = current_app_user());
    end if;
end $$;
grant select, insert, update, delete on notification_prefs to synapsed_app;

-- 21. The weekly email. `last_digest_at` stops a second send in the same week. The scheduled call has no signed-in
-- user, so the people to write to come from this one function (security definer: it may read the auth users table,
-- and it returns only those who switched the email on, are verified and have not been sent one in the last 6 days).
alter table notification_prefs add column if not exists last_digest_at timestamptz;
create or replace function digest_recipients() returns table (user_id uuid, email text, name text)
language sql security definer stable set search_path = public, neon_auth as $$
    select p.user_id, u.email, u.name
    from notification_prefs p join neon_auth."user" u on u.id = p.user_id
    where p.weekly_email and u."emailVerified" and not coalesce(u.banned, false)
      and (p.last_digest_at is null or p.last_digest_at < now() - interval '6 days');
$$;
grant execute on function digest_recipients() to synapsed_app;

-- 22. The executive report's written summary, kept against a hash of the facts it was written from, so opening the page
-- again does not call a model until the data changes. One row per campaign.
create table if not exists executive_summaries (
    campaign_id uuid primary key references campaigns(id) on delete cascade,
    input_hash text not null,
    summary text not null,
    created_at timestamptz not null default now()
);
alter table executive_summaries enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'executive_summaries' and policyname = 'executive_summaries_member') then
        create policy executive_summaries_member on executive_summaries for all
            using (is_member(campaign_workspace(campaign_id))) with check (is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on executive_summaries to synapsed_app;

-- 23. Read-only share links for the executive report. Only the SHA-256 of the token is kept (the link itself is shown
-- once). `snapshot` is the report as it was when the link was made: a visitor reads that and never the live tables.
-- Visitors have no account, so opening a link goes through open_share_link() (security definer): it checks the hash,
-- the expiry and revocation, tells the campaign's people once a day that it was opened, and returns the snapshot.
create table if not exists share_links (
    id uuid default gen_random_uuid() primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    created_by uuid not null,
    token_hash text not null unique,
    snapshot jsonb not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    last_opened_at timestamptz
);
create index if not exists share_links_campaign_idx on share_links (campaign_id, created_at desc);
alter table share_links enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'share_links' and policyname = 'share_links_member') then
        create policy share_links_member on share_links for all
            using (is_member(campaign_workspace(campaign_id))) with check (is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on share_links to synapsed_app;

create or replace function open_share_link(hash text)
returns table (snapshot jsonb, created_at timestamptz, expires_at timestamptz, shared_by text)
language plpgsql security definer set search_path = public, neon_auth as $$
declare
    link share_links%rowtype;
begin
    select * into link from share_links l
    where l.token_hash = hash and l.revoked_at is null and l.expires_at > now();
    if not found then
        return;
    end if;
    update share_links l set last_opened_at = now() where l.id = link.id;
    insert into notifications (campaign_id, kind, title, body, link, dedupe_key)
    values (link.campaign_id, 'info', 'Your shared report was opened', 'Someone opened a read-only link to the executive report.',
            '/roadmap/executive-report', 'share:' || link.id || ':' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
    on conflict (campaign_id, dedupe_key) do nothing;
    return query select link.snapshot, link.created_at, link.expires_at,
                        (select nullif(u.name, '') from neon_auth."user" u where u.id = link.created_by);
end $$;
grant execute on function open_share_link(text) to synapsed_app;

-- 24. A person's own Insights Studio arrangement for a campaign. The team's dashboard (canvases) is shared and only
-- owners and PMs change it; this is the one a person saves for themselves and sees first. One row per person and campaign.
create table if not exists dashboard_prefs (
    user_id uuid not null,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    doc jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, campaign_id)
);
alter table dashboard_prefs enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'dashboard_prefs' and policyname = 'dashboard_prefs_own') then
        create policy dashboard_prefs_own on dashboard_prefs for all
            using (user_id = current_app_user() and is_member(campaign_workspace(campaign_id)))
            with check (user_id = current_app_user() and is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on dashboard_prefs to synapsed_app;

-- 25. A share link can now hold the Insights Studio dashboard as well as the executive report. `kind` says which
-- the frozen `snapshot` is. open_share_link() returns it too (so it is dropped and made again: a function cannot
-- change its result columns in place), and the notification says what was opened.
alter table share_links add column if not exists kind text not null default 'report' check (kind in ('report', 'dashboard'));
drop function if exists open_share_link(text);
create or replace function open_share_link(hash text)
returns table (kind text, snapshot jsonb, created_at timestamptz, expires_at timestamptz, shared_by text)
language plpgsql security definer set search_path = public, neon_auth as $$
declare
    link share_links%rowtype;
begin
    select * into link from share_links l
    where l.token_hash = hash and l.revoked_at is null and l.expires_at > now();
    if not found then
        return;
    end if;
    update share_links l set last_opened_at = now() where l.id = link.id;
    insert into notifications (campaign_id, kind, title, body, link, dedupe_key)
    values (link.campaign_id, 'info',
            case link.kind when 'dashboard' then 'Your shared dashboard was opened' else 'Your shared report was opened' end,
            case link.kind when 'dashboard' then 'Someone opened a read-only link to the Insights Studio dashboard.' else 'Someone opened a read-only link to the executive report.' end,
            case link.kind when 'dashboard' then '/roadmap/insights' else '/roadmap/executive-report' end,
            'share:' || link.id || ':' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'))
    on conflict (campaign_id, dedupe_key) do nothing;
    return query select link.kind, link.snapshot, link.created_at, link.expires_at,
                        (select nullif(u.name, '') from neon_auth."user" u where u.id = link.created_by);
end $$;
grant execute on function open_share_link(text) to synapsed_app;

-- 26. Per-workspace Notion connection (a public Notion integration, OAuth). Same shape as jira_connections: the token is
-- encrypted by the API (Fernet) and never returned. Notion tokens do not expire, so there is no refresh token; a revoked
-- one shows up as 'reconnect'. `parent_page_id` is the Notion page new pages are created under. A PRD sent to Notion keeps its link.
create table if not exists notion_connections (
    workspace_id uuid primary key references workspaces(id) on delete cascade,
    notion_workspace_id text,
    workspace_name text,
    bot_id text,
    parent_page_id text,
    parent_page_title text,
    access_token text not null,                 -- encrypted
    status text not null default 'needs_page' check (status in ('needs_page', 'connected', 'reconnect')),
    connected_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
alter table notion_connections enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'notion_connections' and policyname = 'notion_member') then
        create policy notion_member on notion_connections for all using (is_member(workspace_id)) with check (is_member(workspace_id));
    end if;
end $$;
grant select, insert, update, delete on notion_connections to synapsed_app;
alter table prds add column if not exists notion_url text;

-- 27. Saved versions of a canvas, and a personal dashboard arrangement per dashboard.
-- canvas_versions keeps the latest 20 documents of each canvas (the API trims older ones and skips a save whose
-- `doc_hash` equals the latest), so a person can go back after "Start again" or a bad edit, and an imported file
-- starts a canvas at version 1. dashboard_prefs used to hold one arrangement per person and campaign; it now holds one per
-- dashboard. Rows saved before this are moved to the campaign's "Main" dashboard; a row for a campaign that has no
-- saved dashboard keeps a null canvas_id and still applies to "the dashboard the team has not saved yet".
create table if not exists canvas_versions (
    id uuid default gen_random_uuid() primary key,
    canvas_id uuid not null references canvases(id) on delete cascade,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    number int not null,
    label text not null default '' check (char_length(label) <= 80),
    doc jsonb not null check (pg_column_size(doc) <= 262144),
    doc_hash text not null,
    created_by uuid,
    created_at timestamptz not null default now(),
    unique (canvas_id, number)
);
alter table canvas_versions enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'canvas_versions' and policyname = 'canvas_versions_member') then
        create policy canvas_versions_member on canvas_versions for all
            using (is_member(campaign_workspace(campaign_id))) with check (is_member(campaign_workspace(campaign_id)));
    end if;
end $$;
grant select, insert, update, delete on canvas_versions to synapsed_app;

alter table dashboard_prefs add column if not exists canvas_id uuid references canvases(id) on delete cascade;
update dashboard_prefs p set canvas_id = c.id
    from canvases c
    where p.canvas_id is null and c.campaign_id = p.campaign_id and c.kind = 'dashboard' and c.name = 'Main';
alter table dashboard_prefs drop constraint if exists dashboard_prefs_pkey;
create unique index if not exists dashboard_prefs_one
    on dashboard_prefs (user_id, campaign_id, (coalesce(canvas_id, '00000000-0000-0000-0000-000000000000'::uuid)));

-- 28. A member's role is one of four values. It was only a comment before, so nothing stopped a typo from making someone a role the
-- server checks never match.
do $$ begin
    if not exists (select 1 from pg_constraint where conname = 'workspace_members_role_check') then
        alter table workspace_members add constraint workspace_members_role_check check (role in ('owner', 'pm', 'researcher', 'viewer'));
    end if;
end $$;

-- 29. Members and invites. Until now the only way to get a role was create_workspace(), where the creator becomes owner.
-- An owner or PM invites a person by email: a link whose token is shown once (only its SHA-256 is kept) is emailed, and the person joins
-- by opening it signed in with that address. The app role cannot read other people's membership rows or the auth users, so everything
-- that touches them goes through the security-definer functions below, the same way create_workspace() does.
alter table workspace_members add column if not exists created_at timestamptz not null default now();
alter table workspace_members add column if not exists invited_by uuid;

create or replace function is_workspace_manager(ws uuid) returns boolean
language sql security definer stable set search_path = public as $$
    select exists (select 1 from workspace_members where workspace_id = ws and user_id = current_app_user() and role in ('owner', 'pm'));
$$;

create table if not exists workspace_invites (
    id uuid default gen_random_uuid() primary key,
    workspace_id uuid not null references workspaces(id) on delete cascade,
    email text not null check (email = lower(email) and char_length(email) between 3 and 254),
    role text not null check (role in ('pm', 'researcher', 'viewer')),  -- an owner is never made by invite
    token_hash text not null unique,
    invited_by uuid not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    accepted_at timestamptz,
    accepted_by uuid,
    revoked_at timestamptz
);
create unique index if not exists workspace_invites_open on workspace_invites (workspace_id, email) where accepted_at is null and revoked_at is null;
alter table workspace_invites enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'workspace_invites' and policyname = 'workspace_invites_manager') then
        create policy workspace_invites_manager on workspace_invites for all
            using (is_workspace_manager(workspace_id)) with check (is_workspace_manager(workspace_id));
    end if;
end $$;
grant select, insert, update, delete on workspace_invites to synapsed_app;

-- The signed-in person's verified email, lower-cased (null when it is not verified).
create or replace function _caller_email() returns text
language sql security definer stable set search_path = public, neon_auth as $$
    select lower(u.email) from neon_auth."user" u where u.id = current_app_user() and u."emailVerified" is true;
$$;

-- Everyone in a workspace, owner first. Any member may ask.
create or replace function list_members(p_ws uuid)
returns table (member_id uuid, member_name text, member_email text, member_role text, joined_at timestamptz)
language plpgsql security definer stable set search_path = public, neon_auth as $$
begin
    if not is_member(p_ws) then
        raise exception 'not_a_member';
    end if;
    return query
        select m.user_id, coalesce(nullif(u.name, ''), split_part(u.email, '@', 1), 'Unknown'), u.email, m.role, m.created_at
        from workspace_members m left join neon_auth."user" u on u.id = m.user_id
        where m.workspace_id = p_ws
        order by case m.role when 'owner' then 0 when 'pm' then 1 when 'researcher' then 2 else 3 end, m.created_at, u.email;
end $$;

-- Open invites sent to the signed-in person's verified email.
create or replace function my_invites()
returns table (invite_id uuid, invite_workspace uuid, workspace_name text, invite_role text, invited_by_name text, invite_expires timestamptz)
language plpgsql security definer stable set search_path = public, neon_auth as $$
begin
    return query
        select i.id, i.workspace_id, w.name, i.role,
               (select coalesce(nullif(x.name, ''), split_part(x.email, '@', 1)) from neon_auth."user" x where x.id = i.invited_by),
               i.expires_at
        from workspace_invites i join workspaces w on w.id = i.workspace_id
        where i.email = _caller_email() and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
        order by i.created_at desc;
end $$;

-- What an invite link is for, without signing in: which workspace, what role, from whom. The token is the secret; the email is not shown.
create or replace function invite_preview(p_token_hash text)
returns table (workspace_name text, invite_role text, invited_by_name text, invite_expires timestamptz, invite_state text)
language plpgsql security definer stable set search_path = public, neon_auth as $$
begin
    return query
        select w.name, i.role,
               (select coalesce(nullif(x.name, ''), split_part(x.email, '@', 1)) from neon_auth."user" x where x.id = i.invited_by),
               i.expires_at,
               case when i.revoked_at is not null then 'revoked' when i.accepted_at is not null then 'used'
                    when i.expires_at <= now() then 'expired' else 'open' end
        from workspace_invites i join workspaces w on w.id = i.workspace_id
        where i.token_hash = p_token_hash;
end $$;

create or replace function _accept_invite(p_invite uuid)
returns table (joined_workspace uuid, joined_role text)
language plpgsql security definer set search_path = public, neon_auth as $$
declare
    inv workspace_invites%rowtype;
    me uuid := current_app_user();
    mail text := _caller_email();
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select * into inv from workspace_invites where id = p_invite for update;
    if not found then raise exception 'invite_not_found'; end if;
    if inv.revoked_at is not null then raise exception 'invite_revoked'; end if;
    if inv.accepted_at is not null then raise exception 'invite_used'; end if;
    if inv.expires_at <= now() then raise exception 'invite_expired'; end if;
    if mail is null or mail <> inv.email then raise exception 'invite_wrong_email'; end if;
    insert into workspace_members (workspace_id, user_id, role, invited_by) values (inv.workspace_id, me, inv.role, inv.invited_by)
        on conflict (workspace_id, user_id) do nothing;  -- already a member: keep the role they have
    update workspace_invites set accepted_at = now(), accepted_by = me where id = inv.id;
    return query select inv.workspace_id, (select m.role from workspace_members m where m.workspace_id = inv.workspace_id and m.user_id = me);
end $$;

create or replace function accept_invite(p_token_hash text)
returns table (joined_workspace uuid, joined_role text)
language plpgsql security definer set search_path = public, neon_auth as $$
declare found_id uuid;
begin
    select id into found_id from workspace_invites where token_hash = p_token_hash;
    if found_id is null then raise exception 'invite_not_found'; end if;
    return query select * from _accept_invite(found_id);
end $$;

create or replace function accept_invite_by_id(p_invite uuid)
returns table (joined_workspace uuid, joined_role text)
language plpgsql security definer set search_path = public, neon_auth as $$
begin
    return query select * from _accept_invite(p_invite);
end $$;

-- An owner or PM changes a role. Only an owner may change an owner or make one, and a workspace keeps at least one owner.
create or replace function set_member_role(p_ws uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
    me uuid := current_app_user();
    my_role text;
    their_role text;
    owners int;
begin
    if p_role not in ('owner', 'pm', 'researcher', 'viewer') then raise exception 'bad_role'; end if;
    select role into my_role from workspace_members where workspace_id = p_ws and user_id = me;
    if my_role is null then raise exception 'not_a_member'; end if;
    if my_role not in ('owner', 'pm') then raise exception 'not_allowed'; end if;
    select role into their_role from workspace_members where workspace_id = p_ws and user_id = p_user for update;
    if their_role is null then raise exception 'member_not_found'; end if;
    if (their_role = 'owner' or p_role = 'owner') and my_role <> 'owner' then raise exception 'owner_only'; end if;
    if their_role = 'owner' and p_role <> 'owner' then
        select count(*) into owners from workspace_members where workspace_id = p_ws and role = 'owner';
        if owners <= 1 then raise exception 'last_owner'; end if;
    end if;
    update workspace_members set role = p_role where workspace_id = p_ws and user_id = p_user;
end $$;

-- An owner or PM removes someone; anyone may remove themselves (leave). Only an owner removes an owner, and the last owner cannot go.
create or replace function remove_member(p_ws uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
    me uuid := current_app_user();
    my_role text;
    their_role text;
    owners int;
begin
    select role into my_role from workspace_members where workspace_id = p_ws and user_id = me;
    if my_role is null then raise exception 'not_a_member'; end if;
    if p_user <> me and my_role not in ('owner', 'pm') then raise exception 'not_allowed'; end if;
    select role into their_role from workspace_members where workspace_id = p_ws and user_id = p_user for update;
    if their_role is null then raise exception 'member_not_found'; end if;
    if their_role = 'owner' and p_user <> me and my_role <> 'owner' then raise exception 'owner_only'; end if;
    if their_role = 'owner' then
        select count(*) into owners from workspace_members where workspace_id = p_ws and role = 'owner';
        if owners <= 1 then raise exception 'last_owner'; end if;
    end if;
    delete from workspace_members where workspace_id = p_ws and user_id = p_user;
end $$;

grant execute on function is_workspace_manager(uuid), list_members(uuid), my_invites(), invite_preview(text), accept_invite(text),
    accept_invite_by_id(uuid), set_member_role(uuid, uuid, text), remove_member(uuid, uuid) to synapsed_app;

-- 30. Clear all notifications. The list is shared by the workspace, so clearing is per person, like reading: everything
-- created before `cleared_until` is hidden from that person only. A notification made later shows again.
alter table notification_prefs add column if not exists cleared_until timestamptz;

-- 31. Keyword search that reads only the campaign's own passages. The text-search data for a passage and for a source
-- title is now stored (it was rebuilt for every passage on every search, across all campaigns), and the passages table
-- gets the index on its source it was missing, so a search starts from the campaign's sources and reaches their
-- passages directly. Measured on 20,000 passages: a 10,000-source campaign went from ~440 ms to ~25 ms and a
-- 40-source campaign stayed under 1 ms. A GIN index was tried and not used by this query, so there is none.
alter table resource_chunks add column if not exists search_tsv tsvector generated always as (to_tsvector('simple', content)) stored;
alter table resources add column if not exists title_tsv tsvector generated always as (to_tsvector('simple', title)) stored;
create index if not exists resource_chunks_resource_idx on resource_chunks (resource_id);

-- 32. When the customer said it. A pain point quoted from a dated spreadsheet row carries that row's date; any other
-- carries the time it was found, as before. The forecast, the weekly trend and "changed lately" count by it, so an
-- export of a year of tickets spreads over that year instead of landing in the week it was uploaded.
alter table insights add column if not exists occurred_at timestamptz;
update insights set occurred_at = created_at where occurred_at is null;
alter table insights alter column occurred_at set default timezone('utc', now());
alter table insights alter column occurred_at set not null;

-- 33. Bring your own model (issue #306). A workspace can send all of its AI work (chat, analysis, embeddings, and
-- optionally images and audio) to its own OpenAI-compatible endpoint; while `enabled`, nothing from it goes to the
-- shared providers. The key is encrypted like the Jira and Notion tokens and is never sent back to the browser.
-- `embedded_with` names the model the workspace's stored vectors came from; when the model in use differs, a re-embed
-- runs in time-boxed steps (`reembed_*`), and chat search and analysis wait for it, because vectors from two
-- models cannot be compared.
create table if not exists workspace_models (
    workspace_id uuid primary key references workspaces(id) on delete cascade,
    enabled boolean not null default false,
    base_url text check (base_url is null or base_url ~ '^https://'),
    api_key text,                               -- encrypted
    chat_model text,
    embed_model text,
    embed_dimensions boolean not null default false,  -- send dimensions=768 with each embedding request
    vision boolean not null default false,
    transcribe_model text,
    json_mode boolean not null default false,
    version int not null default 1,
    test_report jsonb,
    tested_at timestamptz,
    embedded_with text not null default 'shared',
    reembed_state text not null default 'idle' check (reembed_state in ('idle', 'running', 'failed')),
    reembed_cursor jsonb,
    reembed_done int not null default 0,
    reembed_total int not null default 0,
    reembed_error text,
    updated_by uuid,
    updated_at timestamptz not null default now(),
    check (not enabled or (base_url is not null and api_key is not null and chat_model is not null and embed_model is not null))
);
alter table workspace_models enable row level security;
do $$ begin
    if not exists (select 1 from pg_policies where tablename = 'workspace_models' and policyname = 'workspace_models_member') then
        create policy workspace_models_member on workspace_models for all using (is_member(workspace_id)) with check (is_member(workspace_id));
    end if;
end $$;
grant select, insert, update, delete on workspace_models to synapsed_app;

-- 34. A re-embed step holds the row for a short lease, so two browsers (any member may move a re-embed along, #341)
-- never run a step at the same time. A step that dies part way lets it lapse.
alter table workspace_models add column if not exists reembed_lease_until timestamptz;
