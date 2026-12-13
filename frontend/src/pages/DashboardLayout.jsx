import { useState } from 'react';
import { Outlet, NavLink, useNavigate, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  GitPullRequest,
  FolderGit2,
  FileText,
  Layers,
  Bot,
  Settings,
  LogOut,
  GitMerge,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { name: 'Overview', path: '/dashboard', icon: LayoutDashboard, exact: true },
    { name: 'Pull Requests', path: '/dashboard/all-prs', icon: GitPullRequest },
    { name: 'Projects', path: '/dashboard/projects', icon: FolderGit2 },
    { name: 'Documents', path: '/dashboard/add-doc', icon: FileText },
    { name: 'Architecture', path: '/dashboard/architecture', icon: Layers },
    { name: 'AI Assistant', path: '/dashboard/assistant', icon: Bot },
    { name: 'Settings', path: '/dashboard/settings', icon: Settings },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex flex-col justify-between h-full">
      <div>
        {/* Brand */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#E5E5E5]">
          <Link to="/dashboard" className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#111111] flex items-center justify-center">
              <GitMerge className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-sm tracking-tight text-[#111111]">MergeMind</span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1 text-[#6B7280] hover:text-[#111111]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1" aria-label="Primary Navigation">
          {navItems.map((item) => (
            <NavLink
              key={item.name}
              to={item.path}
              end={item.exact}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#111111] text-white'
                    : 'text-[#6B7280] hover:text-[#111111] hover:bg-[#F8F8F8]'
                }`
              }
            >
              <item.icon className="w-4 h-4 shrink-0" />
              <span>{item.name}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      {/* User & Sign out */}
      <div className="p-3 border-t border-[#E5E5E5] space-y-1">
        {user && (
          <Link
            to="/dashboard/settings"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-[#F8F8F8] transition-colors"
          >
            <div className="w-8 h-8 rounded-full bg-[#111111] text-white flex items-center justify-center font-semibold text-xs shrink-0">
              {user.username?.charAt(0)?.toUpperCase() || 'U'}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111111] truncate">{user.username}</p>
              <p className="text-[11px] text-[#6B7280] truncate">{user.email}</p>
            </div>
          </Link>
        )}

        <button
          id="sidebar-logout"
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[#6B7280] hover:text-[#111111] hover:bg-[#F8F8F8] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 border-r border-[#E5E5E5] bg-white shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-white border-r border-[#E5E5E5] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="h-16 border-b border-[#E5E5E5] bg-white px-4 sm:px-8 flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg border border-[#E5E5E5] text-[#111111] hover:bg-[#F8F8F8]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-xs font-medium text-[#6B7280] hidden sm:inline">
              Isolated Tenant Workspace
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/setup"
              className="px-3.5 py-1.5 rounded-lg bg-[#111111] text-white text-xs font-medium hover:bg-black/85 transition-colors"
            >
              Connect Repository
            </Link>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 bg-white">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
