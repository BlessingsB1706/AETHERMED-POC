import { FunctionsHttpError } from '@supabase/supabase-js';
import { Building2, Check, Loader2, Mail, Plus, RefreshCw, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Modal } from '../../components/Modal';
import { Badge, Card, PageHeader, Toast } from '../../components/ui';
import { useAuth, type Role, type Verification } from '../../lib/auth';
import { requireSupabase } from '../../lib/supabase';
import { useToast } from '../../lib/useToast';

interface ProfileRow { id: string; full_name: string; email: string | null; role: Role; requested_role: Role | null; verification: Verification; created_at: string }
interface LabRow { id: string; name: string; country_code: string }
interface MemberRow { lab_id: string; user_id: string; member_role: 'scientist' | 'pathologist' | 'manager' }

const VTONE: Record<Verification, 'slate' | 'amber' | 'green' | 'red'> = { not_required: 'slate', pending: 'amber', verified: 'green', rejected: 'red' };

/**
 * Live admin console: users & verification, labs & membership.
 * Every write is checked by the database (admin-only RLS policies + guard_profile_privileges).
 */
export function LiveAdminUsers() {
  const { user } = useAuth();
  const toast = useToast();
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [labs, setLabs] = useState<LabRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [confirmAdmin, setConfirmAdmin] = useState<ProfileRow | null>(null);
  const [newLab, setNewLab] = useState('');
  const [add, setAdd] = useState({ labId: '', userId: '', role: 'scientist' as MemberRow['member_role'] });
  const [invite, setInvite] = useState({ email: '', fullName: '', role: 'professional' as 'professional' | 'admin', labId: '', memberRole: 'scientist' as MemberRow['member_role'] });
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const sb = requireSupabase();
    const [p, l, m] = await Promise.all([
      sb.from('profiles').select('id, full_name, email, role, requested_role, verification, created_at').order('created_at', { ascending: false }),
      sb.from('labs').select('id, name, country_code').order('name'),
      sb.from('lab_members').select('lab_id, user_id, member_role'),
    ]);
    const err = p.error ?? l.error ?? m.error;
    if (err) setError(err.message);
    setProfiles((p.data ?? []) as ProfileRow[]);
    setLabs((l.data ?? []) as LabRow[]);
    setMembers((m.data ?? []) as MemberRow[]);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const byId = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const pending = profiles.filter((p) => p.verification === 'pending');
  const shown = filter === 'pending' ? pending : profiles;
  const professionals = profiles.filter((p) => p.role === 'professional' && p.verification === 'verified');

  async function run(label: string, op: PromiseLike<{ error: { message: string } | null }>) {
    const { error: err } = await op;
    if (err) toast.show(`${label} failed: ${err.message}`);
    else { toast.show(`${label}: done.`); await load(); }
  }
  const sb = () => requireSupabase();

  const approve = (p: ProfileRow) => run(`Verify ${p.full_name || p.email}`, sb().from('profiles').update({ role: 'professional', verification: 'verified' }).eq('id', p.id));
  const reject = (p: ProfileRow) => run(`Reject ${p.full_name || p.email}`, sb().from('profiles').update({ verification: 'rejected' }).eq('id', p.id));
  const makeAdmin = (p: ProfileRow) => run(`Make ${p.full_name || p.email} admin`, sb().from('profiles').update({ role: 'admin', admin_level: 'support', verification: 'not_required' }).eq('id', p.id));

  async function createLab(e: FormEvent) {
    e.preventDefault();
    if (!newLab.trim()) return;
    await run(`Create lab "${newLab.trim()}"`, sb().from('labs').insert({ name: newLab.trim() }));
    setNewLab('');
  }
  async function addMember(e: FormEvent) {
    e.preventDefault();
    if (!add.labId || !add.userId) return;
    await run('Add member', sb().from('lab_members').insert({ lab_id: add.labId, user_id: add.userId, member_role: add.role }));
  }
  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    setInviting(true);
    const { error: err } = await sb().functions.invoke('invite-user', { body: { ...invite, labId: invite.labId || undefined } });
    setInviting(false);
    if (err) {
      let msg = err.message;
      if (err instanceof FunctionsHttpError) { try { msg = (await err.context.json()).error ?? msg; } catch { /* keep */ } }
      return toast.show(`Invite failed: ${msg}`);
    }
    toast.show(`Invitation sent to ${invite.email}.`);
    setInvite({ email: '', fullName: '', role: 'professional', labId: '', memberRole: 'scientist' });
    await load();
  }
  const removeMember = (m: MemberRow) => run('Remove member', sb().from('lab_members').delete().eq('lab_id', m.lab_id).eq('user_id', m.user_id));

  const select = 'rounded-xl border border-slate-200 bg-surface px-3 py-2 text-sm';
  return (
    <>
      <PageHeader
        title="Users & labs"
        subtitle="Verify professionals, create labs and manage who belongs to them."
        action={<button onClick={() => void load()} aria-label="Refresh" className="rounded-xl border border-slate-200 bg-surface p-2 text-slate-600 hover:bg-slate-50"><RefreshCw className="h-4 w-4" /></button>}
      />
      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {loading && <p className="mb-6 flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}

      <Card className="mb-8">
        <h2 className="mb-1 flex items-center gap-2 font-bold text-slate-900"><Mail className="h-4 w-4 text-medical-600" /> Invite by email</h2>
        <p className="mb-4 text-xs text-slate-500">They get an email link to set a password. Invited people are verified immediately, because you are vouching for them.</p>
        <form onSubmit={sendInvite} className="grid gap-3 md:grid-cols-6">
          <input aria-label="Invitee email" type="email" required value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} placeholder="Email" className={`${select} md:col-span-2`} />
          <input aria-label="Invitee full name" required value={invite.fullName} onChange={(e) => setInvite({ ...invite, fullName: e.target.value })} placeholder="Full name" className={`${select} md:col-span-2`} />
          <select aria-label="Invitee role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as 'professional' | 'admin' })} className={select}>
            <option value="professional">Professional</option><option value="admin">Admin</option>
          </select>
          <select aria-label="Invitee lab" value={invite.labId} onChange={(e) => setInvite({ ...invite, labId: e.target.value })} className={select} disabled={invite.role === 'admin'}>
            <option value="">No lab</option>{labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button type="submit" disabled={inviting} className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-60 md:col-span-6 md:justify-self-end">{inviting ? 'Sending…' : 'Send invitation'}</button>
        </form>
      </Card>

      <Card className="mb-8 overflow-x-auto !p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 p-6 pb-3">
          <h2 className="flex items-center gap-2 font-bold text-slate-900"><UserCheck className="h-4 w-4 text-medical-600" /> Users</h2>
          <div role="tablist" aria-label="User filter" className="inline-grid grid-cols-2 rounded-xl bg-slate-200 p-1">
            {(['pending', 'all'] as const).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === f ? 'bg-surface text-medical-600 shadow-sm' : 'text-slate-500'}`}>
                {f === 'pending' ? `Awaiting verification (${pending.length})` : `All (${profiles.length})`}
              </button>
            ))}
          </div>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr><th className="px-6 py-3">User</th><th className="px-6 py-3">Role</th><th className="px-6 py-3">Requested</th><th className="px-6 py-3">Verification</th><th className="px-6 py-3">Joined</th><th className="px-6 py-3"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((p) => (
              <tr key={p.id}>
                <td className="px-6 py-4"><p className="font-semibold text-slate-900">{p.full_name || '—'}{p.id === user?.id && ' (you)'}</p><p className="text-xs text-slate-500">{p.email}</p></td>
                <td className="px-6 py-4 capitalize">{p.role}</td>
                <td className="px-6 py-4 capitalize">{p.requested_role ?? '—'}</td>
                <td className="px-6 py-4"><Badge tone={VTONE[p.verification]}>{p.verification.replace('_', ' ')}</Badge></td>
                <td className="px-6 py-4 text-slate-500">{new Date(p.created_at).toLocaleDateString()}</td>
                <td className="px-6 py-4">
                  <div className="flex justify-end gap-2">
                    {p.verification === 'pending' && (
                      <>
                        <button onClick={() => void approve(p)} className="flex items-center gap-1 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"><Check className="h-3.5 w-3.5" /> Verify</button>
                        <button onClick={() => void reject(p)} className="flex items-center gap-1 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"><X className="h-3.5 w-3.5" /> Reject</button>
                      </>
                    )}
                    {p.role !== 'admin' && p.id !== user?.id && (
                      <button onClick={() => setConfirmAdmin(p)} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><ShieldCheck className="h-3.5 w-3.5" /> Make admin</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!loading && shown.length === 0 && <tr><td colSpan={6} className="px-6 py-8 text-center text-slate-500">{filter === 'pending' ? 'Nobody is waiting for verification.' : 'No users yet.'}</td></tr>}
          </tbody>
        </table>
      </Card>

      <div className="grid gap-8 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 flex items-center gap-2 font-bold text-slate-900"><Building2 className="h-4 w-4 text-medical-600" /> Labs</h2>
          <form onSubmit={createLab} className="mb-5 flex gap-2">
            <input aria-label="New lab name" value={newLab} onChange={(e) => setNewLab(e.target.value)} placeholder="New lab name, e.g. Pilot Lab Lagos" className={`${select} flex-1`} />
            <button type="submit" className="flex items-center gap-1 rounded-xl bg-medical-600 px-3 py-2 text-sm font-semibold text-white hover:bg-medical-700"><Plus className="h-4 w-4" /> Create</button>
          </form>
          {labs.length === 0 && <p className="text-sm text-slate-500">No labs yet. Create your first one above.</p>}
          <ul className="space-y-4">
            {labs.map((l) => {
              const ms = members.filter((m) => m.lab_id === l.id);
              return (
                <li key={l.id} className="rounded-xl border border-slate-100 p-4">
                  <p className="font-semibold text-slate-900">{l.name} <span className="text-xs font-normal text-slate-400">({l.country_code})</span></p>
                  {ms.length === 0 ? <p className="text-xs text-slate-500">No members yet.</p> : (
                    <ul className="mt-2 space-y-1">
                      {ms.map((m) => {
                        const p = byId.get(m.user_id);
                        return (
                          <li key={m.user_id} className="flex items-center justify-between text-sm">
                            <span>{p?.full_name || p?.email || m.user_id} <span className="text-xs text-slate-400">· {m.member_role}</span></span>
                            <button onClick={() => void removeMember(m)} aria-label={`Remove ${p?.full_name ?? 'member'}`} className="text-slate-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <h2 className="mb-4 font-bold text-slate-900">Add a verified professional to a lab</h2>
          <form onSubmit={addMember} className="space-y-3">
            <select aria-label="Lab" value={add.labId} onChange={(e) => setAdd({ ...add, labId: e.target.value })} className={`${select} w-full`}>
              <option value="">Choose lab…</option>
              {labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <select aria-label="Professional" value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })} className={`${select} w-full`}>
              <option value="">Choose verified professional…</option>
              {professionals.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
            </select>
            <select aria-label="Lab role" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as MemberRow['member_role'] })} className={`${select} w-full`}>
              <option value="scientist">Scientist</option><option value="pathologist">Pathologist</option><option value="manager">Manager</option>
            </select>
            <button type="submit" disabled={!add.labId || !add.userId} className="w-full rounded-xl bg-medical-600 py-2.5 text-sm font-semibold text-white hover:bg-medical-700 disabled:opacity-50">Add to lab</button>
            {professionals.length === 0 && <p className="text-xs text-slate-500">Verify a professional first; only verified professionals can join a lab.</p>}
          </form>
        </Card>
      </div>

      <Modal open={confirmAdmin !== null} onClose={() => setConfirmAdmin(null)} title="Make this person an admin?">
        <p className="mb-6 text-sm text-slate-600">{confirmAdmin?.full_name || confirmAdmin?.email} will be able to see all users, verify professionals and manage labs.</p>
        <div className="flex justify-end gap-3">
          <button onClick={() => setConfirmAdmin(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold">Cancel</button>
          <button onClick={() => { if (confirmAdmin) void makeAdmin(confirmAdmin); setConfirmAdmin(null); }} className="rounded-xl bg-medical-600 px-4 py-2 text-sm font-bold text-white">Make admin</button>
        </div>
      </Modal>
      <Toast message={toast.message} />
    </>
  );
}
