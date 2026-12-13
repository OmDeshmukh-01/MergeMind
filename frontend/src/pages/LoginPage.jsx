import { Eye, EyeOff, GitMerge, Loader2, ShieldCheck, Layers, Lock } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function LoginPage({ mode = 'login' }) {
  const isRegister = mode === 'register';
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isRegister) {
        await register(form.username, form.email, form.password);
        navigate('/setup');
      } else {
        await login(form.email, form.password);
        navigate('/dashboard');
      }
    } catch (err) {
      const msg = err.response?.data?.detail;
      setError(Array.isArray(msg) ? msg.map((m) => m.msg).join(', ') : msg || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F8F8] flex flex-col justify-center p-4 sm:p-8">
      <div className="max-w-5xl w-full mx-auto bg-white border border-[#E5E5E5] rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-2">
        {/* Left: Form */}
        <div className="p-8 sm:p-12 flex flex-col justify-between">
          <div>
            <Link to="/" className="inline-flex items-center gap-2.5 mb-10">
              <div className="w-8 h-8 rounded-lg bg-[#111111] flex items-center justify-center">
                <GitMerge className="w-4 h-4 text-white" />
              </div>
              <span className="font-semibold text-base text-[#111111]">MergeMind</span>
            </Link>

            <div className="mb-8">
              <h1 className="text-2xl font-semibold text-[#111111] mb-1.5">
                {isRegister ? 'Create your workspace' : 'Sign in to MergeMind'}
              </h1>
              <p className="text-sm text-[#6B7280]">
                {isRegister
                  ? 'Set up an isolated account for your repositories and architecture docs.'
                  : 'Enter your credentials to access your isolated workspace.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {isRegister && (
                <div>
                  <label htmlFor="reg-username" className="block text-xs font-medium text-[#111111] mb-1.5">
                    Display name
                  </label>
                  <input
                    id="reg-username"
                    type="text"
                    required
                    minLength={2}
                    placeholder="Jane Doe"
                    value={form.username}
                    onChange={update('username')}
                    className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111] transition-colors"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-[#111111] mb-1.5">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  placeholder="you@company.com"
                  value={form.email}
                  onChange={update('email')}
                  className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111] transition-colors"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#111111] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    placeholder="Minimum 6 characters"
                    value={form.password}
                    onChange={update('password')}
                    className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 pr-11 text-sm text-[#111111] placeholder-[#6B7280] focus:outline-none focus:border-[#111111] transition-colors"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111111]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="bg-[#111111] text-white text-xs rounded-lg px-4 py-3">
                  {error}
                </div>
              )}

              <button
                id="auth-submit"
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-sm font-medium rounded-lg px-4 py-2.5 transition-colors mt-2"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                {isRegister ? 'Create Account' : 'Sign In'}
              </button>
            </form>
          </div>

          <div className="pt-8 mt-8 border-t border-[#E5E5E5] flex items-center justify-between text-xs text-[#6B7280]">
            {isRegister ? (
              <p>
                Already have an account?{' '}
                <Link to="/login" className="text-[#111111] font-medium underline hover:no-underline">
                  Sign in
                </Link>
              </p>
            ) : (
              <p>
                New to MergeMind?{' '}
                <Link to="/register" className="text-[#111111] font-medium underline hover:no-underline">
                  Create account
                </Link>
              </p>
            )}
            <Link to="/" className="hover:text-[#111111]">
              Home
            </Link>
          </div>
        </div>

        {/* Right: Dark Architectural Panel */}
        <div className="hidden lg:flex flex-col justify-between bg-[#111111] text-white p-12">
          <div>
            <span className="inline-block px-3 py-1 rounded-full border border-white/20 text-[11px] font-medium text-white/80 mb-8">
              Enterprise Multi-Tenant Architecture
            </span>
            <h2 className="text-2xl font-semibold tracking-tight leading-snug mb-4">
              Repository structure, PR risk analysis, and isolated RAG in one workflow.
            </h2>
            <p className="text-sm text-white/65 leading-relaxed">
              Analyze code changes against your live dependency graph and technical documentation before merging.
            </p>
          </div>

          <div className="space-y-4 pt-8 border-t border-white/15">
            <div className="flex items-start gap-3">
              <Layers className="w-4 h-4 text-white/80 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-medium text-white">Neo4j Codebase Graph</p>
                <p className="text-xs text-white/60">Files, classes, functions, and blast-radius tracking.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-white/80 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-medium text-white">Deterministic Risk Gates</p>
                <p className="text-xs text-white/60">Automatic escalation for auth, database, and secret diffs.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Lock className="w-4 h-4 text-white/80 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-medium text-white">Per-User Isolation</p>
                <p className="text-xs text-white/60">Encrypted tokens and tenant-scoped vector retrieval.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
