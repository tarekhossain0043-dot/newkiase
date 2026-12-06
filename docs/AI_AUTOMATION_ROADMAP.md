# NEXORA AI Automation Roadmap

**Scope:** Single business (NEXORA)
**Languages:** Bangla and English (bn-en), with mixed-language conversations supported
**Voice channels requested:** PSTN/mobile phone, WhatsApp calling, and Messenger calling
**Implementation branch:** `feature/ai-automation-foundation`

## Current baseline (verified from the repository)

- Next.js 15 / React 19 / TypeScript application with Supabase.
- Website AI endpoint: `POST /api/customer-support/chat`.
- Facebook Messenger webhook: `GET/POST /api/webhooks/messenger`, including HMAC signature verification and human takeover.
- Admin order read/update API: `GET/PATCH /api/admin/orders`.
- Admin Messenger conversation management exists.
- Instagram, LinkedIn, WhatsApp messaging, social comment moderation/replies, telephony, and automated order-verification calling are not yet implemented as complete integrations.

## Target architecture

1. **Channel adapters** receive and send provider-specific events. Each adapter normalizes events into a common internal event format.
2. **Webhook ingress** verifies provider signatures/tokens, validates payloads, deduplicates events, persists them, and acknowledges quickly.
3. **Conversation service** stores channel identity, customer identity, message history, consent, AI/human ownership, and delivery state.
4. **AI orchestration** uses the existing NEXORA product/policy-aware assistant with Bangla/English language detection, bounded context, safe tool access, and human escalation.
5. **Order verification service** creates an auditable verification task after checkout, applies transparent risk signals, and only marks an order confirmed after explicit customer confirmation or admin action.
6. **Admin workspace** unifies inbox, comments, order verification queue, call attempts, consent, transcripts/summaries, and channel connection health.
7. **Background jobs** handle retries, rate limits, scheduled calls, timeouts, and dead-letter review. Webhook handlers must not depend on long-running model or call tasks.

## Delivery phases

### Phase 0 — Foundation and data model
- [x] Record scope, language, channel targets, current repository baseline, and implementation phases.
- [x] Define normalized channel/event/conversation types and database migrations (migration authored; Supabase application pending).
- [x] Add idempotency, delivery-attempt status, audit log, and purpose-specific consent records (schema authored; provider connection status remains pending).
- [x] Add server-side environment validation and admin-only safe diagnostics (reports missing variable names; never returns secret values).

### Phase 1 — Unified inbox foundation
- [x] Add server-side shared event ingestion, provider-scoped deduplication, guarded worker claims, and retry/failure state transitions (implementation committed; Supabase migration application and runtime verification pending).
- [x] Build provider-neutral conversation/message persistence and admin APIs (admin-only list, update/assignment, and message-history endpoints; migration application pending).
- [x] Integrate existing Messenger webhook with the shared event pipeline behind a feature flag; preserve signature verification and human takeover (live activation pending migration and sandbox validation).
- [x] Add human takeover, AI pause/resume, retry state, and message delivery status consistently for the Messenger adapter (other channels pending).
- [x] Add admin inbox UI with channel filters, message history, AI pause/resume, status changes, and admin self-assignment (normalized data population pending).

### Phase 2 — Social and messaging channels
- [x] Facebook Page and Instagram comment ingestion into normalized inbox (public/private automated replies remain disabled pending app permissions and policy review).
- [x] Instagram comment and Direct Message inbound webhook ingestion (outbound messaging remains pending account, permissions, and messaging-window validation).
- [x] WhatsApp Business inbound message and delivery-status webhook ingestion (outbound messages/templates pending account, policy, and consent verification).
- [x] LinkedIn Organization Social Action COMMENT notification ingestion using official webhook challenge/signature validation (approved app use case, rw_organization_admin subscription, and public-post restrictions remain prerequisites; no member-DM automation).
- [ ] Add provider-specific setup guides and webhook test fixtures.

### Phase 3 — Voice channel adapters
- [x] Add consent-gated Twilio PSTN outbound verification adapter with status callbacks and Bangladesh call-window guard (account geo permissions, verified caller ID, billing, and live tests remain pending).
- [ ] WhatsApp Business Calling API (permission/eligibility model scaffolded; request template, call signaling, and account validation pending).
- [ ] Messenger API Calling (signed permission-reply ingestion scaffolded; Page call settings validation and call signaling pending).
- [ ] Real-time speech pipeline: Bangla/English ASR, turn-taking, TTS, interruption handling, call status webhooks, and human transfer.
- [ ] Disclose AI identity and obtain/record required consent before recording or transcription.

