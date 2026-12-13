import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  AlertCircle,
  GitPullRequest,
  Loader2,
  FileCode2,
  FileText,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  FolderGit2,
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { EmptyState, SkeletonTable, useToast } from '../components/ui';

const BRAIN_API = 'http://localhost:8000/api/brain';

export default function DashboardHome() {
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [jobStatus, setJobStatus] = useState(null);
  const [repoUrl, setRepoUrl] = useState(() => localStorage.getItem('mm_repo_url') || '');
  const [projectId, setProjectId] = useState(() => localStorage.getItem('mm_project_id') || '');
  const [availableProjects, setAvailableProjects] = useState([]);
  const [reindexing, setReindexing] = useState(false);

  const [dashboardData, setDashboardData] = useState({
    active_prs: [],
    stats: { total_prs: 0, active_prs: 0, total_files: 0, total_entities: 0, total_docs: 0 },
  });

  // 1. Fetch user's own projects
  useEffect(() => {
    let active = true;
    const fetchProjects = async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await axios.get(`${BRAIN_API}/projects`, { headers });
        if (!active) return;
        setAvailableProjects(res.data);

        if (res.data.length > 0) {
          const current = res.data.find(
            (p) => p.project_id === projectId || p.repository_url === repoUrl
          );
          const chosen = current || res.data[0];
          setRepoUrl(chosen.repository_url);
          setProjectId(chosen.project_id);
          localStorage.setItem('mm_repo_url', chosen.repository_url);
          localStorage.setItem('mm_project_id', chosen.project_id);
          localStorage.setItem('mm_project_name', chosen.name);
        } else {
          setRepoUrl('');
          setProjectId('');
          localStorage.removeItem('mm_repo_url');
          localStorage.removeItem('mm_project_id');
          localStorage.removeItem('mm_project_name');
        }
      } catch (err) {
        console.error('Failed to load user projects', err);
      } finally {
        if (active) setLoadingProjects(false);
      }
    };
    fetchProjects();
    return () => {
      active = false;
    };
  }, [token]);

  // 2. Poll indexing status for current project
  useEffect(() => {
    if (!projectId && !repoUrl) return;
    const poll = async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const params = new URLSearchParams();
        if (projectId) params.set('project_id', projectId);
        if (repoUrl) params.set('repo_url', repoUrl);
        const res = await axios.get(`${BRAIN_API}/status/latest?${params.toString()}`, { headers });
        setJobStatus(res.data);
      } catch {
        // ignore polling transient errors
      }
    };
    poll();
    const interval = setInterval(poll, 3500);
    return () => clearInterval(interval);
  }, [projectId, repoUrl, token]);

  // 3. Poll dashboard stats & PRs
  useEffect(() => {
    if (!projectId && !repoUrl) {
      setLoadingDashboard(false);
      return;
    }
    const fetchDashboard = async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const params = new URLSearchParams();
        if (projectId) params.set('project_id', projectId);
        if (repoUrl) params.set('repo_url', repoUrl);

        const res = await axios.get(`${BRAIN_API}/dashboard?${params.toString()}`, { headers });
        setDashboardData(res.data);
      } catch {
        // ignore
      } finally {
        setLoadingDashboard(false);
      }
    };
    fetchDashboard();
    const interval = setInterval(fetchDashboard, 4000);
    return () => clearInterval(interval);
  }, [repoUrl, projectId, token]);

  const handleReindex = async () => {
    if (!projectId || !repoUrl) return;
    setReindexing(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const activeProj = availableProjects.find((p) => p.project_id === projectId);
      await axios.post(
        `${BRAIN_API}/index`,
        {
          project_name: activeProj?.name || 'Project',
          repository_url: repoUrl,
          project_id: projectId,
        },
        { headers }
      );
      notify('success', 'Repository re-indexing queued.');
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to start re-indexing.');
    } finally {
      setReindexing(false);
    }
  };

  const statCards = [
    { label: 'Total Pull Requests', value: dashboardData.stats?.total_prs || 0, sub: 'Tracked in graph', icon: GitPullRequest },
    { label: 'Open PRs', value: dashboardData.stats?.active_prs || 0, sub: 'Awaiting integration', icon: Clock },
    { label: 'Indexed Files', value: dashboardData.stats?.total_files || 0, sub: 'Repository nodes', icon: FileCode2 },
    { label: 'Architecture Docs', value: dashboardData.stats?.total_docs || 0, sub: 'RAG embedded', icon: FileText },
  ];

  const activePRs = dashboardData.active_prs || [];
  const firstName = user?.username?.split(' ')[0] || 'there';

  if (!loadingProjects && availableProjects.length === 0) {
    return (
      <div className="p-6 sm:p-10 max-w-4xl mx-auto">
        <EmptyState
          icon={FolderGit2}
          title="No repositories connected yet"
          description="Connect a GitHub repository or upload architecture documentation to start building your isolated MergeMind workspace."
          action={
            <button
              type="button"
              onClick={() => navigate('/setup')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#111111] text-white text-sm font-medium hover:bg-black/85 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Connect First Repository
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-6xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">
            Overview, {firstName}
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Repository knowledge graph and automated pull request intelligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableProjects.length > 0 && (
            <select
              aria-label="Select active project"
              value={projectId || ''}
              onChange={(e) => {
                const proj = availableProjects.find((p) => p.project_id === e.target.value);
                if (proj) {
                  setLoadingDashboard(true);
                  setRepoUrl(proj.repository_url);
                  setProjectId(proj.project_id);
                  localStorage.setItem('mm_repo_url', proj.repository_url);
                  localStorage.setItem('mm_project_id', proj.project_id);
                  localStorage.setItem('mm_project_name', proj.name);
                }
              }}
              className="bg-white border border-[#E5E5E5] rounded-lg px-3 py-2 text-xs font-medium text-[#111111] focus:outline-none focus:border-[#111111]"
            >
              {availableProjects.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleReindex}
            disabled={reindexing || !projectId}
            className="inline-flex items-center gap-1.5 border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] disabled:opacity-50 text-[#111111] rounded-lg px-3 py-2 text-xs font-medium transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reindexing ? 'animate-spin' : ''}`} />
            Re-index
          </button>

          <button
            type="button"
            onClick={() => navigate('/setup')}
            className="inline-flex items-center gap-1.5 bg-[#111111] hover:bg-black/85 text-white rounded-lg px-3.5 py-2 text-xs font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Project
          </button>
        </div>
      </div>

      {/* Indexing Status Card */}
      {jobStatus && jobStatus.status && jobStatus.status !== 'IDLE' && (
        <div className="rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] p-5">
          <div className="flex items-center justify-between gap-4 mb-3">
            <div className="flex items-center gap-3 min-w-0">
              {jobStatus.status === 'COMPLETED' ? (
                <CheckCircle2 className="w-4 h-4 text-[#111111] shrink-0" />
              ) : jobStatus.status === 'FAILED' ? (
                <AlertCircle className="w-4 h-4 text-[#111111] shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-[#111111] animate-spin shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#111111]">
                  {jobStatus.status === 'COMPLETED'
                    ? 'Repository indexed and pull requests synchronized'
                    : jobStatus.status === 'FAILED'
                    ? 'Indexing failed — retry or verify repository access'
                    : jobStatus.status === 'ANALYZING_PRS'
                    ? 'Scanning open pull requests...'
                    : 'Indexing codebase entities into Neo4j...'}
                </p>
                <p className="text-xs text-[#6B7280] truncate">{repoUrl}</p>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#111111] shrink-0">
              {jobStatus.progress ?? 0}%
            </span>
          </div>

          <div className="w-full bg-[#E5E5E5] rounded-full h-1.5 overflow-hidden">
            <div
              className="h-full bg-[#111111] transition-all duration-300"
              style={{ width: `${jobStatus.progress ?? 0}%` }}
            />
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-3 text-xs text-[#6B7280]">
            <span>{jobStatus.files_discovered ?? 0} files discovered</span>
            <span>{jobStatus.files_processed ?? 0} processed</span>
            <span>{jobStatus.nodes_created ?? 0} graph nodes</span>
            <span>{jobStatus.relationships_created ?? 0} relationships</span>
            {jobStatus.prs_discovered > 0 && <span>{jobStatus.prs_discovered} PRs discovered</span>}
          </div>
        </div>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-[#E5E5E5] bg-white p-5 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="w-8 h-8 rounded-lg border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center">
                <card.icon className="w-4 h-4 text-[#111111]" />
              </div>
              <span className="text-2xl font-semibold tracking-tight text-[#111111]">{card.value}</span>
            </div>
            <div>
              <p className="text-xs font-medium text-[#111111]">{card.label}</p>
              <p className="text-[11px] text-[#6B7280] mt-0.5">{card.sub}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Live PR Intelligence Table */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#111111]">Pull Request Intelligence</h2>
            <p className="text-xs text-[#6B7280]">
              Automated priority classification, risk triggers, and review readiness.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/dashboard/all-prs')}
            className="text-xs font-medium text-[#111111] underline hover:no-underline"
          >
            View all PRs
          </button>
        </div>

        {loadingDashboard ? (
          <SkeletonTable rows={4} />
        ) : activePRs.length === 0 ? (
          <EmptyState
            icon={GitPullRequest}
            title="No pull requests found"
            description="Open a pull request on the connected repository or run Re-index to synchronize existing open PRs."
          />
        ) : (
          <div className="rounded-xl border border-[#E5E5E5] bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E5] bg-[#F8F8F8]">
                    <th className="py-3 px-5 text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">
                      Pull Request
                    </th>
                    <th className="py-3 px-5 text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">
                      Priority &amp; Trigger
                    </th>
                    <th className="py-3 px-5 text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">
                      Verification
                    </th>
                    <th className="py-3 px-5 text-[11px] font-semibold text-[#6B7280] uppercase tracking-wider">
                      Date
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] text-sm">
                  {activePRs.map((pr) => {
                    const isHigh = pr.priority?.toUpperCase() === 'HIGH';
                    const isAnalyzing =
                      pr.agent_status === 'ANALYZING' || pr.priority === 'ANALYZING...';

                    return (
                      <tr
                        key={`${pr.id}-${pr.pr_number}`}
                        onClick={() => navigate(`/dashboard/pr/${pr.pr_number || pr.id}`)}
                        className="hover:bg-[#F8F8F8] transition-colors cursor-pointer"
                      >
                        <td className="py-4 px-5">
                          <div className="flex items-center gap-3">
                            <div className="w-7 h-7 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center text-[#111111] font-semibold text-xs shrink-0">
                              {pr.author?.charAt(0)?.toUpperCase() || '?'}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[#111111] text-xs truncate max-w-md">
                                #{pr.pr_number || pr.id} {pr.title}
                              </p>
                              <p className="text-[11px] text-[#6B7280]">by {pr.author}</p>
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-5">
                          {isAnalyzing ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] text-xs text-[#6B7280]">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              Evaluating
                            </span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium w-fit ${
                                  isHigh
                                    ? 'bg-[#111111] text-white'
                                    : 'border border-[#E5E5E5] bg-[#F8F8F8] text-[#111111]'
                                }`}
                              >
                                {isHigh ? (
                                  <ShieldAlert className="w-3 h-3" />
                                ) : (
                                  <ShieldCheck className="w-3 h-3" />
                                )}
                                {isHigh ? 'High Priority' : 'Low Priority'}
                              </span>
                              {pr.priority_reason && (
                                <span
                                  className="text-[11px] text-[#6B7280] truncate max-w-xs"
                                  title={pr.priority_reason}
                                >
                                  {pr.priority_reason}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-4 px-5">
                          {pr.has_errors ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#111111] text-white text-xs font-medium">
                              <AlertCircle className="w-3 h-3" />
                              Issues Detected
                            </span>
                          ) : isAnalyzing ? (
                            <span className="text-xs text-[#6B7280] inline-flex items-center gap-1.5">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              Running
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#E5E5E5] bg-white text-[#111111] text-xs font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              Verified
                            </span>
                          )}
                        </td>

                        <td className="py-4 px-5 text-xs text-[#6B7280] whitespace-nowrap">
                          {pr.timestamp ? new Date(pr.timestamp).toLocaleDateString() : 'Recent'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
