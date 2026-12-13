import { useState, useEffect, useMemo } from 'react';
import { Layers, Search, ZoomIn, ZoomOut, RotateCcw, RefreshCw, Loader2, X } from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';

const BRAIN_API = 'http://localhost:8000/api/brain';

const NODE_STYLES = {
  Repository:    { fill: '#111111', stroke: '#111111', text: '#FFFFFF', label: 'Repository' },
  Project:       { fill: '#111111', stroke: '#111111', text: '#FFFFFF', label: 'Project' },
  Directory:     { fill: '#374151', stroke: '#111111', text: '#FFFFFF', label: 'Directory' },
  Document:      { fill: '#1F2937', stroke: '#111111', text: '#FFFFFF', label: 'Document' },
  File:          { fill: '#FFFFFF', stroke: '#111111', text: '#111111', label: 'File' },
  Class:         { fill: '#E5E5E5', stroke: '#111111', text: '#111111', label: 'Class' },
  Function:      { fill: '#F8F8F8', stroke: '#6B7280', text: '#111111', label: 'Function' },
  Endpoint:      { fill: '#4B5563', stroke: '#111111', text: '#FFFFFF', label: 'Endpoint' },
  DocumentChunk: { fill: '#D1D5DB', stroke: '#374151', text: '#111111', label: 'Doc Chunk' },
};

