-- NEXORA AI Automation: provider-neutral inbox, webhook idempotency, consent, calls, and audit trail.
-- Apply through the Supabase migration workflow. Tables intentionally have RLS enabled
-- without client-facing policies: access is server-side only until reviewed admin policies exist.

create table if not exists public.ai_automation_conversations (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in (
    'website', 'facebook_messenger', 'facebook_comments',
    'instagram_dm', 'instagram_comments', 'whatsapp',
    'linkedin_messages', 'linkedin_comments', 'phone'
  )),
  external_conversation_id text not null,
  external_customer_id text,
  customer_name text,
  customer_phone text,
  language text not null default 'bn' check (language in ('bn', 'en', 'bn-en', 'unknown')),
  status text not null default 'open' check (status in ('open', 'pending', 'closed')),
  ai_enabled boolean not null default true,
  assigned_admin_id uuid,
  last_message_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel, external_conversation_id)
);

create index if not exists ai_automation_conversations_updated_idx
  on public.ai_automation_conversations(updated_at desc);
create index if not exists ai_automation_conversations_customer_phone_idx
  on public.ai_automation_conversations(customer_phone)
  where customer_phone is not null;
create index if not exists ai_automation_conversations_channel_status_idx
  on public.ai_automation_conversations(channel, status);

create table if not exists public.ai_automation_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_automation_conversations(id) on delete cascade,
  provider_message_id text,
  direction text not null check (direction in ('inbound', 'outbound', 'internal')),
  sender_type text not null check (sender_type in ('customer', 'ai', 'admin', 'system', 'provider')),
  content text,
  content_type text not null default 'text' check (content_type in ('text', 'image', 'audio', 'video', 'file', 'location', 'interactive', 'other')),
  delivery_status text not null default 'received' check (delivery_status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed', 'undeliverable')),
  language text check (language in ('bn', 'en', 'bn-en', 'unknown')),
  provider_timestamp timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists ai_automation_messages_provider_id_uidx
  on public.ai_automation_messages(provider_message_id)
  where provider_message_id is not null;
create index if not exists ai_automation_messages_conversation_created_idx
  on public.ai_automation_messages(conversation_id, created_at desc);

create table if not exists public.ai_automation_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text not null,
  signature_verified boolean not null default false,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processing', 'processed', 'retry', 'failed', 'ignored')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  last_error text,
  payload jsonb not null default '{}'::jsonb,
  unique (provider, event_id)
);

create index if not exists ai_automation_events_status_received_idx
  on public.ai_automation_events(processing_status, received_at);

create table if not exists public.ai_automation_consents (
  id uuid primary key default gen_random_uuid(),
  customer_phone text,
  external_customer_id text,
  channel text not null check (channel in (
    'website', 'facebook_messenger', 'instagram_dm', 'whatsapp',
    'linkedin_messages', 'phone'
  )),
  purpose text not null check (purpose in (
    'customer_support', 'order_verification_call', 'call_recording',
    'call_transcription', 'marketing', 'whatsapp_call_permission', 'messenger_call_permission'
  )),
  consent_status text not null check (consent_status in ('granted', 'denied', 'withdrawn')),
  consent_text_version text,
  captured_at timestamptz not null default now(),
  source text not null,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_automation_consents_customer_purpose_idx
  on public.ai_automation_consents(customer_phone, purpose, captured_at desc)
  where customer_phone is not null;

create table if not exists public.ai_automation_call_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid,
  customer_phone text not null,
  channel text not null check (channel in ('phone', 'whatsapp_call', 'messenger_call')),
  provider text not null,
  provider_call_id text unique,
  consent_id uuid references public.ai_automation_consents(id) on delete set null,
  call_status text not null default 'queued'
    check (call_status in ('queued', 'initiated', 'ringing', 'answered', 'completed', 'busy', 'no_answer', 'failed', 'cancelled')),
  outcome text check (outcome in ('confirmed', 'declined', 'needs_human', 'unreachable', 'unclear')),
  language text check (language in ('bn', 'en', 'bn-en', 'unknown')),
  ai_disclosure_played_at timestamptz,
  recording_reference text,
  transcript text,
  summary text,
  attempt_number integer not null default 1 check (attempt_number > 0),
  started_at timestamptz,
  ended_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_automation_call_logs_order_created_idx
  on public.ai_automation_call_logs(order_id, created_at desc)
  where order_id is not null;
create index if not exists ai_automation_call_logs_phone_created_idx
  on public.ai_automation_call_logs(customer_phone, created_at desc);

create table if not exists public.ai_automation_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_type text not null check (actor_type in ('admin', 'ai', 'system', 'provider')),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  reason text,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_automation_audit_logs_entity_idx
  on public.ai_automation_audit_logs(entity_type, entity_id, created_at desc);
create index if not exists ai_automation_audit_logs_created_idx
  on public.ai_automation_audit_logs(created_at desc);

alter table public.ai_automation_conversations enable row level security;
alter table public.ai_automation_messages enable row level security;
alter table public.ai_automation_events enable row level security;
alter table public.ai_automation_consents enable row level security;
alter table public.ai_automation_call_logs enable row level security;
alter table public.ai_automation_audit_logs enable row level security;

comment on table public.ai_automation_conversations is 'Provider-neutral NEXORA customer conversations; server-side access only by default.';
comment on table public.ai_automation_messages is 'Normalized inbound, outbound, and internal conversation messages.';
comment on table public.ai_automation_events is 'Webhook event inbox with provider-scoped idempotency key.';
comment on table public.ai_automation_consents is 'Purpose-specific customer consent and withdrawal evidence.';
comment on table public.ai_automation_call_logs is 'Outbound/inbound AI call lifecycle and verification outcome audit.';
comment on table public.ai_automation_audit_logs is 'Append-only application audit trail for AI automation actions.';
