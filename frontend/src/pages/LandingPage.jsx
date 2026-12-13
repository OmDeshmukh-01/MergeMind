import { Link } from 'react-router-dom';
import { ArrowRight, GitMerge, ShieldCheck, Layers, Bot, FileText, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function LandingPage() {
  const { isAuthenticated } = useAuth();

  const capabilities = [
    {
      icon: Layers,
      title: 'Repository Knowledge Graph',
      desc: 'AST-extracted files, classes, functions, endpoints, and dependencies indexed into Neo4j per workspace.',
    },
    {
      icon: ShieldCheck,
      title: 'Risk-Aware PR Prioritization',
      desc: 'Deterministic checks for auth, schema, database, and secret changes combined with blast-radius analysis.',
    },
    {
      icon: FileText,
      title: 'Tenant-Isolated RAG Docs',
      desc: 'Upload PDF and Markdown specs into project-scoped vector indexes with strict user ownership filters.',
    },
    {
      icon: Bot,
      title: 'Grounded AI Assistant',
      desc: 'Query your codebase graph and architecture documents in isolated per-user conversation threads.',
    },
    {
      icon: GitMerge,
      title: 'Automated PR Verification',
      desc: 'Webhook-driven incremental updates and actionable fix suggestions before human approval.',
    },
    {
      icon: Lock,
      title: 'Strict Multi-Tenant Security',
      desc: 'Encrypted repository tokens, server-verified ownership on every endpoint, and isolated storage.',
    },
  ];

  return (
    <div className="min-h-screen bg-white text-[#111111] flex flex-col">
      {/* Header */}
      <header className="border-b border-[#E5E5E5] bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center">
              <GitMerge className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold text-base tracking-tight text-[#111111]">MergeMind</span>
          </Link>

          <nav className="flex items-center gap-3">
            {isAuthenticated ? (
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] text-white text-sm font-medium hover:bg-black/85 transition-colors"
              >
                Open Dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-4 py-2 rounded-lg text-sm font-medium text-[#111111] hover:bg-[#F8F8F8] transition-colors"
                >
                  Sign in
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] text-white text-sm font-medium hover:bg-black/85 transition-colors"
                >
                  Get Started
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      {/* Hero */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-6 py-20 lg:py-28 border-b border-[#E5E5E5]">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#E5E5E5] bg-[#F8F8F8] text-xs font-medium text-[#6B7280] mb-6">
              Repository-Aware Pull Request Governance
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-[#111111] leading-[1.1] mb-6">
              Code review intelligence grounded in your architecture.
            </h1>
            <p className="text-base sm:text-lg text-[#6B7280] leading-relaxed mb-8 max-w-2xl">
              MergeMind connects your GitHub repositories, architectural specifications, and dependency graphs to prioritize risky pull requests, surface actionable fixes, and keep human reviewers in control.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to={isAuthenticated ? '/dashboard' : '/register'}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#111111] text-white text-sm font-medium hover:bg-black/85 transition-colors"
              >
                {isAuthenticated ? 'Go to Dashboard' : 'Start Free Workspace'}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-[#E5E5E5] bg-white text-[#111111] text-sm font-medium hover:bg-[#F8F8F8] transition-colors"
              >
                Sign in to Workspace
              </Link>
            </div>
          </div>
        </section>

        {/* Capabilities Grid */}
        <section className="max-w-6xl mx-auto px-6 py-16 lg:py-20">
          <div className="mb-10">
            <h2 className="text-2xl font-semibold tracking-tight text-[#111111] mb-2">
              Built for engineering teams
            </h2>
            <p className="text-sm text-[#6B7280]">
              Every project runs inside an isolated tenant boundary across relational storage, graph nodes, and vector embeddings.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {capabilities.map((item) => (
              <div
                key={item.title}
                className="p-6 rounded-xl border border-[#E5E5E5] bg-white hover:bg-[#F8F8F8] transition-colors"
              >
                <div className="w-9 h-9 rounded-lg border border-[#E5E5E5] bg-[#F8F8F8] flex items-center justify-center mb-4">
                  <item.icon className="w-4 h-4 text-[#111111]" />
                </div>
                <h3 className="text-sm font-semibold text-[#111111] mb-1.5">{item.title}</h3>
                <p className="text-xs text-[#6B7280] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E5E5E5] bg-[#F8F8F8]">
        <div className="max-w-6xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#6B7280]">
          <span>MergeMind — Repository-Aware PR Analysis Platform</span>
          <span>Multi-Tenant Graph &amp; RAG Isolation</span>
        </div>
      </footer>
    </div>
  );
}
