# NEXORA AI Automation — Project Implementation Skill

This guide is the project-specific engineering playbook for implementing NEXORA's single-business AI automation. It is repository documentation, not a change to the underlying AI model.

## Fixed product decisions
- Business scope: NEXORA only.
- Languages: Bangla and English; accept mixed Bangla-English input.
- Target channels: Facebook Page comments and Messenger, Instagram comments and DMs, LinkedIn interactions where approved APIs permit, WhatsApp messages/calls, Messenger calls, and ordinary phone calls.
- Order verification must collect explicit customer intent. An AI risk score is never proof that an order is fake or real.

## Mandatory workflow for every step
1. Inspect the current branch and relevant implementation before editing.
2. Work on `feature/ai-automation-foundation`; do not push directly to `main`.
3. Implement exactly one bounded step at a time.
4. Update this guide when a reusable implementation rule or architecture decision is learned.
5. Update `AI_AUTOMATION_PROGRESS.txt` with completed work, pending work, test status, and next step.
6. Update the roadmap checkboxes only when the stated completion criteria are met.
7. Validate with the available build, lint, typecheck, migration review, and/or focused tests. Clearly record any validation that could not be run.
8. Commit each completed step to the feature branch. Do not claim deployment, provider activation, migration application, or end-to-end success without evidence.
9. Keep credentials server-side. Never commit real tokens or expose them via `NEXT_PUBLIC_*`.
10. Before production activation, require provider permissions, business/account eligibility, consent and policy review, and sandbox testing.

## Architecture rules
- Normalize provider events into a provider-neutral event model.
- Verify provider signatures/tokens before accepting webhook events.
- Use provider-scoped event IDs for idempotency; webhook retries must not create duplicate messages or calls.
- Persist the event and acknowledge webhooks quickly; use background processing for model calls, outbound messages, and telephony.
- Fail closed: if signature verification, consent eligibility, or AI/human ownership state cannot be checked, do not send an automated response or initiate a call.
- Human takeover must pause AI replies until explicitly resumed by an authorized admin.
- Keep channel-specific policy/window checks inside each provider adapter.
- Record delivery attempts, errors, call outcomes, consent evidence, and material AI/admin state changes.
- Minimize personal data in provider payload metadata and define retention before production.
- RLS must be enabled for private automation tables. Add explicit, reviewed access policies before exposing data to browser clients; otherwise use trusted server-side access only.

## Database foundation rules
- Use additive, timestamped Supabase migrations; do not rewrite applied migrations.
- Use check constraints for finite channel/status/direction values.
- Use foreign keys for internal relations and indexes for conversation timelines, event processing, customer lookup, and audit history.
- Use unique provider identifiers for deduplication, allowing null where the provider does not supply an ID.
- Store consent by purpose; customer-support consent does not imply call recording or marketing consent.
- Never mark an order confirmed based only on an AI confidence/risk score.

## Current implementation notes
- Existing Messenger webhook and Messenger-specific handoff tables remain in place during the transition.
- The new normalized automation schema is additive. Provider adapters and migration application are separate steps.


## Shared event ingestion implementation
- Use `lib/ai-automation/events.ts` as the server-only provider-neutral persistence boundary.
- Verify provider signatures/tokens in the adapter before calling `ingestAutomationEvent`; its `signatureVerified` flag must never be set from untrusted request data.
- Require provider-scoped event IDs and rely on the database unique constraint `(provider, event_id)` for concurrent-safe deduplication.
- Reject unsupported providers, empty/oversized identifiers, non-object payloads, unverified events, and payloads larger than 64 KB.
- Persist before acknowledging a webhook. A duplicate returns the existing event and must not trigger another customer-visible action.
- Workers must claim events using `claimAutomationEvent`, then finish with `completeAutomationEvent` or `failAutomationEvent`. Only a processing event may transition to a terminal/retry state.
- Keep webhook ingress short. Do not run LLM generation, send messages, or place calls inside the ingress persistence function.
- The event service depends on migration `202612060001_ai_automation_foundation.sql`; it is not production-ready until that migration is applied and exercised against Supabase.
- Store only the minimum provider payload required for replay/debugging; redact secrets and unnecessary personal data in provider adapters before ingestion.


