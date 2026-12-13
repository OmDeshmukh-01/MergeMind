import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  GitPullRequest,
  Search,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Clock,
  GitMerge,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import { EmptyState, SkeletonTable } from '../components/ui';

const API = 'http://localhost:8000/api';
const STATUS_FILTERS = ['All', 'OPEN', 'MERGED', 'CLOSED'];

export default function AllPRsPage() {
  const navigate = useNavigate();
  const repoUrl = localStorage.getItem('mm_repo_url') || '';
  const projectId = localStorage.getItem('mm_project_id') || '';

  const [prs, setPrs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [refreshing, setRefreshing] = useState(false);

  const fetchPRs = async (silent = false) => {
    if (!projectId && !repoUrl) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    else setRefreshing(true);

    try {
      const headers = {};
      const token = localStorage.getItem('mm_token');
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const params = new URLSearchParams();
      if (repoUrl) params.set('repo_url', repoUrl);
      if (projectId) params.set('project_id', projectId);
      if (statusFilter !== 'All') params.set('status', statusFilter);

      const res = await axios.get(`${API}/prs?${params.toString()}`, { headers });
      setPrs(res.data.prs || []);
    } catch (err) {
      console.error('Failed to fetch PRs', err);
      setPrs([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchPRs();
    const interval = setInterval(() => fetchPRs(true), 4500);
    return () => clearInterval(interval);
  }, [repoUrl, projectId, statusFilter]);

  const filtered = prs.filter(
    (pr) =>
      pr.title?.toLowerCase().includes(search.toLowerCase()) ||
      pr.author?.toLowerCase().includes(search.toLowerCase()) ||
      String(pr.id).includes(search)
  );

  const statusIcon = (status) => {
    if (status === 'OPEN') return <Clock className="w-3.5 h-3.5" />;
    if (status === 'MERGED') return <GitMerge className="w-3.5 h-3.5" />;
    if (status === 'CLOSED') return <XCircle className="w-3.5 h-3.5" />;
    return <GitPullRequest className="w-3.5 h-3.5" />;
  };

  const stats = {
    total: prs.length,
    open: prs.filter((p) => p.status === 'OPEN').length,
    merged: prs.filter((p) => p.status === 'MERGED').length,
    errors: prs.filter((p) => p.has_errors).length,
  };

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">Pull Requests</h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            {repoUrl ? repoUrl.split('/').slice(-2).join('/') : 'No active repository'} ·{' '}
            {stats.total} total
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchPRs(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#111111] bg-white border border-[#E5E5E5] rounded-lg hover:bg-[#F8F8F8] transition-colors w-fit"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total', value: stats.total },
          { label: 'Open', value: stats.open },
          { label: 'Merged', value: stats.merged },
          { label: 'Flagged Issues', value: stats.errors },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] p-4">
            <p className="text-2xl font-semibold text-[#111111]">{s.value}</p>
            <p className="text-xs text-[#6B7280] mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B7280]" />
          <input
            type="text"
            placeholder="Search by title, author, or PR number..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-[#E5E5E5] bg-white text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
          />
        </div>

        <div className="flex gap-1 p-1 bg-[#F8F8F8] border border-[#E5E5E5] rounded-lg">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStatusFilter(f)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === f
                  ? 'bg-[#111111] text-white'
                  : 'text-[#6B7280] hover:text-[#111111]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* PR List */}
      {loading ? (
        <SkeletonTable rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={GitPullRequest}
          title="No pull requests found"
          description={
            search
              ? `No pull requests match "${search}".`
              : 'No pull requests match the selected filter for this project.'
          }
        />
      ) : (
        <div className="rounded-xl border border-[#E5E5E5] bg-white divide-y divide-[#E5E5E5]">
          {filtered.map((pr) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => navigate(`/dashboard/pr/${pr.id}`)}
              className="w-full flex items-center gap-4 px-5 py-4 hover:bg-[#F8F8F8] transition-colors text-left"
            >
              <div className="w-8 h-8 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center text-[#111111] font-semibold text-xs shrink-0">
                {pr.author?.charAt(0)?.toUpperCase() || '?'}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <p className="font-medium text-[#111111] text-sm truncate">
                    #{pr.id} {pr.title}
                  </p>
                  {pr.has_errors ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#111111] shrink-0" title="Issues detected" />
                  ) : pr.agent_status ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#6B7280] shrink-0" title="Verified" />
                  ) : null}
                </div>
                <p className="text-xs text-[#6B7280]">
                  by {pr.author}
                  {pr.head_branch && (
                    <>
                      {' '}
                      · <span className="font-mono">{pr.head_branch}</span>
                    </>
                  )}
                  {pr.timestamp && <> · {new Date(pr.timestamp).toLocaleDateString()}</>}
                </p>
              </div>

              {pr.priority && pr.priority !== 'Normal' && (
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-medium shrink-0 ${
                    pr.priority.toUpperCase() === 'HIGH'
                      ? 'bg-[#111111] text-white'
                      : 'border border-[#E5E5E5] bg-[#F8F8F8] text-[#111111]'
                  }`}
                >
                  {pr.priority}
                </span>
              )}

              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#E5E5E5] bg-white text-xs font-medium text-[#111111] shrink-0">
                {statusIcon(pr.status)}
                {pr.status}
              </span>

              <ChevronRight className="w-4 h-4 text-[#6B7280] shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
