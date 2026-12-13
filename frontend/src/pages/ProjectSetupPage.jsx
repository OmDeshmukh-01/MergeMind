import { useState } from 'react';
import { ArrowLeft, ArrowRight, FolderGit2, Key, Link as LinkIcon, Loader2, AlertCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui';

const BRAIN_API = 'http://localhost:8000/api/brain';

export default function ProjectSetupPage() {
  const { token } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [githubToken, setGithubToken] = useState('');
  const [repos, setRepos] = useState([]);
  const [selectedRepo, setSelectedRepo] = useState(null);
  const [manualRepoUrl, setManualRepoUrl] = useState('');
  const [projectName, setProjectName] = useState('');
  const [inputMode, setInputMode] = useState('manual');
  const [fetchingRepos, setFetchingRepos] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchRepos = async () => {
    if (!githubToken.trim()) {
      setError('Please provide a GitHub Personal Access Token first.');
      return;
    }
    setFetchingRepos(true);
    setError('');
    try {
      const res = await axios.get('https://api.github.com/user/repos?per_page=100&sort=updated', {
        headers: { Authorization: `token ${githubToken.trim()}` },
      });
      setRepos(res.data);
      if (res.data.length > 0) {
        setSelectedRepo(res.data[0]);
        setProjectName(res.data[0].name);
      }
    } catch {
      setError('Failed to fetch repositories. Verify your GitHub access token.');
    } finally {
      setFetchingRepos(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const repoUrl = inputMode === 'manual' ? manualRepoUrl.trim() : selectedRepo?.html_url;
    const pName =
      projectName.trim() ||
      (inputMode === 'manual'
        ? repoUrl.split('/').pop()?.replace('.git', '')
        : selectedRepo?.name);

    if (!repoUrl) {
      setError('Please enter a repository URL or select a repository.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.post(
        `${BRAIN_API}/index`,
        {
          project_name: pName,
          repository_url: repoUrl,
          github_token: githubToken.trim() || undefined,
        },
        { headers }
      );

      localStorage.setItem('mm_job_id', res.data.job_id);
      localStorage.setItem('mm_repo_url', repoUrl);
      localStorage.setItem('mm_project_name', pName);
      if (res.data.project_id) {
        localStorage.setItem('mm_project_id', res.data.project_id);
      }

      notify('success', 'Repository connected and indexing started.');
      navigate('/dashboard');
    } catch (err) {
      const msg = err.response?.data?.detail;
      setError(msg || 'Failed to start indexing. Check the repository URL and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F8F8] flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-xl">
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#6B7280] hover:text-[#111111] mb-4"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
        </button>

        <div className="bg-white border border-[#E5E5E5] rounded-2xl p-8 sm:p-10">
          <div className="mb-8">
            <div className="w-10 h-10 rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center mb-4">
              <FolderGit2 className="w-5 h-5 text-[#111111]" />
            </div>
            <h1 className="text-2xl font-semibold text-[#111111] mb-1.5">Connect Repository</h1>
            <p className="text-sm text-[#6B7280]">
              Index a GitHub repository into your isolated Neo4j graph and enable automated PR review.
            </p>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F8F8F8] border border-[#E5E5E5] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => setInputMode('manual')}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                inputMode === 'manual' ? 'bg-[#111111] text-white' : 'text-[#6B7280] hover:text-[#111111]'
              }`}
            >
              Repository URL
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('fetch');
                if (githubToken && repos.length === 0) fetchRepos();
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                inputMode === 'fetch' ? 'bg-[#111111] text-white' : 'text-[#6B7280] hover:text-[#111111]'
              }`}
            >
              From GitHub Token
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#111111] mb-1.5">
                Project Name (optional)
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. Core API Service"
                className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
              />
            </div>

            {inputMode === 'manual' ? (
              <div>
                <label className="block text-xs font-medium text-[#111111] mb-1.5">
                  GitHub Repository URL
                </label>
                <div className="relative">
                  <LinkIcon className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="url"
                    required
                    value={manualRepoUrl}
                    onChange={(e) => setManualRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repository"
                    className="w-full bg-white border border-[#E5E5E5] rounded-lg pl-10 pr-3.5 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {repos.length === 0 ? (
                  <button
                    type="button"
                    onClick={fetchRepos}
                    disabled={fetchingRepos || !githubToken.trim()}
                    className="w-full flex items-center justify-center gap-2 border border-[#E5E5E5] bg-[#F8F8F8] hover:bg-gray-100 disabled:opacity-50 text-[#111111] text-sm font-medium rounded-lg py-2.5 transition-colors"
                  >
                    {fetchingRepos && <Loader2 className="w-4 h-4 animate-spin" />}
                    {fetchingRepos ? 'Fetching repositories...' : 'Load Repositories from GitHub'}
                  </button>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-[#111111] mb-1.5">
                      Select Repository ({repos.length})
                    </label>
                    <select
                      required
                      value={selectedRepo ? selectedRepo.clone_url : ''}
                      onChange={(e) => {
                        const repo = repos.find((r) => r.clone_url === e.target.value);
                        setSelectedRepo(repo);
                        if (repo) setProjectName(repo.name);
                      }}
                      className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111]"
                    >
                      {repos.map((repo) => (
                        <option key={repo.id} value={repo.clone_url}>
                          {repo.full_name} {repo.private ? '(Private)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="access-token" className="block text-xs font-medium text-[#111111] mb-1.5">
                GitHub Access Token {inputMode === 'manual' ? '(optional for public repos)' : '(required)'}
              </label>
              <div className="relative">
                <Key className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="access-token"
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="w-full bg-white border border-[#E5E5E5] rounded-lg pl-10 pr-3.5 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
                />
              </div>
              <p className="mt-1.5 text-[11px] text-[#6B7280]">
                Tokens are encrypted at rest and never exposed in API responses.
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2.5 bg-[#111111] text-white text-xs rounded-lg px-3.5 py-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              id="setup-submit"
              type="submit"
              disabled={loading || (inputMode === 'manual' ? !manualRepoUrl.trim() : !selectedRepo)}
              className="w-full flex items-center justify-center gap-2 bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-sm font-medium rounded-lg px-4 py-3 transition-colors mt-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Starting Isolated Indexing...
                </>
              ) : (
                <>
                  Index Repository
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