## Messenger webhook integration rules
- Keep Meta HMAC verification ahead of all parsing and persistence.
- The normalized Messenger event pipeline is gated by `AI_AUTOMATION_EVENT_PIPELINE_ENABLED=true`; leave it disabled until the database migration is applied and verified.
- Use Meta's `message.mid` as the provider event ID. If it is missing while the pipeline is enabled, fail closed and do not send an AI reply; do not invent a timestamp-based idempotency key.
- Human Business Suite echoes must pause AI ownership regardless of the pipeline feature flag.
- Store a minimized event payload, not the entire raw webhook body or access tokens.
- Mark non-actionable echoes and human-owned conversations as ignored; mark successful AI responses processed; mark transient AI/Graph API failures retryable.
- A webhook retry must encounter the existing provider/event key and must not send a second AI response.
- Verify the pipeline in a Meta test page before enabling it for live traffic. The legacy path remains the default while the feature flag is unset.


## Environment diagnostics
- Keep feature flags and provider credentials server-side; do not prefix them with `NEXT_PUBLIC_`.
- Use `lib/ai-automation/config.ts` for readiness checks. It may return only enabled/configured booleans and missing variable names, never values.
- Expose configuration diagnostics only behind `requireAdmin()` and disable caching.
- The normalized event pipeline is opt-in and defaults off. Enable it only after the migration is applied and a signed Meta sandbox event is verified end to end.


## Admin inbox API rules
- Protect every unified inbox endpoint with the existing `requireAdmin()` server-side authorization helper.
- Use the service-role client only after admin authorization; never expose service credentials to browser code.
- Bound page sizes and validate channel/status filters and UUID route parameters.
- Keep conversation status and AI ownership separate. Human takeover is represented by `ai_enabled=false`; assignment is an independent admin field.
- Write an audit event for admin conversation state changes. Audit write failures must be logged and surfaced for operational monitoring.
- Return only the fields required by the inbox UI and set private no-store cache headers.


## Admin inbox UI rules
- Keep the unified inbox under the existing `/admin` middleware protection and call only admin-protected APIs.
- Keep provider connection readiness visible without exposing credential values.
- Provide channel/status filters, a conversation list, message history, and explicit AI pause/resume and assignment controls.
- Clearly show that an empty normalized inbox may mean the migration/adapters are not active; do not imply external channels are connected just because the UI exists.
- Keep mobile layout usable by stacking the conversation list and thread on narrow screens.


## Normalized Messenger history rules
- Once the shared event pipeline is enabled, upsert a normalized conversation using `(channel, external_conversation_id)` without overwriting admin-controlled `ai_enabled` or closed/pending status.
- Persist inbound customer messages and human Business Suite echoes with the provider's stable message ID; treat a duplicate provider message ID as already recorded.
- Persist AI outbound messages only after the provider confirms a successful send. Mark the event processed immediately after successful send before non-critical history bookkeeping, so a logging failure cannot cause a duplicate customer reply on webhook retry.
- If a provider send fails before success is confirmed, mark the event retryable. Never automatically retry after a successful send whose subsequent audit/history bookkeeping failed; surface that case for reconciliation.
- Replayed events already in processing/processed/ignored/failed states must not trigger another customer-visible action. Retryable/received records may be claimed again.


## Meta comment ingestion rules
- Use a dedicated signed webhook route for Page feed comments and Instagram comment notifications.
- Verify `X-Hub-Signature-256` before parsing or persisting any callback.
- Ingest only comment-create events; do not treat edits/deletions as new customer comments.
- Store a minimized normalized comment record and provider-scoped event ID; do not store full raw webhook payloads.
- Keep comment ingestion disabled by default with `AI_AUTOMATION_META_COMMENTS_ENABLED=false` until Meta app subscriptions, permissions, account eligibility, migration, and sandbox callbacks are verified.
- Do not auto-publish public comment replies from this ingestion route. Add a separate moderated outbound action only after required Page/Instagram permissions and platform policy checks are confirmed.


