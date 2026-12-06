import "server-only";

import { createSupabaseServiceClient } from "@/lib/supabase/service";

type ReplyChannel = "whatsapp" | "instagram_dm";
type ConversationForReply = {
  id: string;
  channel: string;
  external_customer_id: string | null;
  customer_phone: string | null;
  status: string;
  ai_enabled: boolean;
  last_message_at: string | null;
};

function graphVersion(): string {
  const value = process.env.META_GRAPH_API_VERSION || "";
  if (!/^v\d+\.\d+$/.test(value)) {
    throw new Error("META_GRAPH_API_VERSION must be configured to a supported Meta Graph API version.");
  }
  return value;
}

async function getReplyEligibleConversation(conversationId: string, expectedChannel: ReplyChannel) {
  const db = createSupabaseServiceClient();
  const { data, error } = await db.from("ai_automation_conversations")
    .select("id,channel,external_customer_id,customer_phone,status,ai_enabled,last_message_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Conversation not found.");

  const conversation = data as ConversationForReply;
  if (conversation.channel !== expectedChannel) throw new Error("Conversation channel does not support this reply adapter.");
  if (!conversation.ai_enabled || conversation.status === "closed") {
    throw new Error("AI replies are paused or the conversation is closed.");
  }
  if (!conversation.last_message_at) throw new Error("No recent customer message exists for this conversation.");

  const lastCustomerMessageAt = new Date(conversation.last_message_at).getTime();
  const elapsed = Date.now() - lastCustomerMessageAt;
  if (!Number.isFinite(lastCustomerMessageAt) || elapsed < 0 || elapsed > 24 * 60 * 60 * 1000) {
    throw new Error("The 24-hour customer messaging window has expired. Use an approved template or wait for a new customer message.");
  }
  if (!conversation.external_customer_id) throw new Error("Conversation has no provider customer ID.");
  return conversation;
}

async function recordOutboundMessage(args: {
  conversationId: string;
  providerMessageId: string | null;
  content: string;
}) {
  const db = createSupabaseServiceClient();
  const { error } = await db.from("ai_automation_messages").insert({
    conversation_id: args.conversationId,
    provider_message_id: args.providerMessageId,
    direction: "outbound",
    sender_type: "ai",
    content: args.content.slice(0, 4000),
    content_type: "text",
    delivery_status: "sent",
    language: "unknown",
    provider_timestamp: new Date().toISOString(),
  });
  if (error && error.code !== "23505") {
    // The provider has already accepted the message. Log the bookkeeping error;
    // callers must not retry the send because that could duplicate a customer reply.
    console.error("Outbound message sent but inbox history could not be saved:", error);
  }
}

export async function sendWhatsAppCustomerReply(conversationId: string, text: string) {
  if (process.env.AI_AUTOMATION_WHATSAPP_ENABLED !== "true") {
    throw new Error("WhatsApp AI automation is disabled.");
  }
  const message = text.trim();
  if (!message || message.length > 4000) throw new Error("WhatsApp reply must contain 1–4000 characters.");
  const conversation = await getReplyEligibleConversation(conversationId, "whatsapp");
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) throw new Error("WhatsApp Cloud API credentials are not configured.");

  const response = await fetch(`https://graph.facebook.com/${graphVersion()}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: conversation.customer_phone || conversation.external_customer_id,
      type: "text",
      text: { preview_url: false, body: message },
    }),
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`WhatsApp send failed (${response.status}): ${String(result.error?.message || "Provider rejected message").slice(0, 400)}`);

  const providerMessageId = typeof result.messages?.[0]?.id === "string" ? result.messages[0].id : null;
  await recordOutboundMessage({ conversationId, providerMessageId, content: message });
  return { sent: true, providerMessageId };
}

export async function sendInstagramCustomerReply(conversationId: string, text: string) {
  if (process.env.AI_AUTOMATION_INSTAGRAM_DM_ENABLED !== "true") {
    throw new Error("Instagram DM AI automation is disabled.");
  }
  const message = text.trim();
  if (!message || message.length > 1000) throw new Error("Instagram reply must contain 1–1000 characters.");
  const conversation = await getReplyEligibleConversation(conversationId, "instagram_dm");
  const token = process.env.META_PAGE_ACCESS_TOKEN;
  const instagramAccountId = process.env.META_INSTAGRAM_ACCOUNT_ID;
  if (!token || !instagramAccountId) throw new Error("Instagram messaging credentials are not configured.");

  const response = await fetch(`https://graph.facebook.com/${graphVersion()}/${instagramAccountId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: conversation.external_customer_id },
      message: { text: message },
    }),
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Instagram send failed (${response.status}): ${String(result.error?.message || "Provider rejected message").slice(0, 400)}`);

  const providerMessageId = typeof result.message_id === "string" ? result.message_id : null;
  await recordOutboundMessage({ conversationId, providerMessageId, content: message });
  return { sent: true, providerMessageId };
}
