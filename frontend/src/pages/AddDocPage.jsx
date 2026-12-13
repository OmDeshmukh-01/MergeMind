import { useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  Trash2,
  Download,
  Eye,
  Search,
  X,
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { ConfirmDialog, EmptyState, SkeletonTable, useToast } from '../components/ui';

const BRAIN_API = 'http://localhost:8000/api/brain';

export default function AddDocPage() {
  const { token } = useAuth();
  const { notify } = useToast();

  const [file, setFile] = useState(null);
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const [docs, setDocs] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [search, setSearch] = useState('');
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(() => localStorage.getItem('mm_project_id') || '');
  const [projectName, setProjectName] = useState(() => localStorage.getItem('mm_project_name') || 'Workspace');
  const [repoUrl, setRepoUrl] = useState(() => localStorage.getItem('mm_repo_url') || '');

  const [previewDoc, setPreviewDoc] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef(null);

  useEffect(() => {
    const loadProjects = async () => {
      try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await axios.get(`${BRAIN_API}/projects`, { headers });
        setProjects(res.data);
        if (res.data.length > 0 && !res.data.some((p) => p.project_id === projectId)) {
          const first = res.data[0];
          setProjectId(first.project_id);
          setProjectName(first.name);
          setRepoUrl(first.repository_url);
        }
      } catch {
        // ignore
      }
    };
    loadProjects();
  }, [token]);

  const fetchDocs = async () => {
    setLoadingDocs(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const params = new URLSearchParams();
      if (projectId) params.set('project_id', projectId);
      if (search.trim()) params.set('search', search.trim());

      const res = await axios.get(`${BRAIN_API}/documents?${params.toString()}`, { headers });
      setDocs(res.data);
    } catch {
      setDocs([]);
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    fetchDocs();
  }, [projectId, search, token]);

  const validateSelectedFile = (selected) => {
    if (!selected) return;
    const ext = selected.name.split('.').pop()?.toLowerCase();
    if (!['pdf', 'md'].includes(ext)) {
      setStatus('error');
      setMessage('Unsupported file type. Upload a PDF (.pdf) or Markdown (.md) file.');
      return;
    }
    setFile(selected);
    setStatus('idle');
    setMessage('');
  };

  const handleUpload = async () => {
    if (!file) return;
    setStatus('uploading');
    setMessage('');

    const formData = new FormData();
    formData.append('file', file);
    if (projectId) formData.append('project_id', projectId);
    formData.append('project_name', projectName);
    if (repoUrl) formData.append('repo_url', repoUrl);

    try {
      const headers = { 'Content-Type': 'multipart/form-data' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await axios.post(`${BRAIN_API}/upload-pdf`, formData, { headers });
      setStatus('success');
      setMessage(
        `Processed ${res.data.chunks_processed} chunks into isolated project embeddings.`
      );
      if (res.data.project_id && !projectId) {
        setProjectId(res.data.project_id);
      }
      notify('success', `${file.name} ingested successfully.`);
      fetchDocs();
    } catch (err) {
      setStatus('error');
      const errMsg = err.response?.data?.detail || 'Failed to upload and process document.';
      setMessage(errMsg);
      notify('error', errMsg);
    }
  };

  const handlePreview = async (doc) => {
    setLoadingPreview(true);
    setPreviewDoc({ filename: doc.filename, chunks: [] });
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.get(`${BRAIN_API}/documents/${encodeURIComponent(doc.id)}`, {
        headers,
      });
      setPreviewDoc(res.data);
    } catch {
      notify('error', 'Could not load document preview.');
      setPreviewDoc(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownload = async (doc) => {
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.get(
        `${BRAIN_API}/documents/${encodeURIComponent(doc.id)}/download`,
        { headers, responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', doc.filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Original file unavailable for download.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      await axios.delete(`${BRAIN_API}/documents/${encodeURIComponent(deleteTarget.id)}`, {
        headers,
      });
      setDocs((prev) => prev.filter((d) => d.id !== deleteTarget.id));
      notify('success', `Deleted "${deleteTarget.filename}".`);
      setDeleteTarget(null);
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to delete document.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-6xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">
            Document Management
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            Upload PDF or Markdown specifications for tenant-isolated RAG verification.
          </p>
        </div>

        {projects.length > 0 && (
          <select
            aria-label="Filter documents by project"
            value={projectId}
            onChange={(e) => {
              const chosen = projects.find((p) => p.project_id === e.target.value);
              if (chosen) {
                setProjectId(chosen.project_id);
                setProjectName(chosen.name);
                setRepoUrl(chosen.repository_url);
                localStorage.setItem('mm_project_id', chosen.project_id);
                localStorage.setItem('mm_repo_url', chosen.repository_url);
                localStorage.setItem('mm_project_name', chosen.name);
              }
            }}
            className="bg-white border border-[#E5E5E5] rounded-lg px-3 py-2 text-xs font-medium text-[#111111] focus:outline-none focus:border-[#111111]"
          >
            {projects.map((p) => (
              <option key={p.project_id} value={p.project_id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Upload Dropzone */}
      <div
        className="border-2 border-dashed border-[#E5E5E5] hover:border-[#111111] rounded-2xl bg-[#F8F8F8] p-8 sm:p-10 flex flex-col items-center justify-center text-center transition-colors"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files?.length > 0) validateSelectedFile(e.dataTransfer.files[0]);
        }}
      >
        <div className="w-12 h-12 rounded-xl border border-[#E5E5E5] bg-white flex items-center justify-center mb-4">
          {status === 'uploading' ? (
            <Loader2 className="w-5 h-5 text-[#111111] animate-spin" />
          ) : status === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-[#111111]" />
          ) : status === 'error' ? (
            <AlertCircle className="w-5 h-5 text-[#111111]" />
          ) : (
            <UploadCloud className="w-5 h-5 text-[#111111]" />
          )}
        </div>

        {status === 'success' || status === 'error' ? (
          <>
            <h2 className="text-sm font-semibold text-[#111111] mb-1">
              {status === 'success' ? 'Ingestion Complete' : 'Ingestion Failed'}
            </h2>
            <p className="text-xs text-[#6B7280] max-w-md mb-5 leading-relaxed">{message}</p>
            <button
              type="button"
              onClick={() => {
                setFile(null);
                setStatus('idle');
                setMessage('');
              }}
              className="px-4 py-2 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#111111] hover:bg-gray-100 transition-colors"
            >
              Upload Another Document
            </button>
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold text-[#111111] mb-1">
              {file ? file.name : 'Select or drop a PDF / Markdown file'}
            </h2>
            <p className="text-xs text-[#6B7280] max-w-md mb-5">
              {file
                ? `${(file.size / 1024).toFixed(1)} KB · Ready to embed into ${projectName}`
                : 'Files are stored in isolated user storage and chunked into 384-d embeddings.'}
            </p>
            <input
              type="file"
              accept=".pdf,.md"
              className="hidden"
              ref={fileInputRef}
              onChange={(e) => validateSelectedFile(e.target.files?.[0])}
            />
            {file ? (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleUpload}
                  disabled={status === 'uploading'}
                  className="px-5 py-2.5 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-xs font-medium transition-colors"
                >
                  {status === 'uploading' ? 'Processing & Embedding...' : 'Ingest Document'}
                </button>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  disabled={status === 'uploading'}
                  className="px-4 py-2.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#111111] hover:bg-gray-100 transition-colors"
                >
                  Clear
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-5 py-2.5 rounded-lg bg-[#111111] hover:bg-black/85 text-white text-xs font-medium transition-colors"
              >
                Choose File
              </button>
            )}
          </>
        )}
      </div>

      {/* Document List */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#111111]">
            Ingested Documents ({docs.length})
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter documents..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E5E5E5] bg-white text-xs text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
            />
          </div>
        </div>

        {loadingDocs ? (
          <SkeletonTable rows={3} />
        ) : docs.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No documents ingested"
            description="Upload technical architecture PDFs or Markdown specifications above to ground PR reviews and AI Assistant answers."
          />
        ) : (
          <div className="rounded-xl border border-[#E5E5E5] bg-white divide-y divide-[#E5E5E5]">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F8F8F8] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center text-[10px] font-semibold text-[#111111] shrink-0 uppercase">
                    {doc.file_type || 'DOC'}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#111111] truncate">{doc.filename}</p>
                    <p className="text-xs text-[#6B7280]">
                      {doc.chunk_count} chunks ·{' '}
                      {doc.created_at ? new Date(doc.created_at).toLocaleDateString() : 'Indexed'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePreview(doc)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] text-xs font-medium text-[#111111]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(doc)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] text-xs font-medium text-[#111111]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(doc)}
                    aria-label={`Delete ${doc.filename}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#111111] hover:text-white text-xs font-medium text-[#6B7280] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chunk Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[82vh] rounded-2xl bg-white border border-[#E5E5E5] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#111111] truncate">
                  {previewDoc.filename}
                </h3>
                <p className="text-xs text-[#6B7280]">Indexed Knowledge Chunks</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="p-1.5 rounded-lg hover:bg-[#F8F8F8] text-[#6B7280]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-3">
              {loadingPreview ? (
                <div className="py-10 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[#111111]" />
                </div>
              ) : (previewDoc.chunks || []).length === 0 ? (
                <p className="text-xs text-[#6B7280] text-center py-8">No chunks found.</p>
              ) : (
                previewDoc.chunks.map((c) => (
                  <div
                    key={c.chunk_index}
                    className="p-4 rounded-xl border border-[#E5E5E5] bg-[#F8F8F8]"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[#6B7280] mb-1.5">
                      <span>Chunk #{c.chunk_index + 1}</span>
                      {c.header && <span className="font-medium text-[#111111]">{c.header}</span>}
                    </div>
                    <p className="text-xs text-[#111111] whitespace-pre-wrap leading-relaxed">
                      {c.text}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete document?"
        description={`This removes "${deleteTarget?.filename}" and all of its embedded chunks from your project's Neo4j vector index.`}
        confirmLabel="Delete Document"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