## WhatsApp Business webhook rules
- Verify the Meta HMAC signature and WhatsApp webhook verification token before accepting callbacks.
- Ingest only the `whatsapp_business_account` object and the `messages` field; normalize message IDs, sender phone, timestamp, content type, and optional contact name.
- Record delivery status callbacks idempotently and update the normalized message delivery state.
- Keep media binary downloads out of webhook ingress; store content type and fetch media later through a separately authorized worker.
- Keep inbound processing disabled by default with `AI_AUTOMATION_WHATSAPP_ENABLED=false` until WABA/phone number setup, permissions, approved webhook subscriptions, migration, and sandbox tests are complete.
- Do not send WhatsApp replies from the inbound webhook. Outbound messaging requires a separate adapter that enforces the customer-service window, approved templates where required, opt-outs, and consent/policy.


## Instagram Direct webhook rules
- Use the Instagram webhook object and messaging event array; verify the shared Meta app HMAC signature before parsing.
- Use the provider message ID as the event/message idempotency key and persist only bounded text/content-type metadata.
- Keep DM ingestion disabled by default with `AI_AUTOMATION_INSTAGRAM_DM_ENABLED=false` until the Instagram Professional account, connected Page, messaging product, approved permissions, webhook subscriptions, migration, and sandbox tests are confirmed.
- Do not send DM replies from the inbound webhook. A future outbound adapter must enforce the Instagram messaging window, recipient interaction rules, and human handoff.


## LinkedIn organization notification rules
- Support only the Organization Social Action Notifications API when the LinkedIn app has an approved webhook use case and the required Community Management API access.
- Validate webhook ownership with the `challengeCode` GET flow using HMAC-SHA256 and the app client secret; validate POST callbacks using `X-LI-Signature` over the exact raw body prefixed with `hmacsha256=`.
- Deduplicate by LinkedIn `notificationId` plus subscriber identity.
- Subscribe only a member with the required `rw_organization_admin` permission and current administrator role for the organization.
- Only public-post social action notifications are delivered by this API. Do not assume LinkedIn supports general personal DMs or all comments.
- Keep the webhook disabled until app use-case approval, webhook registration/validation, member subscription, organization role, token, and sandbox delivery are verified.
- Do not auto-reply to comments in the notification webhook. Retrieve details through approved APIs and add a separate policy-checked outbound action later.


## Outbound customer-support reply rules
- Keep outbound channel senders in `lib/ai-automation/outbound.ts`; do not send messages from webhook ingress.
- Before sending, load the conversation server-side and require the expected channel, AI enabled, non-closed status, customer identity, and a fresh customer message within the 24-hour service window.
- Require the channel's server-side access token and account/phone-number ID. Require an explicitly configured supported Meta Graph API version; do not silently guess a version.
- Never use these customer-support senders for marketing or unsolicited outbound contact. Template sends, opt-outs, and promotional messaging require separate reviewed workflows.
- After provider acceptance, record the outbound message. If history persistence fails after provider acceptance, log for reconciliation and do not retry the provider send automatically.
- Keep comment replies separate from DM senders; public/private comment reply permissions and platform policies require separate moderation and authorization checks.


## Background AI worker rules
- Webhook routes should authenticate, persist, queue, and acknowledge; they must not call the model or send customer replies.
- Invoke `POST /api/internal/ai-automation/worker` from a trusted scheduler using `Authorization: Bearer <AI_AUTOMATION_WORKER_SECRET>`; never expose the secret to browser code.
- The worker may process only claimed `message.received` and `direct_message.received` events from supported messaging channels. It must skip media-only events until transcription/vision support exists.
- Before generation/sending, confirm the normalized conversation exists, AI is enabled, status is not closed, and the message is within the channel's allowed response window.
- Keep the batch size bounded; failures become retryable. If a provider has accepted a reply, do not retry the send automatically if later bookkeeping fails.
- This worker is not scheduled automatically by the repository. Configure a trusted scheduler/cron after deployment and protect it with the worker secret.


## Consent and order-verification call rules
- Capture order-verification call consent as an optional, explicit checkout choice; store it as purpose `order_verification_call` with the consent text version, source, timestamp, phone, and order ID evidence.
- A customer-support or checkout consent must not imply permission for call recording, transcription, or marketing.
- Check the latest consent record before every call. A later denied/withdrawn record overrides an earlier grant.
- Honor clear WhatsApp opt-out keywords by recording withdrawal for order-verification calls, recording, transcription, and marketing, and pausing AI replies for that conversation.
- Queue a call task only after an explicit call-consent grant; enforce attempt limits and a Bangladesh-local contact window in the actual call worker.
- No provider call is made by the queue service. Do not initiate calls until a provider is selected, Bangladesh outbound calling and caller ID are verified, required notices/consents are captured, and an approved voice adapter is implemented.
- Recording and transcription remain disabled unless their separate purpose-specific consent is granted.


