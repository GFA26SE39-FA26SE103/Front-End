import { useConfirm } from '../components/ConfirmDialog';
import { Pager } from '../components/Pager';
import { pageCount } from '../components/paging';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { createAccount, listAccounts, listRoles, listStaffSpecialties, resendAccountInvitation, setAccountEnabled, updateAccount, type AccountRecord, type RoleRecord, type StaffSpecialtyRecord } from '../api/accounts';
import { ApiError } from '../api/client';
import { roleLabel } from '../auth/roles';
import { clearSession, loadSession, updateSessionUser } from '../auth/session';
import { AdminLayout } from '../components/AdminLayout';
import { Button, Card, CardHeader, Chip, type Tone } from '../components/ui';
import s from './UsersRoles.module.css';

type Editor = { userId: string | null; fullName: string; email: string; roleId: string; specialtyId: string };
const roleTone: Record<string, Tone> = { ADMIN: 'primary', OPERATOR: 'primary', MANAGER: 'purple', STAFF: 'warning' };
const PAGE_SIZE = 10;

function editUser(user: AccountRecord): Editor {
  return { userId: user.userId, fullName: user.fullName, email: user.email, roleId: user.roleId, specialtyId: user.specialtyId ?? '' };
}
function newUser(roles: RoleRecord[]): Editor {
  return { userId: null, fullName: '', email: '', roleId: roles.find((role) => role.name === 'STAFF')?.roleId ?? roles[0]?.roleId ?? '', specialtyId: '' };
}
function errorMessage(reason: unknown): string {
  if (reason instanceof ApiError) {
    if (reason.code === 'LAST_ACTIVE_ADMIN') return 'The last active Administrator cannot be disabled or assigned another role. Refresh the account list and try again.';
    if (reason.code === 'DUPLICATE') return 'An account with this email already exists.';
    if (reason.status === 403) return 'Only an Administrator can manage accounts.';
    return reason.message;
  }
  return 'Could not complete the request. Check your connection and try again.';
}