### Phase 4 — AI order verification
- [x] Add optional checkout call-consent capture, latest-consent checks, WhatsApp STOP opt-out, and consent-gated verification call queue (actual call initiation pending approved provider/region adapter).
- [ ] Ask customer to confirm order intent, items/quantity, delivery area/address, and payment/delivery expectations.
- [ ] Record explicit outcomes: confirmed, customer-declined, unreachable, needs-human-review.
- [ ] Use risk signals only for prioritization; do not claim that AI can prove an order is fake.
- [ ] Apply configurable call windows, attempt limits, opt-out handling, and human review.
- [ ] Keep order status changes auditable and require explicit confirmation before marking confirmed.

### Phase 5 — Hardening and release
- [x] Add focused unit tests for Bangladesh phone normalization, E.164 conversion, Dhaka call-window boundaries, and opt-out keywords (4/4 passed in CI).
- [ ] Integration tests for signatures, replay/idempotency, retries, permissions, handoff, and order state transitions.
- [x] GitHub Actions dependency install, ESLint, TypeScript, and Next.js production build (passed on feature branch; dedicated automated test suite remains pending).
- [ ] Rate-limit handling, monitoring, alerting, retention controls, and operational runbooks.
- [ ] End-to-end tests in provider sandbox/test accounts.
- [ ] Production rollout only after credentials, business verification, app review, subscriptions, and legal/policy checks are complete.

## Provider constraints and implementation notes

- Meta webhook callbacks must use HTTPS and validate the `X-Hub-Signature-256` signature where applicable. Persist events and deduplicate retries.
- Messenger and Instagram outbound messaging are subject to recipient-initiated conversation rules and messaging windows; do not send unsolicited promotional messages.
- WhatsApp Cloud API supports business messaging and calling capabilities, but calling requires separate account/API eligibility and setup.
- LinkedIn API access is permission-scoped and restricted. Do not promise comment/message automation until the app has the required approved products and organization access.
- Voice calling is not one generic API: PSTN, WhatsApp Calling, and Messenger Calling require separate adapters and provider configuration.
- Do not store provider secrets in source control or expose them through `NEXT_PUBLIC_*` variables.

## Planned environment configuration (names only)

Existing:
- `META_VERIFY_TOKEN`
- `META_APP_SECRET`
- `META_PAGE_ACCESS_TOKEN`
- `OPENAI_API_KEY` (existing Gemini-compatible AI key variable)
- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

To be introduced only with the corresponding adapter:
- `META_GRAPH_API_VERSION`
- `META_INSTAGRAM_ACCOUNT_ID` (if required by the selected Instagram login path)
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_BUSINESS_ACCOUNT_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_VERIFY_TOKEN`
- `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, and approved organization identifiers
- `TELEPHONY_PROVIDER` and provider-specific server-side credentials
- Voice/ASR/TTS provider credentials as selected

## Acceptance criteria

- Every inbound event is authenticated where supported, deduplicated, persisted, and traceable.
- A human can take over any conversation; AI never replies while human ownership is active.
- AI responses use current NEXORA catalog/policy context and support Bangla, English, and mixed input.
- Provider failures are visible and retryable without duplicate customer messages.
- No outbound call is made without configured consent/policy eligibility; opt-outs are respected.
- An order is not marked confirmed based solely on an AI risk score or ambiguous speech.
- Secrets remain server-side; admin endpoints require authenticated admin access.

## Progress log

### 2026-12-06
- Confirmed the selected single-business, bn-en, all-three-voice-channels scope.
- Inspected the existing Messenger webhook, AI endpoint documentation, admin orders API, package scripts, and environment example.
- Created this roadmap on the dedicated feature branch. No provider credentials were added and no live customer messaging/calling was enabled.


## Step 1 implementation note — 2026-12-06

Added `supabase/migrations/202612060001_ai_automation_foundation.sql` with six additive tables: conversations, messages, webhook events, consent records, call logs, and audit logs. RLS is enabled on all six tables with no browser-facing policies, so these records remain server-side by default. The migration is committed to the feature branch but has **not** been applied to the live Supabase project. See `docs/AI_AUTOMATION_SKILL.md` and `AI_AUTOMATION_PROGRESS.txt` for implementation rules and validation status.
