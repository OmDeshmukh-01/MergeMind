import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  ArrowLeft,
  GitMerge,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Zap,
  MessageSquare,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitCommit,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  XCircle,
  Copy,
  Check,
  Code,
  Lock,
  Wrench,
} from 'lucide-react';
import { ConfirmDialog, useToast } from '../components/ui';

const API = 'http://localhost:8000/api';

export default function PRDetailPage() {
  const { prNumber } = useParams();
  const navigate = useNavigate();
  const { notify } = useToast();

  const repoUrl = localStorage.getItem('mm_repo_url') || '';
  const projectId = localStorage.getItem('mm_project_id') || '';

  const [pr, setPr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showDiff, setShowDiff] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [analyzing, setAnalyzing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [confirmMergeOpen, setConfirmMergeOpen] = useState(false);
  const [mergeMsg, setMergeMsg] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [showFullRaw, setShowFullRaw] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  const fetchPR = useCallback(async () => {
    try {
      const headers = {};
      const storedToken = localStorage.getItem('mm_token');
      if (storedToken) headers['Authorization'] = `Bearer ${storedToken}`;

      const params = new URLSearchParams();
      if (repoUrl) params.set('repo_url', repoUrl);
      if (projectId) params.set('project_id', projectId);

      const res = await axios.get(`${API}/prs/${prNumber}?${params.toString()}`, { headers });
      setPr(res.data);
      if (res.data.agent_github_comment && !commentText) {
        setCommentText(res.data.agent_github_comment);
      }
      setError('');
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to load PR details.');
    } finally {
      setLoading(false);
    }
  }, [prNumber, repoUrl, projectId]);

  useEffect(() => {
    fetchPR();
  }, [fetchPR]);

  useEffect(() => {
    if (!pr) return;
    if (
      pr.agent_status === 'ANALYZING' ||
      pr.agent_priority === 'ANALYZING...' ||
      pr.agent_status === '' ||
      analyzing
    ) {
      const interval = setInterval(fetchPR, 3500);
      return () => clearInterval(interval);
    }
  }, [pr, analyzing, fetchPR]);

  const handleAnalyze = async () => {
    setAnalyzing(true);
    try {
      await axios.post(`${API}/prs/${prNumber}/analyze`, {
        repo_url: repoUrl,
        project_id: projectId,
        sync: true,
      });
      await fetchPR();
      notify('success', 'Pull request analysis completed.');
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCopyCode = (codeText) => {
    if (!codeText) return;
    navigator.clipboard.writeText(codeText);
    setCopiedCode(true);
    notify('success', 'Suggested fix copied to clipboard.');
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const getIssues = () => {
    if (Array.isArray(pr?.agent_issues) && pr.agent_issues.length > 0) return pr.agent_issues;
    return [];
  };

  const getFixSteps = () => {
    if (Array.isArray(pr?.agent_fix_steps) && pr.agent_fix_steps.length > 0) return pr.agent_fix_steps;
    return [];
  };

  const getFixCode = () => {
    if (pr?.agent_fix_code?.trim()) return pr.agent_fix_code.trim();
    if (pr?.agent_fix) {
      const match = pr.agent_fix.match(/```(?:[a-zA-Z0-9_-]*\n)?([\s\S]*?)```/);
      if (match?.[1]) return match[1].trim();
    }
    return '';
  };

  const handleUseFixInComment = () => {
    const issues = getIssues();
    const steps = getFixSteps();
    const code = getFixCode();
    let text = `### MergeMind PR Review & Suggested Fixes\n\n`;
    if (issues.length > 0) {
      text += `**Issues Detected:**\n` + issues.map((i) => `- ${i}`).join('\n') + `\n\n`;
    }
    if (steps.length > 0) {
      text += `**Recommended Steps:**\n` + steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n') + `\n\n`;
    }
    if (code) {
      text += `**Suggested Code Fix:**\n\`\`\`\n${code}\n\`\`\`\n\n`;
    }
    setCommentText(text.trim());
    document.getElementById('comment-box-area')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleMerge = async () => {
    setMerging(true);
    try {
      const res = await axios.post(`${API}/prs/${prNumber}/merge`, {
        repo_url: repoUrl,
        project_id: projectId,
        commit_message: mergeMsg || `Merged PR #${prNumber} via MergeMind`,
      });
      notify('success', `PR merged successfully (${res.data.sha?.slice(0, 7)}).`);
      setConfirmMergeOpen(false);
      fetchPR();
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Merge failed.');
    } finally {
      setMerging(false);
    }
  };

  const handlePostComment = async () => {
    if (!commentText.trim()) return;
    setPostingComment(true);
    try {
      await axios.post(`${API}/prs/${prNumber}/comment`, {
        repo_url: repoUrl,
        project_id: projectId,
        comment: commentText,
      });
      notify('success', 'Comment posted to GitHub.');
      setCommentText('');
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to post comment.');
    } finally {
      setPostingComment(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 text-[#111111] animate-spin" />
          <p className="text-xs text-[#6B7280]">Loading pull request...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 sm:p-10 max-w-4xl mx-auto">
        <button
          type="button"
          onClick={() => navigate('/dashboard/all-prs')}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#6B7280] hover:text-[#111111] mb-6"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Pull Requests
        </button>
        <div className="rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] p-8 text-center">
          <XCircle className="w-8 h-8 text-[#111111] mx-auto mb-3" />
          <p className="text-sm font-medium text-[#111111]">{error}</p>
        </div>
      </div>
    );
  }

  const isMerged = pr?.status === 'MERGED';
  const isClosed = pr?.status === 'CLOSED';
  const canMerge = !isMerged && !isClosed && pr?.mergeable !== false;
  const tabs = ['overview', 'changes', 'commits', 'analysis'];

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-5xl mx-auto space-y-6">
      <button
        type="button"
        onClick={() => navigate('/dashboard/all-prs')}
        className="inline-flex items-center gap-2 text-xs font-medium text-[#6B7280] hover:text-[#111111]"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> All Pull Requests
      </button>

      {/* Header */}
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] text-xs font-medium text-[#111111]">
            {pr?.status}
          </span>
          {pr?.agent_priority && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                pr.agent_priority === 'HIGH'
                  ? 'bg-[#111111] text-white'
                  : 'border border-[#E5E5E5] bg-white text-[#111111]'
              }`}
            >
              {pr.agent_priority} Priority
            </span>
          )}
          {pr?.agent_has_errors && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#111111] text-white text-xs font-medium">
              <AlertTriangle className="w-3 h-3" /> Issues Found
            </span>
          )}
          {pr?.agent_status === 'PENDING_APPROVAL' && !pr?.agent_has_errors && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] text-xs font-medium text-[#111111]">
              <Clock className="w-3 h-3" /> Awaiting Approval
            </span>
          )}
        </div>

        <h1 className="text-2xl font-semibold text-[#111111] mb-2">
          #{pr?.pr_number} {pr?.title}
        </h1>

        <div className="flex flex-wrap items-center gap-4 text-xs text-[#6B7280]">
          <span>
            Author: <strong className="text-[#111111]">{pr?.author}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5" />
            <code className="bg-[#F8F8F8] border border-[#E5E5E5] px-1.5 py-0.5 rounded text-[#111111]">
              {pr?.head_branch}
            </code>
            <span>→</span>
            <code className="bg-[#F8F8F8] border border-[#E5E5E5] px-1.5 py-0.5 rounded text-[#111111]">
              {pr?.base_branch}
            </code>
          </span>
          {pr?.github_url && (
            <a
              href={pr.github_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[#111111] hover:underline"
            >
              <ExternalLink className="w-3.5 h-3.5" /> View on GitHub
            </a>
          )}
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#E5E5E5] bg-white p-4 text-center">
          <p className="text-xl font-semibold text-[#111111]">{pr?.changed_files?.length || 0}</p>
          <p className="text-xs text-[#6B7280] mt-0.5">Files Changed</p>
        </div>
        <div className="rounded-xl border border-[#E5E5E5] bg-white p-4 text-center">
          <p className="text-xl font-semibold text-[#111111]">+{pr?.additions || 0}</p>
          <p className="text-xs text-[#6B7280] mt-0.5">Additions</p>
        </div>
        <div className="rounded-xl border border-[#E5E5E5] bg-white p-4 text-center">
          <p className="text-xl font-semibold text-[#6B7280]">−{pr?.deletions || 0}</p>
          <p className="text-xs text-[#6B7280] mt-0.5">Deletions</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-[#F8F8F8] border border-[#E5E5E5] rounded-lg">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setActiveTab(t)}
            className={`capitalize py-2 px-3 rounded-md text-xs font-medium transition-colors ${
              activeTab === t ? 'bg-[#111111] text-white' : 'text-[#6B7280] hover:text-[#111111]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[#E5E5E5] bg-white p-6">
            <h3 className="text-sm font-semibold text-[#111111] mb-3 flex items-center gap-2">
              <MessageSquare className="w-4 h-4" /> Description
            </h3>
            {pr?.body ? (
              <p className="text-sm text-[#111111] whitespace-pre-wrap leading-relaxed">{pr.body}</p>
            ) : (
              <p className="text-xs text-[#6B7280]">No pull request description provided.</p>
            )}
          </div>

          {pr?.changed_files?.length > 0 && (
            <div className="rounded-xl border border-[#E5E5E5] bg-white p-6">
              <h3 className="text-sm font-semibold text-[#111111] mb-4 flex items-center gap-2">
                <FileCode2 className="w-4 h-4" /> Changed Files
              </h3>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {pr.changed_files.map((f, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between py-2 px-3 rounded-lg bg-[#F8F8F8] border border-[#E5E5E5] text-xs"
                  >
                    <span className="font-mono text-[#111111] truncate mr-4">{f.filename}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[#111111] font-medium">+{f.additions}</span>
                      <span className="text-[#6B7280] font-medium">−{f.deletions}</span>
                      <span className="px-2 py-0.5 rounded-full border border-[#E5E5E5] bg-white text-[11px] text-[#111111]">
                        {f.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Merge Controls */}
          <div className="rounded-xl border border-[#E5E5E5] bg-white p-6">
            <h3 className="text-sm font-semibold text-[#111111] mb-4 flex items-center gap-2">
              <GitMerge className="w-4 h-4" /> Merge Controls
            </h3>

            {isMerged ? (
              <div className="flex items-center gap-3 p-4 bg-[#F8F8F8] rounded-lg border border-[#E5E5E5]">
                <CheckCircle2 className="w-4 h-4 text-[#111111]" />
                <p className="text-xs font-medium text-[#111111]">This pull request is merged.</p>
              </div>
            ) : isClosed ? (
              <div className="flex items-center gap-3 p-4 bg-[#F8F8F8] rounded-lg border border-[#E5E5E5]">
                <XCircle className="w-4 h-4 text-[#6B7280]" />
                <p className="text-xs text-[#6B7280]">This pull request was closed without merging.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {pr?.agent_has_errors && (
                  <div className="p-3.5 rounded-lg bg-[#F8F8F8] border border-[#111111] flex items-center gap-2.5 text-xs text-[#111111]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>AI review flagged issues. Inspect the Analysis tab before merging.</span>
                  </div>
                )}
                <input
                  type="text"
                  placeholder={`Merge PR #${prNumber} via MergeMind`}
                  value={mergeMsg}
                  onChange={(e) => setMergeMsg(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#E5E5E5] bg-white text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
                />
                <button
                  type="button"
                  onClick={() => setConfirmMergeOpen(true)}
                  disabled={merging || !canMerge}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-40 text-white text-sm font-medium transition-colors"
                >
                  <GitMerge className="w-4 h-4" />
                  Merge Pull Request
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CHANGES */}
      {activeTab === 'changes' && (
        <div className="rounded-xl border border-[#E5E5E5] bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDiff(!showDiff)}
            className="w-full flex items-center justify-between p-4 text-left hover:bg-[#F8F8F8] transition-colors"
          >
            <span className="text-sm font-semibold text-[#111111] flex items-center gap-2">
              <FileCode2 className="w-4 h-4" /> Unified Diff
            </span>
            {showDiff ? <ChevronDown className="w-4 h-4 text-[#6B7280]" /> : <ChevronRight className="w-4 h-4 text-[#6B7280]" />}
          </button>
          {showDiff && (
            <div className="border-t border-[#E5E5E5] p-4 overflow-x-auto bg-[#F8F8F8]">
              {pr?.diff ? (
                <pre className="text-xs font-mono leading-relaxed text-[#111111] whitespace-pre">
                  {pr.diff.split('\n').map((line, i) => (
                    <div
                      key={i}
                      className={`px-2 py-0.5 ${
                        line.startsWith('+') && !line.startsWith('+++')
                          ? 'bg-white font-semibold border-l-2 border-[#111111]'
                          : line.startsWith('-') && !line.startsWith('---')
                          ? 'bg-[#E5E5E5]/60 text-[#6B7280] border-l-2 border-[#6B7280]'
                          : line.startsWith('@@')
                          ? 'bg-[#111111] text-white'
                          : ''
                      }`}
                    >
                      {line}
                    </div>
                  ))}
                </pre>
              ) : (
                <p className="text-xs text-[#6B7280] text-center py-8">
                  No diff available. Ensure a valid repository token is configured.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* COMMITS */}
      {activeTab === 'commits' && (
        <div className="rounded-xl border border-[#E5E5E5] bg-white p-6">
          <h3 className="text-sm font-semibold text-[#111111] mb-4 flex items-center gap-2">
            <GitCommit className="w-4 h-4" /> Commits ({pr?.commits?.length || 0})
          </h3>
          {pr?.commits?.length === 0 ? (
            <p className="text-xs text-[#6B7280] text-center py-8">No commit history available.</p>
          ) : (
            <div className="space-y-2.5">
              {pr?.commits?.map((c, i) => (
                <div
                  key={i}
                  className="flex items-start gap-3 p-3 rounded-lg bg-[#F8F8F8] border border-[#E5E5E5]"
                >
                  <GitCommit className="w-4 h-4 text-[#111111] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#111111] truncate">{c.message}</p>
                    <div className="flex items-center gap-3 mt-1 text-[11px] text-[#6B7280]">
                      <code className="bg-white border border-[#E5E5E5] px-1.5 py-0.5 rounded text-[#111111]">
                        {c.sha}
                      </code>
                      <span>{c.author}</span>
                      {c.date && <span>{new Date(c.date).toLocaleDateString()}</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ANALYSIS */}
      {activeTab === 'analysis' && (
        <div className="space-y-5">
          <div className="flex items-start gap-3 p-4 rounded-xl bg-[#F8F8F8] border border-[#E5E5E5]">
            <Lock className="w-4 h-4 text-[#111111] shrink-0 mt-0.5" />
            <p className="text-xs text-[#6B7280] leading-relaxed">
              <strong className="text-[#111111]">Private Workspace Analysis:</strong> Review findings remain strictly inside your isolated MergeMind workspace until you explicitly post a comment below.
            </p>
          </div>

          <div className="rounded-xl border border-[#E5E5E5] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#111111]">AI Review &amp; Risk Summary</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchPR}
                  aria-label="Refresh analysis"
                  className="p-2 rounded-lg border border-[#E5E5E5] hover:bg-[#F8F8F8] text-[#111111]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-xs font-medium"
                >
                  {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                  {analyzing ? 'Analyzing...' : 'Re-analyze PR'}
                </button>
              </div>
            </div>

            {!pr?.agent_priority && !pr?.agent_has_errors ? (
              <div className="text-center py-10">
                <p className="text-sm font-medium text-[#111111] mb-1">No analysis completed yet</p>
                <p className="text-xs text-[#6B7280] mb-4">
                  Run the orchestrator to classify risk and inspect diffs against your codebase graph.
                </p>
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={analyzing}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] text-white text-xs font-medium"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Run Analysis
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Priority */}
                <div className="p-5 rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-lg bg-[#111111] text-white flex items-center justify-center shrink-0">
                      {pr.agent_priority === 'HIGH' ? (
                        <ShieldAlert className="w-4 h-4" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                    </div>
                    <div>
                      <span className="inline-block px-2 py-0.5 rounded bg-[#111111] text-white text-[10px] font-semibold uppercase tracking-wider mb-1.5">
                        {pr.agent_priority} PRIORITY
                      </span>
                      <p className="text-xs text-[#111111] leading-relaxed">
                        {pr.agent_priority_reason || 'Evaluated against repository dependency graph and static rules.'}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full border border-[#E5E5E5] bg-white text-[11px] font-medium text-[#111111] shrink-0">
                    {pr.agent_status || 'READY'}
                  </span>
                </div>

                {/* Issues */}
                <div className="p-5 rounded-xl border border-[#E5E5E5] bg-white space-y-3">
                  <div className="flex items-center gap-2.5">
                    {pr.agent_has_errors ? (
                      <AlertTriangle className="w-4 h-4 text-[#111111]" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-[#111111]" />
                    )}
                    <h4 className="text-sm font-semibold text-[#111111]">
                      {pr.agent_has_errors ? 'Issues Detected' : 'No Blocking Defects Detected'}
                    </h4>
                  </div>

                  {pr.agent_has_errors && getIssues().length > 0 && (
                    <div className="space-y-2 pt-1">
                      {getIssues().map((issue, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2.5 text-xs text-[#111111] bg-[#F8F8F8] border border-[#E5E5E5] p-3 rounded-lg"
                        >
                          <span className="w-5 h-5 rounded-full bg-[#111111] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="leading-relaxed">{issue}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fix Steps & Snippet */}
                {(pr.agent_has_errors || pr.agent_fix) && (
                  <div className="p-5 rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E5E5]">
                      <div className="flex items-center gap-2">
                        <Wrench className="w-4 h-4 text-[#111111]" />
                        <h4 className="text-sm font-semibold text-[#111111]">Suggested Fixes</h4>
                      </div>
                      <button
                        type="button"
                        onClick={handleUseFixInComment}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-gray-100 text-xs font-medium text-[#111111]"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        Insert into Comment
                      </button>
                    </div>

                    {getFixSteps().length > 0 && (
                      <div className="space-y-2">
                        {getFixSteps().map((step, idx) => (
                          <div
                            key={idx}
                            className="flex items-start gap-3 p-3 rounded-lg bg-white border border-[#E5E5E5] text-xs text-[#111111]"
                          >
                            <span className="w-5 h-5 rounded bg-[#111111] text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="leading-relaxed">{step}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {getFixCode() && (
                      <div className="rounded-xl border border-[#111111] overflow-hidden">
                        <div className="bg-[#111111] text-white px-4 py-2.5 flex items-center justify-between text-xs">
                          <span className="font-mono flex items-center gap-2">
                            <Code className="w-3.5 h-3.5" /> Suggested Patch
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyCode(getFixCode())}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-xs"
                          >
                            {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedCode ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <div className="bg-[#111111]/95 p-4 overflow-x-auto">
                          <pre className="text-xs font-mono text-white leading-relaxed whitespace-pre">
                            {getFixCode()}
                          </pre>
                        </div>
                      </div>
                    )}

                    {pr.agent_fix && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowFullRaw(!showFullRaw)}
                          className="text-xs font-medium text-[#6B7280] hover:text-[#111111] inline-flex items-center gap-1"
                        >
                          {showFullRaw ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          {showFullRaw ? 'Hide Detailed Rationale' : 'Show Detailed Rationale'}
                        </button>
                        {showFullRaw && (
                          <div className="mt-2 p-4 bg-white border border-[#E5E5E5] rounded-lg">
                            <pre className="text-xs font-mono text-[#111111] whitespace-pre-wrap leading-relaxed">
                              {pr.agent_fix}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Manual Comment Box */}
          <div id="comment-box-area" className="rounded-xl border border-[#E5E5E5] bg-white p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111111]">Post Review Comment to GitHub</h3>
              {(pr?.agent_has_errors || pr?.agent_fix) && (
                <button
                  type="button"
                  onClick={handleUseFixInComment}
                  className="text-xs font-medium text-[#111111] underline hover:no-underline"
                >
                  Fill with Suggested Fix
                </button>
              )}
            </div>
            <textarea
              rows={4}
              placeholder="Write a review comment for this pull request..."
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              className="w-full p-3.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-mono text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#6B7280]">{commentText.length} characters</span>
              <button
                type="button"
                onClick={handlePostComment}
                disabled={postingComment || !commentText.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-xs font-medium"
              >
                {postingComment && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {postingComment ? 'Posting...' : 'Post to GitHub'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmMergeOpen}
        title={`Merge Pull Request #${prNumber}?`}
        description="This action will merge the pull request directly into the base branch on GitHub."
        confirmLabel="Confirm Merge"
        loading={merging}
        onConfirm={handleMerge}
        onCancel={() => setConfirmMergeOpen(false)}
      />
    </div>
  );
}