export default function ArchitecturePage() {
  const { token } = useAuth();
  const projectId = localStorage.getItem('mm_project_id') || '';
  const repoUrl = localStorage.getItem('mm_repo_url') || '';
  const projectName = localStorage.getItem('mm_project_name') || 'Workspace';

  const [activeView, setActiveView] = useState('combined');
  const [graphData, setGraphData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [typeFilter, setTypeFilter] = useState('ALL');

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  const fetchGraph = async () => {
    if (!projectId && !repoUrl) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const params = new URLSearchParams();
      if (projectId) params.set('project_id', projectId);
      if (repoUrl) params.set('repo_url', repoUrl);

      const res = await axios.get(`${BRAIN_API}/architecture?${params.toString()}`, { headers });
      setGraphData(res.data);
    } catch (err) {
      console.error('Failed to load architecture graph', err);
      setGraphData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchGraph();
  }, [projectId, repoUrl, token]);

  const currentGraph = useMemo(() => {
    if (!graphData) return { nodes: [], edges: [] };
    let nodes = [];
    let edges = [];

    if (activeView === 'repo' || activeView === 'combined') {
      nodes = nodes.concat(graphData.repository_graph?.nodes || []);
      edges = edges.concat(graphData.repository_graph?.edges || []);
    }
    if (activeView === 'doc' || activeView === 'combined') {
      nodes = nodes.concat(graphData.document_graph?.nodes || []);
      edges = edges.concat(graphData.document_graph?.edges || []);
    }

    if (typeFilter !== 'ALL') {
      nodes = nodes.filter((n) => n.type === typeFilter);
      const nodeIds = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.label?.toLowerCase().includes(q) ||
          n.path?.toLowerCase().includes(q) ||
          n.type?.toLowerCase().includes(q)
      );
      const nodeIds = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    }

    return { nodes, edges };
  }, [graphData, activeView, typeFilter, search]);

  const layoutNodes = useMemo(() => {
    const nodes = currentGraph.nodes;
    if (nodes.length === 0) return [];

    const types = [
      'Repository',
      'Project',
      'Directory',
      'Document',
      'File',
      'Class',
      'Function',
      'DocumentChunk',
      'Endpoint',
    ];
    const typeGroups = {};
    types.forEach((t) => {
      typeGroups[t] = [];
    });

    nodes.forEach((n) => {
      if (!typeGroups[n.type]) typeGroups[n.type] = [];
      typeGroups[n.type].push(n);
    });

    const positioned = [];
    const centerX = 480;
    const centerY = 310;
    let ringIndex = 0;

    types.forEach((t) => {
      const group = typeGroups[t] || [];
      if (group.length === 0) return;

      if (t === 'Repository' || t === 'Project') {
        group.forEach((node, idx) => {
          positioned.push({
            ...node,
            x: centerX + idx * 120 - (group.length - 1) * 60,
            y: centerY,
          });
        });
      } else {
        ringIndex += 1;
        const radius = 95 + ringIndex * 78;
        const angleStep = (2 * Math.PI) / group.length;
        group.forEach((node, idx) => {
          const angle = idx * angleStep;
          positioned.push({
            ...node,
            x: centerX + radius * Math.cos(angle),
            y: centerY + radius * Math.sin(angle),
          });
        });
      }
    });

    return positioned;
  }, [currentGraph.nodes]);

  const nodePositionMap = useMemo(() => {
    const map = new Map();
    layoutNodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [layoutNodes]);

  const handleMouseDown = (e) => {
    if (e.target.closest('circle') || e.target.closest('button') || e.target.closest('input')) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e) => {
    if (!isDragging) return;
    setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
  };

  return (
    <div className="p-6 sm:p-8 lg:p-10 h-[calc(100vh-4rem)] flex flex-col gap-4 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">
            Knowledge Graph Architecture
          </h1>
          <p className="text-sm text-[#6B7280] mt-0.5">
            {projectName} — structural repository and document relationships.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-[#F8F8F8] border border-[#E5E5E5] p-1 rounded-lg">
            {[
              ['combined', 'Combined'],
              ['repo', 'Repository'],
              ['doc', 'Documents'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveView(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeView === key ? 'bg-[#111111] text-white' : 'text-[#6B7280] hover:text-[#111111]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={fetchGraph}
            aria-label="Refresh graph"
            className="p-2 rounded-lg border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] text-[#111111]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters & Zoom */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#6B7280]" />
          <input
            type="text"
            placeholder="Search graph nodes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTypeFilter('ALL')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
              typeFilter === 'ALL'
                ? 'bg-[#111111] text-white border-[#111111]'
                : 'bg-white text-[#6B7280] border-[#E5E5E5] hover:text-[#111111]'
            }`}
          >
            All
          </button>
          {Object.entries(NODE_STYLES).map(([typeKey, cfg]) => (
            <button
              key={typeKey}
              type="button"
              onClick={() => setTypeFilter(typeFilter === typeKey ? 'ALL' : typeKey)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                typeFilter === typeKey
                  ? 'bg-[#111111] text-white border-[#111111]'
                  : 'bg-[#F8F8F8] text-[#111111] border-[#E5E5E5] hover:bg-gray-100'
              }`}
            >
              {cfg.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 border border-[#E5E5E5] bg-white p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(z + 0.15, 2.5))}
            aria-label="Zoom in"
            className="p-1.5 rounded hover:bg-[#F8F8F8] text-[#111111]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-mono px-1.5 text-[#6B7280]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(z - 0.15, 0.4))}
            aria-label="Zoom out"
            className="p-1.5 rounded hover:bg-[#F8F8F8] text-[#111111]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Reset view"
            className="p-1.5 rounded hover:bg-[#F8F8F8] text-[#111111]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div
        className="flex-1 min-h-[380px] border border-[#E5E5E5] rounded-xl bg-[#F8F8F8] relative overflow-hidden select-none cursor-grab active:cursor-grabbing"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => setIsDragging(false)}
        onMouseLeave={() => setIsDragging(false)}
      >
        <div
          className="absolute inset-0 pointer-events-none opacity-40"
          style={{
            backgroundImage: 'radial-gradient(#D1D5DB 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />

        {loading ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#111111]">
            <Loader2 className="w-6 h-6 animate-spin" />
            <p className="text-xs text-[#6B7280]">Loading graph nodes...</p>
          </div>
        ) : layoutNodes.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
            <Layers className="w-8 h-8 text-[#6B7280] mb-3" />
            <h3 className="text-sm font-semibold text-[#111111] mb-1">No graph nodes available</h3>
            <p className="text-xs text-[#6B7280] max-w-sm">
              Index a repository or upload documentation to populate your knowledge graph.
            </p>
          </div>
        ) : (
          <svg className="w-full h-full">
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {currentGraph.edges.map((edge, idx) => {
                const source = nodePositionMap.get(edge.source);
                const target = nodePositionMap.get(edge.target);
                if (!source || !target) return null;
                return (
                  <line
                    key={idx}
                    x1={source.x}
                    y1={source.y}
                    x2={target.x}
                    y2={target.y}
                    stroke="#9CA3AF"
                    strokeWidth="1.2"
                    strokeDasharray={edge.type === 'CALLS' ? '4,4' : 'none'}
                  />
                );
              })}

              {layoutNodes.map((node) => {
                const cfg = NODE_STYLES[node.type] || { fill: '#FFFFFF', stroke: '#111111', text: '#111111' };
                const isSelected = selectedNode?.id === node.id;
                const radius =
                  node.type === 'Repository' || node.type === 'Project'
                    ? 22
                    : node.type === 'Directory' || node.type === 'Document'
                    ? 16
                    : 12;

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setSelectedNode(node)}
                    className="cursor-pointer"
                  >
                    {isSelected && (
                      <circle
                        r={radius + 6}
                        fill="none"
                        stroke="#111111"
                        strokeWidth="1.8"
                        strokeDasharray="3,3"
                      />
                    )}
                    <circle
                      r={radius}
                      fill={cfg.fill}
                      stroke={cfg.stroke}
                      strokeWidth="1.5"
                    />
                    <text
                      textAnchor="middle"
                      dy="3.5"
                      fill={cfg.text}
                      fontSize="9"
                      fontWeight="600"
                      pointerEvents="none"
                    >
                      {node.type.charAt(0)}
                    </text>
                    <text
                      textAnchor="middle"
                      dy={radius + 13}
                      fill="#111111"
                      fontSize="9"
                      fontWeight="500"
                      pointerEvents="none"
                    >
                      {node.label.length > 18 ? `${node.label.slice(0, 16)}...` : node.label}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Inspector Drawer */}
        {selectedNode && (
          <div className="absolute right-4 top-4 bottom-4 w-72 bg-white rounded-xl border border-[#E5E5E5] p-5 flex flex-col justify-between overflow-y-auto shadow-sm">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E5] mb-3">
                <span className="px-2 py-0.5 rounded bg-[#111111] text-white text-[10px] font-semibold uppercase tracking-wider">
                  {selectedNode.type}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedNode(null)}
                  className="p-1 text-[#6B7280] hover:text-[#111111]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <h3 className="text-sm font-semibold text-[#111111] mb-1 break-words">
                {selectedNode.label}
              </h3>

              {selectedNode.path && (
                <p className="text-xs font-mono text-[#6B7280] break-all mb-4">
                  {selectedNode.path}
                </p>
              )}

              <div className="space-y-2.5 text-xs">
                {selectedNode.language && (
                  <div className="flex items-center justify-between py-1.5 border-b border-[#E5E5E5]">
                    <span className="text-[#6B7280]">Language</span>
                    <span className="font-medium text-[#111111]">{selectedNode.language}</span>
                  </div>
                )}
                {selectedNode.lines > 0 && (
                  <div className="flex items-center justify-between py-1.5 border-b border-[#E5E5E5]">
                    <span className="text-[#6B7280]">Lines</span>
                    <span className="font-medium text-[#111111]">{selectedNode.lines}</span>
                  </div>
                )}
                {selectedNode.header && (
                  <div className="py-1.5 border-b border-[#E5E5E5]">
                    <span className="text-[#6B7280] block mb-0.5">Section</span>
                    <span className="font-medium text-[#111111]">{selectedNode.header}</span>
                  </div>
                )}
                {selectedNode.text_snippet && (
                  <div className="pt-1">
                    <span className="text-[#6B7280] block mb-1">Excerpt</span>
                    <p className="p-3 bg-[#F8F8F8] border border-[#E5E5E5] rounded-lg text-[11px] font-mono text-[#111111] whitespace-pre-wrap max-h-44 overflow-y-auto">
                      {selectedNode.text_snippet}
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-[#E5E5E5] text-[10px] text-[#6B7280] font-mono break-all">
              {selectedNode.id}
            </div>
          </div>
        )}

        {/* Footer Pill */}
        <div className="absolute left-4 bottom-4 flex items-center gap-4 bg-white border border-[#E5E5E5] px-3.5 py-1.5 rounded-full text-xs text-[#111111]">
          <span>{currentGraph.nodes.length} nodes</span>
          <span className="text-[#6B7280]">{currentGraph.edges.length} edges</span>
        </div>
      </div>
    </div>
  );
}
