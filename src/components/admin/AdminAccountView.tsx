import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { 
  UserCheck, 
  ShieldCheck, 
  KeyRound, 
  Mail, 
  Building2, 
  Lock, 
  Save, 
  CheckCircle2, 
  Clock, 
  Smartphone,
  AlertCircle
} from 'lucide-react';

export const AdminAccountView: React.FC = () => {
  const { currentUser, auditLogs, updateMyProfile, changeMyPassword } = useApp();

  const [name, setName] = useState(currentUser.name);
  const [department, setDepartment] = useState(currentUser.department || 'Office of the Campus Director & Quality Assurance');
  const [title, setTitle] = useState(currentUser.title || 'Director of Extension Services');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingProfile(true);
    try {
      await updateMyProfile({ name, department, title });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) return;
    setIsChangingPassword(true);
    try {
      if (await changeMyPassword(currentPassword, newPassword)) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } finally {
      setIsChangingPassword(false);
    }
  };

  const myAuditLogs = auditLogs.filter(log => log.adminName.toLowerCase().includes(currentUser.name.toLowerCase().split(' ')[0] || ''));

  return (
    <div className="space-y-6">
      {/* Account Header */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-purple-100 text-purple-900 border border-purple-200 flex items-center justify-center font-black text-xl shrink-0">
            {currentUser.name.charAt(0)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-slate-900">{currentUser.name}</h2>
              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-xs font-bold uppercase tracking-wider">
                Full Administrator
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {currentUser.title} · {currentUser.department}
            </p>
          </div>
        </div>

        <div className="text-xs text-slate-500 sm:text-right">
          <span className="block font-semibold text-slate-700">Account ID: {currentUser.id}</span>
          <span className="text-xs text-slate-400">Authenticated with SLSU Institutional SSO</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Information */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2 pb-3 border-b border-slate-100">
            <UserCheck className="w-4 h-4 text-blue-800" />
            <span>Administrator Profile Details</span>
          </h3>

          <form onSubmit={handleUpdateProfile} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Legal Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Institutional Email</label>
              <input
                type="email"
                required
                value={currentUser.email}
                readOnly
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
              <p className="mt-1 text-xs text-slate-500">Email is managed by Supabase Authentication and cannot be changed here.</p>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Designation / Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Assigned Department / Campus Unit</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="px-4 py-2 rounded-lg bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:cursor-wait disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingProfile ? 'Saving Profile...' : 'Save Profile Changes'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Security & Password */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2 pb-3 border-b border-slate-100">
            <KeyRound className="w-4 h-4 text-purple-700" />
            <span>Security & Authentication</span>
          </h3>

          <form onSubmit={handleChangePassword} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Min. 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confirm Password</label>
                <input
                  type="password"
                  required
                  placeholder="Repeat new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-blue-800" />
                <div>
                  <span className="font-bold text-slate-900 block text-xs">Two-Factor Authentication (2FA)</span>
                  <span className="text-xs text-slate-500">Multi-factor authentication is managed by the institutional Supabase Auth configuration.</span>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-1 text-xs font-bold uppercase text-amber-900">Not configured</span>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isChangingPassword || newPassword !== confirmPassword}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs disabled:cursor-wait disabled:opacity-60"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isChangingPassword ? 'Updating Password...' : 'Update Password'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* RA 10173 Audit & Session Records for this Admin */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div>
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-800" />
              <span>Personal Administrative Audit Trail</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Compliance logs recorded under your credentials in accordance with Republic Act No. 10173.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-600">
            {myAuditLogs.length} Actions Logged
          </span>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          {myAuditLogs.slice(0, 5).map(log => (
            <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="font-bold text-slate-800 capitalize">{log.action.replace('_', ' ')}</span>
                <span className="text-slate-500 text-xs block">{log.reason}</span>
              </div>
              <div className="text-slate-400 text-xs sm:text-right shrink-0">
                {new Date(log.timestamp).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
