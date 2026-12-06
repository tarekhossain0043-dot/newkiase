"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bot, CheckCircle2, CircleAlert, MessageSquare, RefreshCw, UserRound } from "lucide-react";

type Conversation = {
  id: string;
  channel: string;
  external_conversation_id: string;
  external_customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  language: string;
  status: "open" | "pending" | "closed";
  ai_enabled: boolean;
  assigned_admin_id: string | null;
  last_message_at: string | null;
  updated_at: string;
};
type CallLog = { id: string; order_id: string | null; customer_phone: string; channel: string; provider: string; call_status: string; outcome: string | null; attempt_number: number; created_at: string; };
type Message = {
  id: string;
  direction: string;
  sender_type: string;
  content: string | null;
  content_type: string;
  delivery_status: string;
  language: string | null;
  created_at: string;
};
type Readiness = {
  eventPipeline: { enabled: boolean; configured: boolean; missing: string[] };
  messenger: { configured: boolean; missing: string[] };
  metaComments: { enabled: boolean; configured: boolean; missing: string[] };
  whatsapp: { enabled: boolean; configured: boolean; missing: string[] };
  instagramDm: { enabled: boolean; configured: boolean; missing: string[] };
  linkedin: { enabled: boolean; configured: boolean; missing: string[] };
  worker: { configured: boolean; missing: string[] };
  voice: { enabled: boolean; configured: boolean; missing: string[] };
  messengerCalling: { enabled: boolean; configured: boolean; missing: string[] };
  whatsappCalling: { enabled: boolean; configured: boolean; missing: string[] };
};

const channelLabels: Record<string, string> = {
  website: "Website", facebook_messenger: "Messenger", facebook_comments: "Facebook comments",
  instagram_dm: "Instagram", instagram_comments: "Instagram comments", whatsapp: "WhatsApp",
  linkedin_messages: "LinkedIn", linkedin_comments: "LinkedIn comments", phone: "Phone",
};
const dateLabel = (value: string | null) => value
  ? new Date(value).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })
  : "No messages yet";

