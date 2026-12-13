import { useState } from 'react';
import { Loader2, Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui';

const AUTH_API = 'http://localhost:8000/api/auth';

export default function SettingsPage() {
  const { user, token, updateUser, persistSession } = useAuth();
  const { notify } = useToast();

  const [username, setUsername] = useState(user?.username || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwords, setPasswords] = useState({ current: '', next: '' });
  const [savingPass, setSavingPass] = useState(false);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await axios.patch(
        `${AUTH_API}/me`,
        { username: username.trim() },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      updateUser(res.data);
      notify('success', 'Profile updated.');
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setSavingPass(true);
    try {
      const res = await axios.post(
        `${AUTH_API}/change-password`,
        {
          current_password: passwords.current,
          new_password: passwords.next,
        },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      persistSession(res.data.access_token, res.data.user);
      setPasswords({ current: '', next: '' });
      notify('success', 'Password changed and session rotated.');
    } catch (err) {
      notify('error', err.response?.data?.detail || 'Failed to change password.');
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <div className="p-6 sm:p-8 lg:p-10 max-w-4xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#111111]">
          Profile &amp; Security Settings
        </h1>
        <p className="text-sm text-[#6B7280] mt-0.5">
          Manage your account identity, password rotation, and tenant boundary.
        </p>
      </div>

      {/* Profile Form */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-xl border border-[#E5E5E5] bg-white p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5 pb-3 border-b border-[#E5E5E5]">
          <UserIcon className="w-4 h-4 text-[#111111]" />
          <h2 className="text-sm font-semibold text-[#111111]">Account Profile</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#111111] mb-1.5">Display Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#111111] mb-1.5">Email Address</label>
            <input
              type="email"
              disabled
              value={user?.email || ''}
              className="w-full bg-[#F8F8F8] border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#6B7280]"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-xs font-medium"
          >
            {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Profile
          </button>
        </div>
      </form>

      {/* Password Form */}
      <form
        onSubmit={handleChangePassword}
        className="rounded-xl border border-[#E5E5E5] bg-white p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5 pb-3 border-b border-[#E5E5E5]">
          <Lock className="w-4 h-4 text-[#111111]" />
          <h2 className="text-sm font-semibold text-[#111111]">Change Password</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#111111] mb-1.5">
              Current Password
            </label>
            <input
              type="password"
              required
              value={passwords.current}
              onChange={(e) => setPasswords((p) => ({ ...p, current: e.target.value }))}
              className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#111111] mb-1.5">
              New Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={passwords.next}
              onChange={(e) => setPasswords((p) => ({ ...p, next: e.target.value }))}
              className="w-full bg-white border border-[#E5E5E5] rounded-lg px-3.5 py-2.5 text-sm text-[#111111] focus:outline-none focus:border-[#111111]"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPass}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111111] hover:bg-black/85 disabled:opacity-50 text-white text-xs font-medium"
          >
            {savingPass && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Update Password
          </button>
        </div>
      </form>

      {/* Tenant Isolation Status */}
      <div className="rounded-xl border border-[#E5E5E5] bg-[#F8F8F8] p-6">
        <div className="flex items-center gap-2.5 mb-2">
          <ShieldCheck className="w-4 h-4 text-[#111111]" />
          <h2 className="text-sm font-semibold text-[#111111]">Workspace Isolation Guarantees</h2>
        </div>
        <ul className="text-xs text-[#6B7280] space-y-1.5 list-disc pl-5">
          <li>All repository tokens are encrypted with Fernet symmetric encryption at rest.</li>
          <li>Every API endpoint enforces server-side user ownership from verified JWT claims.</li>
          <li>Neo4j graph queries, vector RAG chunks, and AI conversations filter strictly by your user ID.</li>
          <li>Uploaded documents are persisted in user-isolated storage paths with traversal protection.</li>
        </ul>
      </div>
    </div>
  );
}