## Twilio PSTN adapter rules
- Twilio outbound call creation must use E.164 destination numbers and a Twilio number or verified outgoing caller ID.
- Before each call, re-check the latest order-verification consent and require the consent ID to match the queued task.
- Enforce the Asia/Dhaka calling window (09:00–20:00) and a maximum of three attempts per order.
- Lock a queued call task before calling the provider so a worker crash cannot automatically place a duplicate call.
- Validate Twilio webhook signatures for TwiML and status callbacks; never trust CallSid or query parameters without a valid signature.
- Announce that the caller is an automated NEXORA AI assistant. Do not record calls or persist speech transcripts without their separate purpose-specific consent.
- The current PSTN flow is a bilingual keypad-based verification IVR, not a free-form conversational voice agent. Do not describe it as full-duplex speech AI; that requires a separately tested Bangla/English STT/TTS streaming pipeline.
- Twilio Bangladesh outbound calling, account geo permissions, verified caller ID, and billing must be confirmed in the user's Twilio account before enabling the voice feature flag.


## Admin voice queue rules
- Expose call logs only through admin-protected APIs and display only operational fields needed for review.
- Admin cancellation is allowed only while a call is still queued; an active provider call requires a separate authenticated provider hangup action.
- Keep queued/initiated/answered/completed/failed/no-answer outcomes distinct. Never mark an order confirmed solely because the call connected.
- The current Twilio PSTN integration uses keypad responses and is not a full conversational AI voice agent. Do not enable until the provider, verified caller ID, geo permissions, and call flow have been tested.


## Meta in-app calling permission rules
- A generic website checkbox for an order-verification call does not replace Meta's separate per-recipient WhatsApp/Messenger call permission.
- Store Meta call permission as separate purpose-specific consent: `whatsapp_call_permission` or `messenger_call_permission`.
- Messenger permission replies are ingested only from signed Meta Page webhook notifications; accepted/declined state and expiry evidence are stored separately from general call consent.
- WhatsApp Calling must remain blocked until the business sender is enabled for Calling and the recipient's explicit Meta call permission is received and current.
- Messenger Calling must remain blocked until Page calling settings and the recipient's Messenger call permission are verified.
- Do not initiate Meta in-app calls based only on the checkout call checkbox or the PSTN call consent record.


## CI and release gate
- Keep a branch CI workflow that runs dependency installation, ESLint, TypeScript, and a production Next.js build.
- The legacy repository currently contains many `any` annotations and root anchors; until those are refactored, keep the corresponding ESLint rules as warnings rather than claiming a clean strict-lint baseline.
- A passing build/typecheck does not replace unit/integration tests, Supabase migration application, provider sandbox tests, or live webhook/call validation.
- Record the exact tested commit SHA in the progress log. Re-run CI after the final code change before calling the branch merge-ready.


## Focused test requirements
- Keep pure phone normalization, Bangladesh E.164 conversion, local call-window boundaries, and opt-out keyword matching in a dependency-free validation module so Node's built-in test runner can exercise them.
- Run `npm test`, `npm run lint`, `npx tsc --noEmit`, and `npm run build` in branch CI.
- Expand tests to provider signature verification, replay/idempotency, consent withdrawal, human takeover, outbound window checks, and call outcome state transitions before production activation.


## Fail-closed channel activation (mandatory)
- Every outbound customer channel must have its own server-only feature flag and compare it to the exact string `true`; missing/empty/other values mean disabled.
- Facebook Messenger AI replies require `AI_AUTOMATION_MESSENGER_ENABLED=true`; `AI_AUTOMATION_EVENT_PIPELINE_ENABLED` controls normalized persistence only and must never be treated as the Messenger send permission.
- WhatsApp and Instagram workers must check their channel flag before claiming queued events, and each outbound sender must re-check the same flag immediately before its provider API request. Disabled channels leave queued events unprocessed.
- Turning a flag off must prevent any new provider send, even when credentials exist or stale events remain in the queue.
- Add regression tests for disabled flags with valid credentials and for stale queued events before enabling any production channel.