export default function AiAutomationInboxPage() {
  const [rows, setRows] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [calls, setCalls] = useState<CallLog[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [channel, setChannel] = useState("all");
  const [status, setStatus] = useState("all");
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "60" });
      if (channel !== "all") params.set("channel", channel);
      if (status !== "all") params.set("status", status);
      const [listResponse, statusResponse, callsResponse] = await Promise.all([
        fetch("/api/admin/ai-automation/conversations?" + params.toString(), { cache: "no-store" }),
        fetch("/api/admin/ai-automation/status", { cache: "no-store" }),
        fetch("/api/admin/ai-automation/calls?limit=30", { cache: "no-store" }),
      ]);
      const [listData, statusData, callsData] = await Promise.all([listResponse.json(), statusResponse.json(), callsResponse.json()]);
      if (!listResponse.ok) throw new Error(listData.error || "Could not load inbox.");
      if (!statusResponse.ok) throw new Error(statusData.error || "Could not load automation status.");
      if (!callsResponse.ok) throw new Error(callsData.error || "Could not load call queue.");
      const nextRows = Array.isArray(listData.conversations) ? listData.conversations : [];
      setRows(nextRows);
      setReadiness(statusData.status || null);
      setCalls(Array.isArray(callsData.calls) ? callsData.calls : []);
      setSelected((current) => nextRows.some((row: Conversation) => row.id === current) ? current : nextRows[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inbox.");
    } finally {
      setLoading(false);
    }
  }, [channel, status]);

  const loadMessages = useCallback(async (conversationId: string) => {
    if (!conversationId) { setMessages([]); return; }
    setMessagesLoading(true);
    try {
      const response = await fetch("/api/admin/ai-automation/conversations/" + conversationId + "/messages?limit=100", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load conversation.");
      setMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load conversation.");
      setMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadMessages(selected); }, [selected, loadMessages]);

  const current = rows.find((row) => row.id === selected) || null;

  async function updateConversation(patch: Record<string, unknown>) {
    if (!current || saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/ai-automation/conversations/" + current.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update conversation.");
      setRows((previous) => previous.map((row) => row.id === current.id ? { ...row, ...data.conversation } : row));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update conversation.");
    } finally {
      setSaving(false);
    }
  }


  async function cancelCall(callId: string) {
    try {
      const response = await fetch("/api/admin/ai-automation/calls", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ call_id: callId, action: "cancel" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not cancel call.");
      setCalls((previous) => previous.map((call) => call.id === callId ? { ...call, call_status: "cancelled", outcome: "needs_human" } : call));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel call.");
    }
  }

  return (
    <main className="nexora-ai-inbox">
      <header className="nexora-ai-topbar">
        <Link href="/admin" className="nexora-ai-back"><ArrowLeft size={17}/> Admin dashboard</Link>
        <div><span className="nexora-ai-eyebrow">NEXORA OPERATIONS</span><h1>AI Automation Inbox</h1></div>
        <button className="nexora-ai-refresh" onClick={() => void load()} disabled={loading}><RefreshCw size={16}/> Refresh</button>
      </header>

      <section className="nexora-ai-readiness">
        <div className="nexora-ai-readiness-title"><Bot size={19}/><strong>Integration readiness</strong></div>
        <div className="nexora-ai-readiness-grid">
          <div><span>Messenger credentials</span><b className={readiness?.messenger.configured ? "is-ready" : "is-pending"}>{readiness?.messenger.configured ? "Configured" : "Needs setup"}</b></div>
          <div><span>Shared event pipeline</span><b className={readiness?.eventPipeline.configured ? "is-ready" : "is-pending"}>{readiness?.eventPipeline.enabled ? (readiness.eventPipeline.configured ? "Enabled" : "Missing config") : "Disabled"}</b></div>
          <div><span>Meta comments</span><b className={readiness?.metaComments.configured ? "is-ready" : "is-pending"}>{readiness?.metaComments.enabled ? (readiness.metaComments.configured ? "Enabled" : "Missing config") : "Disabled"}</b></div>
          <div><span>WhatsApp</span><b className={readiness?.whatsapp.configured ? "is-ready" : "is-pending"}>{readiness?.whatsapp.enabled ? (readiness.whatsapp.configured ? "Enabled" : "Missing config") : "Disabled"}</b></div>
          <div><span>Instagram DMs</span><b className={readiness?.instagramDm.configured ? "is-ready" : "is-pending"}>{readiness?.instagramDm.enabled ? (readiness.instagramDm.configured ? "Enabled" : "Missing config") : "Disabled"}</b></div>
          <div><span>LinkedIn</span><b className={readiness?.linkedin.configured ? "is-ready" : "is-pending"}>{readiness?.linkedin.enabled ? (readiness.linkedin.configured ? "Enabled" : "Missing config") : "Disabled"}</b></div>
          <div><span>Background worker</span><b className={readiness?.worker.configured ? "is-ready" : "is-pending"}>{readiness?.worker.configured ? "Configured" : "Needs setup"}</b></div>
          <div><span>Voice calls (Twilio PSTN)</span><b className={readiness?.voice.configured ? "is-ready" : "is-pending"}>{readiness?.voice.enabled ? (readiness.voice.configured ? "Configured" : "Missing config") : "Disabled"}</b></div>
          <div><span>Messenger Calling</span><b className={readiness?.messengerCalling.configured ? "is-ready" : "is-pending"}>{readiness?.messengerCalling.enabled ? (readiness.messengerCalling.configured ? "Configured" : "Missing config") : "Disabled"}</b></div>
          <div><span>WhatsApp Calling</span><b className={readiness?.whatsappCalling.configured ? "is-ready" : "is-pending"}>{readiness?.whatsappCalling.enabled ? (readiness.whatsappCalling.configured ? "Configured" : "Missing config") : "Disabled"}</b></div>
        </div>
        {readiness?.eventPipeline.enabled && readiness.eventPipeline.missing.length > 0 && <p>Missing: {readiness.eventPipeline.missing.join(", ")}</p>}
        {!readiness?.eventPipeline.enabled && <p>Keep the event pipeline disabled until the Supabase migration is applied and the signed webhook flow is tested.</p>}
      </section>

      {error && <div className="nexora-ai-error"><CircleAlert size={17}/>{error}</div>}

      <section className="nexora-ai-workspace">
        <aside className="nexora-ai-list-panel">
          <div className="nexora-ai-list-heading"><div><h2>Conversations</h2><span>{rows.length} shown</span></div><MessageSquare size={19}/></div>
          <div className="nexora-ai-filters">
            <select value={channel} onChange={(event) => setChannel(event.target.value)} aria-label="Filter by channel">
              <option value="all">All channels</option>
              {Object.entries(channelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status">
              <option value="all">All statuses</option><option value="open">Open</option><option value="pending">Pending</option><option value="closed">Closed</option>
            </select>
          </div>
          <div className="nexora-ai-conversation-list">
            {loading ? <p className="nexora-ai-empty">Loading conversations…</p> : rows.length === 0 ? <p className="nexora-ai-empty">No conversations yet. New channel conversations will appear here after the database migration and channel adapters are active.</p> :
              rows.map((row) => <button key={row.id} className={"nexora-ai-conversation" + (selected === row.id ? " selected" : "")} onClick={() => setSelected(row.id)}>
                <span className="nexora-ai-avatar"><UserRound size={18}/></span>
                <span className="nexora-ai-conversation-main"><strong>{row.customer_name || row.customer_phone || row.external_customer_id || "Customer"}</strong><small>{channelLabels[row.channel] || row.channel} · {row.status}</small><small>{dateLabel(row.last_message_at)}</small></span>
                <span className={row.ai_enabled ? "nexora-ai-dot" : "nexora-ai-dot paused"} title={row.ai_enabled ? "AI active" : "AI paused"}/>
              </button>)
            }
          </div>
        </aside>

        <section className="nexora-ai-thread">
          {!current ? <div className="nexora-ai-thread-empty"><MessageSquare size={28}/><h2>Select a conversation</h2><p>Choose a conversation from the left to inspect its message history and manage AI/human ownership.</p></div> : <>
            <div className="nexora-ai-thread-header">
              <div><span className="nexora-ai-eyebrow">{channelLabels[current.channel] || current.channel}</span><h2>{current.customer_name || current.customer_phone || "Customer conversation"}</h2><p>{current.customer_phone || current.external_conversation_id}</p></div>
              <div className="nexora-ai-controls">
                <button onClick={() => void updateConversation({ ai_enabled: !current.ai_enabled })} disabled={saving} className={current.ai_enabled ? "secondary" : "primary"}>{current.ai_enabled ? "Pause AI" : "Resume AI"}</button>
                <button onClick={() => void updateConversation({ assigned_to_me: current.assigned_admin_id ? false : true })} disabled={saving} className="secondary">{current.assigned_admin_id ? "Unassign" : "Assign to me"}</button>
                <select value={current.status} onChange={(event) => void updateConversation({ status: event.target.value })} disabled={saving} aria-label="Conversation status"><option value="open">Open</option><option value="pending">Pending</option><option value="closed">Closed</option></select>
              </div>
            </div>
            <div className="nexora-ai-thread-meta"><span>{current.ai_enabled ? <CheckCircle2 size={14}/> : <CircleAlert size={14}/>} {current.ai_enabled ? "AI replies enabled" : "Human takeover / AI paused"}</span><span>{current.assigned_admin_id ? "Assigned" : "Unassigned"}</span><span>Language: {current.language}</span></div>
            <div className="nexora-ai-messages">
              {messagesLoading ? <p className="nexora-ai-empty">Loading message history…</p> : messages.length === 0 ? <p className="nexora-ai-empty">No messages have been stored for this conversation yet.</p> :
                messages.map((message) => <article key={message.id} className={"nexora-ai-message " + message.direction}>
                  <div className="nexora-ai-message-bubble"><span>{message.sender_type} · {message.delivery_status}</span><p>{message.content || "[" + message.content_type + "]"}</p><time>{dateLabel(message.created_at)}</time></div>
                </article>)
              }
            </div>
          </>}
        </section>
      </section>

      <section className="nexora-ai-call-queue">
        <div className="nexora-ai-list-heading"><div><h2>Order verification calls</h2><span>{calls.length} recent call tasks · no recordings</span></div><span className="nexora-ai-eyebrow">CALL QUEUE</span></div>
        {calls.length === 0 ? <p className="nexora-ai-empty">No verification calls have been queued. Customers must explicitly opt in at checkout before a call task is created.</p> :
          <div className="nexora-ai-call-table-wrap"><table className="nexora-ai-call-table"><thead><tr><th>Order</th><th>Customer phone</th><th>Channel / Provider</th><th>Status</th><th>Attempt</th><th>Created</th><th>Action</th></tr></thead><tbody>
            {calls.map((call) => <tr key={call.id}><td>{call.order_id ? call.order_id.slice(0, 8) : "—"}</td><td>{call.customer_phone}</td><td>{call.channel} · {call.provider}</td><td><b>{call.call_status.replaceAll("_", " ")}</b>{call.outcome ? <small>{call.outcome.replaceAll("_", " ")}</small> : null}</td><td>{call.attempt_number}/3</td><td>{dateLabel(call.created_at)}</td><td>{call.call_status === "queued" ? <button className="nexora-ai-cancel" onClick={() => void cancelCall(call.id)}>Cancel</button> : "—"}</td></tr>)}
          </tbody></table></div>
        }
      </section>
      <style jsx>{`
        .nexora-ai-call-queue{max-width:1440px;margin:18px auto 0;background:#fff;border:1px solid #e5e6e0;border-radius:13px;overflow:hidden}.nexora-ai-call-table-wrap{overflow:auto}.nexora-ai-call-table{width:100%;border-collapse:collapse;white-space:nowrap}.nexora-ai-call-table th,.nexora-ai-call-table td{padding:11px 14px;border-top:1px solid #eee;text-align:left;font-size:11px}.nexora-ai-call-table th{color:#77796f;font-weight:600;background:#fafaf8}.nexora-ai-call-table td small{display:block;color:#888;margin-top:3px}.nexora-ai-cancel{border:1px solid #e5c9c3;background:#fff7f5;color:#9c4539;border-radius:6px;padding:6px 9px;font-size:10px;cursor:pointer}
        .nexora-ai-inbox{min-height:100vh;background:#f5f5f2;color:#20211e;padding:28px; font-family:inherit}
        .nexora-ai-topbar{max-width:1440px;margin:0 auto 22px;display:flex;align-items:center;gap:22px}
        .nexora-ai-back{display:inline-flex;align-items:center;gap:8px;color:#565950;text-decoration:none;font-size:13px;white-space:nowrap}
        .nexora-ai-topbar>div{flex:1}.nexora-ai-eyebrow{font-size:10px;letter-spacing:.15em;color:#85877e;font-weight:700}
        h1{font-size:26px;line-height:1.2;margin:5px 0 0;font-weight:650}h2{font-size:16px;margin:0;font-weight:650}
        .nexora-ai-refresh,.nexora-ai-controls button{border:1px solid #dcded7;background:#fff;border-radius:9px;padding:10px 13px;display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:12px;cursor:pointer}
        button:disabled{opacity:.55;cursor:not-allowed}
        .nexora-ai-readiness{max-width:1440px;margin:0 auto 18px;background:#fff;border:1px solid #e5e6e0;border-radius:13px;padding:15px 18px}
        .nexora-ai-readiness-title{display:flex;align-items:center;gap:9px;font-size:13px}.nexora-ai-readiness-grid{display:flex;gap:32px;margin-top:12px}.nexora-ai-readiness-grid div{display:flex;gap:10px;align-items:center;font-size:12px}.nexora-ai-readiness-grid span{color:#77796f}.is-ready{color:#247448}.is-pending{color:#a16b20}.nexora-ai-readiness p{font-size:11px;color:#77796f;margin:10px 0 0}
        .nexora-ai-error{max-width:1440px;margin:0 auto 14px;background:#fff0ed;color:#a33b2e;border:1px solid #f0d0c9;padding:11px 13px;border-radius:9px;display:flex;align-items:center;gap:8px;font-size:12px}
        .nexora-ai-workspace{max-width:1440px;height:calc(100vh - 230px);min-height:520px;margin:0 auto;display:grid;grid-template-columns:360px minmax(0,1fr);background:#fff;border:1px solid #e4e5df;border-radius:14px;overflow:hidden}
        .nexora-ai-list-panel{border-right:1px solid #e7e8e2;display:flex;flex-direction:column;min-height:0}.nexora-ai-list-heading{padding:18px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee}.nexora-ai-list-heading span{display:block;color:#8b8d84;font-size:11px;margin-top:3px}
        .nexora-ai-filters{display:flex;gap:8px;padding:12px;border-bottom:1px solid #eee}.nexora-ai-filters select,.nexora-ai-controls select{min-width:0;flex:1;border:1px solid #e1e2dc;background:#fff;border-radius:8px;padding:9px;font-size:11px;color:#444}
        .nexora-ai-conversation-list{overflow:auto;min-height:0}.nexora-ai-conversation{width:100%;border:0;border-bottom:1px solid #f0f0ec;background:#fff;padding:13px;display:flex;align-items:center;gap:11px;text-align:left;cursor:pointer}.nexora-ai-conversation.selected{background:#f3f5ed}.nexora-ai-avatar{width:36px;height:36px;display:grid;place-items:center;border-radius:50%;background:#f0f1ec;color:#666}.nexora-ai-conversation-main{min-width:0;flex:1}.nexora-ai-conversation-main strong,.nexora-ai-conversation-main small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nexora-ai-conversation-main strong{font-size:12px}.nexora-ai-conversation-main small{font-size:10px;color:#85877e;margin-top:3px}.nexora-ai-dot{width:8px;height:8px;background:#2d9a60;border-radius:50%}.nexora-ai-dot.paused{background:#c68b38}
        .nexora-ai-thread{display:flex;flex-direction:column;min-width:0;min-height:0}.nexora-ai-thread-header{padding:18px 20px;border-bottom:1px solid #eee;display:flex;align-items:center;justify-content:space-between;gap:14px}.nexora-ai-thread-header h2{margin-top:4px}.nexora-ai-thread-header p{font-size:11px;color:#85877e;margin:4px 0 0}.nexora-ai-controls{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.nexora-ai-controls button.primary{background:#262922;color:#fff;border-color:#262922}.nexora-ai-thread-meta{display:flex;gap:17px;padding:10px 20px;background:#fafaf8;border-bottom:1px solid #eee;color:#77796f;font-size:10px}.nexora-ai-thread-meta span{display:flex;align-items:center;gap:5px}
        .nexora-ai-messages{padding:20px;overflow:auto;flex:1;background:#fbfbf9}.nexora-ai-message{display:flex;margin-bottom:12px}.nexora-ai-message.outbound{justify-content:flex-end}.nexora-ai-message-bubble{max-width:min(75%,560px);padding:11px 13px;border-radius:12px;background:#fff;border:1px solid #e8e9e3}.nexora-ai-message.outbound .nexora-ai-message-bubble{background:#eef2e7;border-color:#e1e7d7}.nexora-ai-message-bubble span,.nexora-ai-message-bubble time{font-size:9px;color:#85877e}.nexora-ai-message-bubble p{font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}.nexora-ai-message-bubble time{display:block;text-align:right}.nexora-ai-empty{padding:28px;color:#85877e;font-size:12px;text-align:center;line-height:1.6}.nexora-ai-thread-empty{margin:auto;text-align:center;max-width:360px;color:#85877e;padding:28px}.nexora-ai-thread-empty h2{color:#333;margin:12px 0 6px}.nexora-ai-thread-empty p{font-size:12px;line-height:1.6}
        @media(max-width:900px){.nexora-ai-inbox{padding:16px}.nexora-ai-workspace{grid-template-columns:290px minmax(0,1fr)}.nexora-ai-thread-header{align-items:flex-start;flex-direction:column}.nexora-ai-thread-meta{flex-wrap:wrap}}
        @media(max-width:640px){.nexora-ai-topbar{gap:10px;flex-wrap:wrap}.nexora-ai-topbar>div{order:3;flex-basis:100%}h1{font-size:22px}.nexora-ai-readiness-grid{flex-direction:column;gap:8px}.nexora-ai-workspace{height:auto;min-height:calc(100vh - 260px);grid-template-columns:1fr}.nexora-ai-list-panel{max-height:300px;border-right:0;border-bottom:1px solid #e7e8e2}.nexora-ai-thread{min-height:420px}.nexora-ai-thread-header{padding:14px}.nexora-ai-controls{width:100%}.nexora-ai-controls button,.nexora-ai-controls select{flex:1}.nexora-ai-messages{padding:12px}}
      `}</style>
    </main>
  );
}