function AccountDialog({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>('input')?.focus();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return <dialog ref={ref} className={s.dialog} aria-labelledby={titleId} onCancel={(event) => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <div className={s.dialogHeader}>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className={s.dialogClose} aria-label="Close account form" disabled={busy} onClick={onClose}>×</button>
    </div>
    {children}
  </dialog>;
}

export default function UsersRoles() {
  const navigate = useNavigate();
  const { confirm, guardDiscard, confirmDialog } = useConfirm();
  const [initialEditor, setInitialEditor] = useState<Editor | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [specialties, setSpecialties] = useState<StaffSpecialtyRecord[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [roleFilter, setRoleFilter] = useState('');
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [chosenPage, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([listAccounts(controller.signal), listRoles(controller.signal), listStaffSpecialties(controller.signal)]).then(([users, availableRoles, availableSpecialties]) => {
      if (controller.signal.aborted) return;
      setAccounts(users);
      setRoles(availableRoles);
      setSpecialties(availableSpecialties);
      setReady(true);
      setLoadError('');
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setLoadError(errorMessage(reason));
    });
    return () => controller.abort();
  }, [reload]);

  const selected = accounts.find((user) => user.userId === editor?.userId);
  const selectedRole = roles.find((role) => role.roleId === editor?.roleId);
  const activeAdmins = accounts.filter((user) => user.role === 'ADMIN' && user.status === 'ACTIVE').length;
  const lastAdmin = selected?.role === 'ADMIN' && selected.status === 'ACTIVE' && activeAdmins <= 1;
  const self = selected?.userId === loadSession()?.user.userId;
  const search = query.trim().toLowerCase();
  const visible = accounts.filter(user =>
    (!statusFilter || (statusFilter === 'DISABLED' ? user.status === 'DISABLED' : user.status !== 'DISABLED')) &&
    (!roleFilter || user.roleId === roleFilter) &&
    (!specialtyFilter || user.specialtyId === specialtyFilter) &&
    (user.fullName.toLowerCase().includes(search) || user.email.toLowerCase().includes(search)));
  const page = Math.min(chosenPage, pageCount(visible.length, PAGE_SIZE));

  const dirty = Boolean(editor) && JSON.stringify(editor) !== JSON.stringify(initialEditor);
  useEffect(() => { if (!dirty) return; const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn); },[dirty]);
  function choose(next: Editor) {
    setInitialEditor({...next});
    setEditor(next);
    setError('');
    setNotice('');
  }
  function closeEditor() {
    if (busy) return;
    guardDiscard(dirty, 'Your unsaved account details will be lost.', () => { setEditor(null); setError(''); });
  }
  function accept(updated: AccountRecord, message: string) {
    setAccounts((current) => current.some((user) => user.userId === updated.userId)
      ? current.map((user) => user.userId === updated.userId ? updated : user)
      : [...current, updated]);
    setEditor(null);
    setNotice(message);
    const currentUser = loadSession()?.user;
    if (currentUser?.userId === updated.userId) {
      if (updated.status !== 'ACTIVE' || updated.role !== currentUser.role) {
        clearSession();
        navigate('/login?reason=access-changed', { replace: true });
      } else updateSessionUser(updated);
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    if (!editor.fullName.trim() || !editor.roleId) {
      setError('Enter a full name and select a role.');
      return;
    }
    if (selectedRole?.name === 'STAFF' && !editor.specialtyId) {
      setError('Please select a specialty');
      return;
    }
    if (self && selectedRole?.name !== selected?.role && !await confirm({title:'Change your role?',message:'Saving this role change signs you out immediately.',confirmLabel:'Save role change'})) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const request = {
        fullName: editor.fullName.trim(),
        roleId: editor.roleId,
        specialtyId: selectedRole?.name === 'STAFF' ? editor.specialtyId || null : null,
      };
      const updated = editor.userId
        ? await updateAccount(editor.userId, request)
        : await createAccount({ ...request, email: editor.email.trim() });
      accept(updated, editor.userId ? 'Account changes saved.' : invitationNotice(updated));
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  async function changeStatus() {
    if (!selected || busy || lastAdmin) return;
    if (dirty && !await confirm({title:'Discard account edits?',message:'Unsaved account details will not be saved by this access change.',confirmLabel:'Discard changes',cancelLabel:'Keep editing'})) return;
    const enabling=selected.status === 'DISABLED';
    if (!await confirm({title:enabling?'Enable account?':'Disable account?',message:`${selected.email}: ${enabling?'Allow access again.':'Block access to the system.'}${self?' You will be signed out.':''}`,confirmLabel:enabling?'Confirm enable':'Confirm disable'})) return;
    setBusy(true);
    setError('');
    setNotice('');
    const enabled = selected.status === 'DISABLED';
    try {
      accept(await setAccountEnabled(selected.userId, enabled), enabled ? 'Account enabled.' : 'Account disabled. Existing sessions can no longer access the system.');
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  function invitationNotice(user: AccountRecord) {
    return user.invitationEmailStatus === 'SENT'
      ? 'Account invitation sent.'
      : 'Account created, but the invitation email is not confirmed. Open Edit to resend the invitation.';
  }
  async function resendInvitation() {
    if (!selected || busy) return;
    if (dirty && !await confirm({title:'Discard account edits?',message:'Resending an invitation does not save your account edits.',confirmLabel:'Discard changes',cancelLabel:'Keep editing'})) return;
    if (!await confirm({title:'Resend invitation?',message:`Send a new invitation to ${selected.email}. The previous temporary password will no longer work.`,confirmLabel:'Send new invitation'})) return;
    setBusy(true); setError('');
    try {
      const updated = await resendAccountInvitation(selected.userId);
      accept(updated, updated.invitationEmailStatus === 'SENT'
        ? 'A new account invitation was sent. The previous temporary password no longer works.'
        : 'The invitation email is not confirmed. Wait a minute, then try sending it again.');
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }
  function refresh() {
    setEditor(null);
    setReady(false);
    setLoadError('');
    setError('');
    setNotice('');
    setReload((value) => value + 1);
  }

  return (
    <AdminLayout title="Users & Roles">
      {confirmDialog}
      <div className={s.workspace}>
        <Card className={s.users}>
          <CardHeader title="Users">
            <Button disabled={busy || !ready || !roles.length} onClick={() => choose(newUser(roles))}>Create account</Button>
          </CardHeader>
          {notice && <p className={s.success} role="status">{notice}</p>}
          {loadError ? <div className={s.feedback} role="alert"><p>{loadError}</p><Button variant="secondary" onClick={refresh}>Retry loading accounts</Button></div>
            : !ready ? <p role="status" className={s.note}>Loading accounts, roles and Staff specialties…</p>
            : <>
              <div className={s.filters}>
                <label className={s.search}>Search accounts<input type="search" placeholder="Name or email" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
                <label className={s.search}>Account status<select value={statusFilter} onChange={event=>{setStatusFilter(event.target.value);setPage(1);}}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="DISABLED">Disabled</option></select></label>
                <label className={s.search}>Filter by role<select value={roleFilter} onChange={event => { setRoleFilter(event.target.value); setPage(1); }}>
                  <option value="">All roles</option>
                  {roles.map(role => <option key={role.roleId} value={role.roleId}>{roleLabel(role.name)}</option>)}
                </select></label>
                <label className={s.search}>Filter by specialty<select value={specialtyFilter} onChange={event => { setSpecialtyFilter(event.target.value); setPage(1); }}>
                  <option value="">All specialties</option>
                  {specialties.map(item => <option key={item.specialtyId} value={item.specialtyId}>{item.name}</option>)}
                </select></label>
              </div>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Specialty</th><th>Status</th><th>Action</th></tr></thead>
                  <tbody>{visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((user) => <tr key={user.userId} className={selected?.userId === user.userId ? s.rowSelected : ''}>
                    <td className={s.person}>{user.fullName}</td>
                    <td className={s.email}>{user.email}</td>
                    <td><Chip tone={roleTone[user.role] ?? 'neutral'} pill>{roleLabel(user.role)}</Chip></td>
                    <td className={s.specialty}>{user.role === 'STAFF' ? user.specialtyName || 'Not assigned' : '—'}</td>
                    <td><Chip tone={user.status === 'DISABLED' ? 'neutral' : 'success'}>{user.status === 'DISABLED' ? 'Disabled' : 'Active'}</Chip>{user.mustChangePassword && <p className={s.note}>Password change required · {user.invitationEmailStatus === 'SENT' ? 'Invitation sent' : 'Invitation delivery unconfirmed'}</p>}</td>
                    <td><Button variant="secondary" disabled={busy} aria-label={`Edit ${user.email}`} onClick={() => choose(editUser(user))}>Edit</Button></td>
                  </tr>)}</tbody>
                </table>
              </div>
              <Pager label="User" page={page} pageSize={PAGE_SIZE} total={visible.length} onChange={setPage} />
              {!visible.length && <p className={s.note}>{accounts.length ? 'No accounts match your search.' : 'No accounts yet. Create an account to get started.'}</p>}
            </>}
        </Card>

        {ready && editor && <AccountDialog title={editor.userId ? 'Edit account' : 'Create account'} busy={busy} onClose={closeEditor}>
            {self && <p className={s.note}>You are editing your own account.</p>}
            <form className={s.form} onSubmit={save} aria-busy={busy}>
              <fieldset disabled={busy}><legend>Account details</legend>
                <label>Full name<input autoComplete="name" required maxLength={150} value={editor.fullName} onChange={(event) => setEditor({ ...editor, fullName: event.target.value })} /></label>
                <label>Email<input type="email" autoComplete="off" required maxLength={255} readOnly={Boolean(editor.userId)} value={editor.email} onChange={(event) => setEditor({ ...editor, email: event.target.value })} /></label>
                {!editor.userId && <p className={s.note}>Temporary password will be emailed (valid for 24 hours).</p>}
                <label>Role<select disabled={lastAdmin} required value={editor.roleId} onChange={(event) => {
                  const roleId = event.target.value;
                  const nextRole = roles.find((role) => role.roleId === roleId);
                  setEditor({ ...editor, roleId, specialtyId: nextRole?.name === 'STAFF' ? editor.specialtyId : '' });
                }}>
                  {roles.map((role) => <option key={role.roleId} value={role.roleId}>{roleLabel(role.name)}</option>)}
                </select></label>
                {selectedRole?.name === 'STAFF' && <label>Staff specialty (required)<select aria-required="true" aria-label="Staff specialty" value={editor.specialtyId} onChange={(event) => { setEditor({ ...editor, specialtyId: event.target.value }); if (event.target.value && error === 'Please select a specialty') setError(''); }}>
                  <option value="">Select specialty</option>
                  {specialties.map((specialty) => <option key={specialty.specialtyId} value={specialty.specialtyId}>{specialty.name}</option>)}
                </select></label>}
                {lastAdmin && <p className={s.note}>This is the last active Administrator. Its role and active status must be preserved.</p>}
                {self && !lastAdmin && <p className={s.note}>Changing your own role or disabling your account signs you out immediately.</p>}
                <div className={s.formActions}>
                  <Button variant="secondary" disabled={busy} onClick={closeEditor}>Cancel</Button>
                  <Button type="submit" disabled={busy || !roles.length}>{busy ? 'Saving…' : editor.userId ? 'Save changes' : 'Create account'}</Button>
                </div>
                {dirty && <p className={s.note}>Unsaved account details</p>}
                {selected && <section className={s.accessSection}><h3>Account access</h3><p className={s.note}>{selected.status === 'DISABLED' ? 'Disabled' : 'Active'}</p><Button block variant={selected.status !== 'DISABLED' ? 'dangerGhost' : 'secondary'} disabled={busy || lastAdmin} onClick={() => void changeStatus()}>{selected.status !== 'DISABLED' ? 'Disable account' : 'Enable account'}</Button></section>}
                {selected?.mustChangePassword && selected.status !== 'DISABLED' && <section className={s.accessSection}><h3>Invitation</h3><p className={s.note}>Password change required · {selected.invitationEmailStatus === 'SENT' ? 'Invitation sent' : 'Invitation delivery unconfirmed'}</p><Button block variant="secondary" disabled={busy} onClick={() => void resendInvitation()}>Resend account invitation</Button></section>}
              </fieldset>
              {error && <p className={s.error} role="alert">{error}</p>}
            </form>
        </AccountDialog>}
      </div>
    </AdminLayout>
  );
}
