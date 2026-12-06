# NEXORA AI Automation — Provider Setup and Activation Checklist

This document is the operator handoff for enabling the code delivered on `feature/ai-automation-foundation`. Repository code does not mean a provider account is connected. Keep every feature flag disabled until the corresponding checklist is complete.

## 1. Database first

1. Review `supabase/migrations/202612060001_ai_automation_foundation.sql`.
2. Apply it to the intended Supabase project using the project's normal migration workflow.
3. Verify all six tables exist and RLS is enabled:
   - `ai_automation_conversations`
   - `ai_automation_messages`
   - `ai_automation_events`
   - `ai_automation_consents`
   - `ai_automation_call_logs`
   - `ai_automation_audit_logs`
4. Do not enable the event pipeline until migration verification is complete.

## 2. Server-side environment

Use `.env.example` as the variable-name reference. Add secrets only in the hosting provider's server-side environment settings (for example, Vercel Project Settings → Environment Variables). Never commit actual tokens and never prefix provider secrets with `NEXT_PUBLIC_`.

Generate a long random `AI_AUTOMATION_WORKER_SECRET`. The worker endpoints require it as a Bearer token.

## 3. Meta messaging and comments

Configure the Meta app, business/Page assets, app review, webhook subscriptions, and required permissions before enabling a flag.

| Callback | Purpose | Feature flag |
|---|---|---|
| `/api/webhooks/messenger` | Signed Facebook Page Messenger webhook; human echoes still pause AI | `AI_AUTOMATION_MESSENGER_ENABLED=true` is required for AI replies; normalized persistence separately requires `AI_AUTOMATION_EVENT_PIPELINE_ENABLED=true` |
| `/api/webhooks/meta-comments` | Facebook Page and Instagram comment-created notifications | `AI_AUTOMATION_META_COMMENTS_ENABLED=true` |
| `/api/webhooks/instagram` | Instagram Direct inbound messages | `AI_AUTOMATION_INSTAGRAM_DM_ENABLED=true` |
| `/api/webhooks/meta-calls` | Messenger call-permission reply notifications | `AI_AUTOMATION_MESSENGER_CALLING_ENABLED=true` |

Meta callbacks require HTTPS, webhook verification token setup, and raw-body HMAC signature verification. Public comment replies are not automated by the current implementation.

## 4. WhatsApp Business Platform

1. Complete WhatsApp Business Account and phone-number setup.
2. Configure the webhook callback as `/api/webhooks/whatsapp`.
3. Subscribe to the `messages` field and verify both inbound message and delivery-status callbacks.
4. Set the WhatsApp access token, phone-number ID, business account ID, and webhook verify token.
5. Keep `AI_AUTOMATION_WHATSAPP_ENABLED=false` until sandbox callbacks have been verified.
6. The worker can send customer-support text replies only inside the 24-hour customer-service window. Template/marketing sends are not implemented.

## 5. LinkedIn organization comments

The current adapter is limited to Organization Social Action COMMENT notifications. It is not a LinkedIn personal inbox or general member-DM integration.

Before enabling `AI_AUTOMATION_LINKEDIN_ENABLED=true`:
- Obtain the approved Community Management API use case for the LinkedIn app.
- Confirm the organization and subscribing member's required administrator role and `rw_organization_admin` permission.
- Register the webhook and complete the challenge/signature validation flow.
- Verify real public-post comment notifications in a test organization.

The webhook stores available comment text or a placeholder when the notification contains only URNs. It does not publish replies.

## 6. Background messaging worker

Configure a trusted scheduler to call:

- `POST /api/internal/ai-automation/worker` with `Authorization: Bearer <AI_AUTOMATION_WORKER_SECRET>` for queued WhatsApp/Instagram text messages.
- Use a short recurring interval and a bounded batch. Do not call these routes from browser code.

Media-only messages are stored for inbox visibility but skipped by the text worker. Human-paused or closed conversations are not auto-replied to.

## 7. PSTN verification calls via Twilio

