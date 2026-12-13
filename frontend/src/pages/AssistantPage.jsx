import { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, Plus, Send, Trash2, MessageSquare } from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, EmptyState, useToast } from '../components/ui';

const CHAT_API = 'http://localhost:8000/api/chat';
const BRAIN_API = 'http://localhost:8000/api/brain';

export default function AssistantPage() {
  const { token } = useAuth();
  const { notify } = useToast();

  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(() => localStorage.getItem('mm_project_id') || '');
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const endRef = useRef(null);

  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};

  useEffect(() => {
    const init = async () => {
      try {
        const [projRes, convRes] = await Promise.all([
          axios.get(`${BRAIN_API}/projects`, { headers: authHeaders }),
          axios.get(`${CHAT_API}/conversations`, { headers: authHeaders }),
        ]);
        setProjects(projRes.data);
        if (projRes.data.length > 0 && !selectedProjectId) {
          setSelectedProjectId(projRes.data[0].project_id);
        }
        setConversations(convRes.data);
        if (convRes.data.length > 0) {
          setActiveConvId(convRes.data[0].id);
        }
      } catch {
        notify('error', 'Failed to initialize AI Assistant.');
      } finally {
        setLoadingConvs(false);
      }
    };
    init();
  }, [token]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    const loadConv = async () => {
      setLoadingMsgs(true);
      try {
        const res = await axios.get(`${CHAT_API}/conversations/${activeConvId}`, {
          headers: authHeaders,
        });
        setMessages(res.data.messages || []);
      } catch {
        setMessages([]);
      } finally {
        setLoadingMsgs(false);
      }
    };
    loadConv();
  }, [activeConvId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleNewConversation = async () => {
    try {
      const res = await axios.post(
        `${CHAT_API}/conversations`,
        {
          project_id: selectedProjectId || null,
          title: 'New Conversation',
        },
        { headers: authHeaders }
      );
      setConversations((prev) => [res.data, ...prev]);
      setActiveConvId(res.data.id);
      setMessages([]);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to create conversation.');
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    setSending(true);
    let targetConvId = activeConvId;

    try {
      if (!targetConvId) {
        const created = await axios.post(
          `${CHAT_API}/conversations`,
          { project_id: selectedProjectId || null, title: 'New Conversation' },
          { headers: authHeaders }
        );
        targetConvId = created.data.id;
        setConversations((prev) => [created.data, ...prev]);
        setActiveConvId(targetConvId);
      }

      setInput('');
      const res = await axios.post(
        `${CHAT_API}/conversations/${targetConvId}/messages`,
        { content: text },
        { headers: authHeaders }
      );

      setMessages((prev) => [...prev, res.data.user_message, res.data.assistant_message]);

      // Refresh titles
      const convRes = await axios.get(`${CHAT_API}/conversations`, { headers: authHeaders });
      setConversations(convRes.data);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to send message.');
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleDeleteConv = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await axios.delete(`${CHAT_API}/conversations/${deleteTarget.id}`, {
        headers: authHeaders,
      });
      const remaining = conversations.filter((c) => c.id !== deleteTarget.id);
      setConversations(remaining);
      if (activeConvId === deleteTarget.id) {
        setActiveConvId(remaining[0]?.id || null);
      }
      notify('success', 'Conversation deleted.');
      setDeleteTarget(null);
    } catch {
      notify('error', 'Failed to delete conversation.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col md:flex-row bg-white">
      {/* Left Conversations Panel */}
      <div className="w-full md:w-72 border-b md:border-b-0 md:border-r border-[#E5E5E5] bg-[#F8F8F8] flex flex-col shrink-0 max-h-60 md:max-h-none">
        <div className="p-4 border-b border-[#E5E5E5] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Conversations
            </h2>
            <button
              type="button"
              onClick={handleNewConversation}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#111111] text-white text-xs font-medium hover:bg-black/85"
            >
              <Plus className="w-3.5 h-3.5" /> New
            </button>
          </div>

          {projects.length > 0 && (
            <select
              aria-label="Scope assistant to project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full bg-white border border-[#E5E5E5] rounded-lg px-2.5 py-1.5 text-xs text-[#111111] focus:outline-none focus:border-[#111111]"
            >
              {projects.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  Context: {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {loadingConvs ? (
            <div className="p-4 text-xs text-[#6B7280]">Loading threads...</div>
          ) : conversations.length === 0 ? (
            <div className="p-4 text-xs text-[#6B7280]">No conversations yet.</div>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs cursor-pointer transition-colors ${
                  activeConvId === conv.id
                    ? 'bg-[#111111] text-white'
                    : 'text-[#111111] hover:bg-white'
                }`}
                onClick={() => setActiveConvId(conv.id)}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate font-medium">{conv.title}</span>
                </div>
                <button
                  type="button"
                  aria-label="Delete conversation"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(conv);
                  }}
                  className={`p-1 rounded opacity-70 hover:opacity-100 ${
                    activeConvId === conv.id ? 'text-white' : 'text-[#6B7280]'
                  }`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#111111] text-white flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-[#111111]">MergeMind AI Assistant</h1>
              <p className="text-[11px] text-[#6B7280]">
                Answers grounded strictly in your isolated codebase graph and uploaded documents.
              </p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loadingMsgs ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#111111]" />
            </div>
          ) : messages.length === 0 ? (
            <EmptyState
              icon={Bot}
              title="Ask about your codebase or documentation"
              description="Query architecture rules, changed files, pull request risks, or ingested PDF/Markdown specs."
            />
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-2xl rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[#111111] text-white'
                      : 'bg-[#F8F8F8] border border-[#E5E5E5] text-[#111111]'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-[#E5E5E5] flex flex-wrap gap-1.5">
                      {m.sources.map((src, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 rounded bg-white border border-[#E5E5E5] text-[10px] text-[#6B7280]"
                        >
                          {src}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={handleSend} className="p-4 border-t border-[#E5E5E5] bg-white">
          <div className="max-w-4xl mx-auto flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a question about your repository or architecture docs..."
              className="flex-1 bg-white border border-[#E5E5E5] rounded-lg px-4 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-sm font-medium transition-colors"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Send
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete conversation?"
        description={`This permanently deletes "${deleteTarget?.title}" and all messages inside it.`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={handleDeleteConv}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
