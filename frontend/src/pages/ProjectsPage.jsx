import { useEffect, useState } from 'react';
import {
  FolderGit2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  ExternalLink,
  Check,
  Loader2,
  Key,
} from 'lucide-react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, EmptyState, SkeletonTable, useToast } from '../components/ui';

const BRAIN_API = 'http://localhost:8000/api/brain';

export default function ProjectsPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeProjectId, setActiveProjectId] = useState(() => localStorage.getItem('mm_project_id') || '');
  const [reindexingId, setReindexingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchProjects = async () => {
    setLoading(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.get(`${BRAIN_API}/projects`, { headers });
      setProjects(res.data);
    } catch {
      notify('error', 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProjects();
  }, [token]);

  const handleSelectActive = (proj) => {
    setActiveProjectId(proj.project_id);
    localStorage.setItem('mm_project_id', proj.project_id);
    localStorage.setItem('mm_repo_url', proj.repository_url);
    localStorage.setItem('mm_project_name', proj.name);
    notify('success', `Active project switched to ${proj.name}.`);
  };

  const handleReindex = async (proj) => {
    setReindexingId(proj.project_id);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      await axios.post(
        `${BRAIN_API}/index`,
        {
          project_name: proj.name,
          repository_url: proj.repository_url,
          project_id: proj.project_id,
        },
        { headers }
      );
      notify('success', `Re-indexing started for ${proj.name}.`);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to start re-indexing.');
    } finally {
      setReindexingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      await axios.delete(`${BRAIN_API}/projects/${encodeURIComponent(deleteTarget.project_id)}`, {
        headers,
      });
      if (activeProjectId === deleteTarget.project_id) {
        localStorage.removeItem('mm_project_id');
        localStorage.removeItem('mm_repo_url');
        localStorage.removeItem('mm_project_name');
        setActiveProjectId('');
      }
      setProjects((prev) => prev.filter((p) => p.project_id !== deleteTarget.project_id));
      notify('success', `Project "${deleteTarget.name}" removed.`);
      setDeleteTarget(null);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to delete project.');
    } finally {
      setDeleting(false);
    }
  };

  const filtered = projects.filter(
    (p) =>
      p.name?.toLowerCase().includes(search.toLowerCase()) ||
      p.repository_url?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">
            Projects &amp; Repositories
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Manage isolated repository graphs, tokens, and indexing schedules.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/setup')}
          className="inline-flex items-center gap-2 bg-[#111111] hover:bg-black/85 text-white text-xs font-medium px-4 py-2.5 rounded-lg transition-colors w-fit"
        >
          <Plus className="w-4 h-4" />
          Connect Repository
        </button>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search projects by name or URL..."
          className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-[#E5E5E5] bg-white text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
        />
      </div>

      {/* Content */}
      {loading ? (
        <SkeletonTable rows={3} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FolderGit2}
          title={search ? 'No matching projects' : 'No projects connected'}
          description={
            search
              ? `No projects match "${search}".`
              : 'Connect a GitHub repository to create your first isolated project graph.'
          }
          action={
            !search && (
              <button
                type="button"
                onClick={() => navigate('/setup')}
                className="inline-flex items-center gap-2 bg-[#111111] text-white text-xs font-medium px-4 py-2.5 rounded-lg"
              >
                <Plus className="w-4 h-4" />
                Connect Repository
              </button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((proj) => {
            const isActive = proj.project_id === activeProjectId;
            return (
              <div
                key={proj.project_id}
                className={`rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isActive ? 'border-[#111111] bg-[#F8F8F8]' : 'border-[#E5E5E5] bg-white'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-[#111111] truncate">{proj.name}</h3>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#111111] text-white text-[10px] font-medium">
                            <Check className="w-2.5 h-2.5" /> Active
                          </span>
                        )}
                      </div>
                      <a
                        href={proj.repository_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-[#6B7280] hover:text-[#111111] mt-1 break-all"
                      >
                        <span className="truncate max-w-xs">{proj.repository_url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>

                    {proj.has_token && (
                      <span
                        title="Encrypted GitHub token stored"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E5E5E5] bg-white text-[11px] text-[#6B7280] shrink-0"
                      >
                        <Key className="w-3 h-3" /> Token
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#6B7280] mt-3">
                    <span>ID: {proj.project_id}</span>
                    <span>
                      Last indexed:{' '}
                      {proj.last_indexed_at
                        ? new Date(proj.last_indexed_at).toLocaleString()
                        : 'Pending'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5E5E5]">
                  <div className="flex items-center gap-2">
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => handleSelectActive(proj)}
                        className="px-3 py-1.5 rounded-lg bg-[#111111] text-white text-xs font-medium hover:bg-black/85 transition-colors"
                      >
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleReindex(proj)}
                      disabled={reindexingId === proj.project_id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] text-xs font-medium text-[#111111] transition-colors"
                    >
                      {reindexingId === proj.project_id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      Re-index
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(proj)}
                    aria-label={`Delete project ${proj.name}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#111111] hover:text-white text-xs font-medium text-[#6B7280] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete project and isolated data?"
        description={`This will permanently remove "${deleteTarget?.name}", its Neo4j codebase graph, uploaded architecture documents, and vector embeddings.`}
        confirmLabel="Delete Project"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