The repository includes a disabled Twilio PSTN keypad-IVR adapter. Before enabling `AI_AUTOMATION_VOICE_ENABLED=true`:

1. Create/configure a Twilio account and verify billing.
2. Enable outbound calling to Bangladesh in Twilio Geo Permissions.
3. Configure a Twilio number or verified outgoing caller ID that Twilio permits for the destination.
4. Set `TELEPHONY_PROVIDER=twilio`, Twilio Account SID/Auth Token, caller ID, and the public site URL.
5. Configure a trusted scheduler for `/api/internal/ai-automation/voice-worker` using the worker Bearer secret.
6. Test with an internal number before real customers.

The call worker re-checks explicit order-verification consent and uses the Asia/Dhaka 09:00–20:00 calling window. It allows up to three attempts per order. The current flow is a bilingual Bangla/English keypad IVR, not a free-form conversational speech AI agent. Call recording and transcription are disabled. An explicit keypad confirmation is recorded as a call outcome but does not automatically change the order status.

## 8. WhatsApp Calling and Messenger Calling

These are separate Meta in-app calling products, not ordinary WhatsApp/Messenger message APIs. A checkout checkbox for a phone call is not a substitute for the recipient's channel-specific Meta call permission.

The code currently includes consent-purpose scaffolding and Messenger call-permission reply ingestion. It does **not** include WhatsApp call-permission request sending, WhatsApp call signaling, or Messenger call initiation. Keep both flags disabled:

- `AI_AUTOMATION_WHATSAPP_CALLING_ENABLED=false`
- `AI_AUTOMATION_MESSENGER_CALLING_ENABLED=false`

Do not enable either until the relevant business account, app permissions, recipient permission flow, calling settings, regional eligibility, and end-to-end call signaling have been separately implemented and verified.

## 9. Feature-flag safety matrix

All flags below must be explicitly set to `true` to activate the corresponding feature. Missing values, empty values, and every value other than the exact string `true` are treated as disabled.

| Feature | Server-side flag |
|---|---|
| Facebook Page Messenger AI replies | `AI_AUTOMATION_MESSENGER_ENABLED` |
| Normalized event pipeline (including Messenger history) | `AI_AUTOMATION_EVENT_PIPELINE_ENABLED` |
| Facebook/Instagram comment ingestion | `AI_AUTOMATION_META_COMMENTS_ENABLED` |
| WhatsApp inbound + AI replies | `AI_AUTOMATION_WHATSAPP_ENABLED` |
| Instagram Direct inbound + AI replies | `AI_AUTOMATION_INSTAGRAM_DM_ENABLED` |
| LinkedIn organization comment ingestion | `AI_AUTOMATION_LINKEDIN_ENABLED` |
| Twilio PSTN order-verification calls | `AI_AUTOMATION_VOICE_ENABLED` |
| Messenger Calling scaffolding | `AI_AUTOMATION_MESSENGER_CALLING_ENABLED` (keep disabled; initiation is not implemented) |
| WhatsApp Calling scaffolding | `AI_AUTOMATION_WHATSAPP_CALLING_ENABLED` (keep disabled; permission request/signaling is not implemented) |

Turning a flag off stops new channel processing and outbound sends. The worker also checks flags at processing time so previously queued messages cannot be sent while the channel is disabled. Keep the flags off until the database migration, provider credentials/approval, webhook validation, scheduler, consent and sandbox tests are complete.

## 10. Validation and rollout

The GitHub Actions workflow `.github/workflows/ai-automation-validation.yml` runs dependency installation, Node unit tests, ESLint, TypeScript, and a production build. Four focused validation tests currently pass. ESLint's legacy `any` and root-anchor rules are warnings because the existing storefront has a large pre-existing baseline; the CI run still must complete without errors.

After merge and deployment:
- Apply the migration.
- Add secrets to hosting settings.
- Configure provider webhooks.
- Run sandbox tests.
- Enable one feature flag at a time.
- Monitor `/admin/ai-automation`, event retry/failure states, consent, and call logs.

Never claim that a provider is connected based only on a configured environment variable.
