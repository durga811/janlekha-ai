import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownRight, ArrowLeft, ArrowRight, AudioLines, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Clock3, Copy, House, LayoutGrid, LogOut, Mic, PenLine, Plus, QrCode, RotateCw, Send, ShieldCheck, Target, Trash2, Users } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { capturedCount, demoSignIn, fields, hasCollectedAnswers, isApproved, languages } from '../shared/schema.ts';
import type { Household, Interview, Language, Member } from '../shared/schema.ts';
import { messageOf, request, RequestError } from './api.ts';
import type { Capabilities, Workspace } from './api.ts';
import { AnswerForm, Recorder } from './forms.tsx';
import type { LeaveGuard } from './forms.tsx';
import { Brand } from './brand.tsx';
import { TimerChip } from './timer.tsx';
import { Dropdown } from './dropdown.tsx';
import householdArt from './assets/household.png';
import interviewArt from './assets/household-interview.png';
import './styles.css';

const Citizen = lazy(() => import('./voice.tsx').then(module => ({ default: module.Citizen })));
const VoiceRoom = lazy(() => import('./voice.tsx').then(module => ({ default: module.VoiceRoom })));

const labels = { completed: 'Completed', review: 'Review', submit: 'Ready to submit', pending: 'Pending', progress: 'In progress' };
const householdFilters = [{ value: 'all', label: 'All statuses' }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))];
const interviewLanguages = Object.entries(languages).map(([value, { label }]) => ({
  value, label, lang: value === 'od-IN' ? 'or' : value === 'hi-IN' ? 'hi' : 'en',
}));
function needsReview(member: Member) {
  return !isApproved(member) && !member.interview?.active &&
    (capturedCount(member.answers) === fields.length || Object.values(member.answers).some(answer => answer.state === 'conflict'));
}
function householdStatus(household: Household): keyof typeof labels {
  if (household.submittedAt) return 'completed';
  if (household.members.some(member => needsReview(member) || member.interview?.status === 'awaiting_apply' && member.interview.active)) return 'review';
  if (household.members.some(member => member.answers.relationship?.value === 'head') && household.members.every(member => isApproved(member) && !member.interview?.active)) return 'submit';
  return household.members.some(member => member.interview?.active || hasCollectedAnswers(member)) ? 'progress' : 'pending';
}
const sessionLabels: Record<Interview['status'], string> = {
  invited: 'Awaiting scan', connected: 'Connected', interviewing: 'Interviewing', disconnected: 'Disconnected',
  completed: 'Completed', incomplete: 'Incomplete', expired: 'Expired', revoked: 'Revoked', error: 'Provider error',
  processing: 'Processing recording', awaiting_apply: 'Ready to apply',
};
function collectionStatus(member: Member) {
  const session = member.interview;
  if (session?.active) {
    const label = session.status !== 'connected' ? sessionLabels[session.status] :
      session.mode === 'recorded' ? 'Recording in progress' : session.started ? 'Connecting' : 'Ready to start';
    return { label, tone: session.status === 'awaiting_apply' ? 'review' : 'progress' };
  }
  if (isApproved(member)) return { label: 'Approved', tone: 'completed' };
  if (needsReview(member)) return { label: labels.review, tone: 'review' };
  if (hasCollectedAnswers(member)) return { label: 'Incomplete', tone: 'progress' };
  return { label: 'Pending', tone: 'pending' };
}
function Tag({ label, tone }: { label: string; tone: string }) { return <span className={'tag ' + tone}><i />{label}</span>; }
function Metric({ icon, value, label }: { icon: ReactNode; value: string | number; label: string }) {
  return <div className="metric"><div><small>{label}</small><strong>{value}</strong></div><span>{icon}</span></div>;
}

function CensusPhase() {
  return <div className="census-phase"><strong>Census 2027</strong><span>Phase II · Population Enumeration</span></div>;
}

function Login({ done }: { done: () => Promise<void> }) {
  const [email, setEmail] = useState<string>(demoSignIn);
  const [password, setPassword] = useState<string>(demoSignIn);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await request('/login', 'POST', { email, password }); await done(); }
    catch (error) { setError(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <main className="login-page">
    <div className="login-story">
      <Brand />
      <div className="login-copy"><CensusPhase /><h1>Household interviews</h1>
        <p>Collect household answers in the language people are most comfortable speaking.</p>
        <div className="language-pills">
          <span>English</span><span lang="hi">हिंदी</span><span lang="or">ଓଡ଼ିଆ</span>
          <span>Other regional languages</span>
        </div>
        <div className="login-highlights">
          <ul>
            <li>Collect answers faster with guided voice interviews.</li>
            <li>Include more people with spoken interviews in regional languages.</li>
            <li>Help smaller teams reach more households with parallel QR interviews.</li>
            <li>Auto-fill forms from voice recordings.</li>
            <li>Validate answers before submission with human-in-the-loop review.</li>
          </ul>
          <img className="login-art" src={householdArt} alt="" width={330} height={330} loading="lazy" />
        </div>
      </div>
    </div>
    <div className="login-box"><form className="card" onSubmit={submit}>
      <div className="tile"><ShieldCheck size={22} /></div>
      <h2>Enumerator sign in</h2><p>Use the prefilled demo account to open sample households.</p>
      <label className="form-field">Email address<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label className="form-field">Password<input autoComplete="current-password" type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
      <button className="primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={18} /></button>
      {error && <p className="notice error" role="alert">{error}</p>}
    </form></div>
  </main>;
}

function Dashboard({ workspace, open }: { workspace: Workspace; open: (id: string, review?: boolean) => void }) {
  const [filter, setFilter] = useState<'all' | keyof typeof labels>('all');
  const { households, enumerator } = workspace;
  const completed = households.filter(household => household.submittedAt).length;
  const visible = households.filter(h => filter === 'all' || householdStatus(h) === filter);
  return <>
    <section className="hero">
      <div className="hero-content">
        <CensusPhase />
        <h1>Welcome, {enumerator.name.split(' ')[0]}.</h1>
        <p className="census-scope">This demo covers only <strong>{fields.length} of 40 questions</strong> in the <a href="https://www.censusindia.gov.in/census.website/en/CENSUS_ques" target="_blank" rel="noreferrer">official Phase II schedule</a>.</p>
      </div>
      <img className="hero-artwork" src={interviewArt} alt="" width={320} height={320} />
    </section>
    <div className="metrics">
      <Metric icon={<Target size={21} />} value={households.length} label="Assigned target" />
      <Metric icon={<CheckCircle2 size={21} />} value={completed} label="Completed" />
      <Metric icon={<Clock3 size={21} />} value={households.length - completed} label="Remaining" />
    </div>
    <section className="card household-table">
      <header className="section-head"><div><h2>Assigned households</h2><p>Select a household to collect or review answers.</p></div>
        <Dropdown label="Filter households" options={householdFilters} value={filter} onChange={value => setFilter(value as typeof filter)} />
      </header>
      <div className="table-heading"><span>Household</span><span>Members</span><span>Status</span><span /></div>
      {visible.map(h => {
        const status = householdStatus(h);
        const reviewCount = h.members.filter(needsReview).length;
        const applyCount = h.members.filter(member => member.interview?.status === 'awaiting_apply' && member.interview.active).length;
        const approvedCount = h.members.filter(isApproved).length;
        return <button className="house-row" key={h.id} onClick={() => open(h.id, status === 'review')}>
        <span className="row-name"><span className="tile"><House size={19} /></span><span><strong>{h.name}</strong>
          <small>{h.code}{reviewCount ? ' · Review ' + reviewCount : ''}{applyCount ? ' · Apply ' + applyCount : ''}{approvedCount ? ' · ' + approvedCount + ' approved' : ''}</small></span></span>
        <span className="row-members"><Users size={15} /> {h.members.length}<span className="row-member-label">{h.members.length === 1 ? 'member' : 'members'}</span></span>
        <Tag label={labels[status]} tone={status} /><ChevronRight className="row-chevron" size={19} />
      </button>; })}
      {!visible.length && <p className="empty">No households match this filter.</p>}
    </section>
  </>;
}

function InterviewCountdown({ interview }: { interview: Interview }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const phase = interview.status === 'invited' ? 'invite' : interview.started ? 'call' : 'start';
  const expires = phase === 'invite' ? interview.inviteExpires : interview.expires;
  const seconds = Math.max(0, Math.ceil((expires - now) / 1000));
  const label = phase === 'invite' ? 'Scan within' : phase === 'start' ? 'Start within' : 'Time left in call';
  return <TimerChip phase={phase} label={label} seconds={seconds} urgent={seconds <= 60} />;
}
type Method = Interview['mode'] | 'manual';
function CollectionMethods({ member, capabilities, language, setLanguage, proxy, setProxy, busy, onChoose }: {
  member: Member; capabilities: Capabilities; language: Language; setLanguage: (value: Language) => void;
  proxy: boolean; setProxy: (value: boolean) => void; busy: boolean; onChoose: (method: Method) => void;
}) {
  const child = member.minor || typeof member.answers.age?.value === 'number' && member.answers.age.value < 18;
  return <>
    <div className="form-field interview-language">
      <label htmlFor="interview-language">Interview language</label>
      <Dropdown id="interview-language" label="Interview language" options={interviewLanguages} value={language} disabled={busy}
        onChange={value => setLanguage(value as Language)} />
    </div>
    <label className="check"><input type="checkbox" checked={proxy} disabled={busy} onChange={e => setProxy(e.target.checked)} /> An authorized adult is answering for this member.</label>
    {child && <p className="notice">This member needs an adult proxy for voice or recorded interviews.</p>}
    <div className="method-grid">
      <button onClick={() => onChoose('live')} disabled={busy || !capabilities.voice || child && !proxy}><span className="tile"><Mic size={19} /></span><span><strong>Live AI interview</strong><small>Speak on this device</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('qr')} disabled={busy || !capabilities.voice || child || proxy}><span className="tile"><QrCode size={19} /></span><span><strong>Share a QR code</strong><small>Interview on another phone</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('recorded')} disabled={busy || !capabilities.recording || child && !proxy}><span className="tile"><AudioLines size={19} /></span><span><strong>Record and auto-fill</strong><small>Extract answers from a clip</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('manual')} disabled={busy}><span className="tile"><PenLine size={18} /></span><span><strong>Manual entry</strong><small>Type or select answers</small></span><ArrowDownRight size={16} /></button>
    </div>
    {!capabilities.voice && !capabilities.recording && <p className="subtle">Voice and recording need provider keys. Manual entry is available.</p>}
    {!capabilities.voice && capabilities.recording && <p className="subtle">Live and QR interviews need voice provider keys.</p>}
    {capabilities.voice && !capabilities.recording && <p className="subtle">Recording needs provider keys.</p>}
  </>;
}
type MemberPanel = 'methods' | 'answers';
function shortName(name: string) {
  const nickname = name.trim();
  return /^member\s+\S+$/i.test(nickname) ? nickname : nickname.split(/\s+/)[0];
}

function HouseholdView({ household, capabilities, refresh, back, openReview, invitations, leaveGuard, canLeave, onSave }: {
  household: Household; capabilities: Capabilities; refresh: () => Promise<void>; back: () => void; openReview: boolean;
  invitations: Map<string, string>; leaveGuard: LeaveGuard; canLeave: () => boolean; onSave: (member: Member) => void;
}) {
  const [selected, setSelected] = useState(() => (openReview && (household.members.find(needsReview) ||
    household.members.find(person => person.interview?.active && person.interview.status === 'awaiting_apply')) || household.members[0])?.id);
  const [panel, setPanel] = useState<MemberPanel>();
  const [language, setLanguage] = useState<Language>('en-IN');
  const [proxy, setProxy] = useState(false);
  const [hiddenQrs, setHiddenQrs] = useState<ReadonlySet<string>>(() => new Set());
  const [add, setAdd] = useState(false);
  const [nickname, setNickname] = useState('');
  const [newHead, setNewHead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const collectionPanel = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);

  const member = household.members.find(person => person.id === selected) || household.members[0];
  const session = member?.interview?.active ? member.interview : undefined;
  const approved = household.members.filter(isApproved).length;
  const collected = household.members.filter(person => capturedCount(person.answers) === fields.length).length;
  const readonly = Boolean(household.submittedAt);
  const status = householdStatus(household);
  const ready = status === 'submit';
  const head = household.members.find(person => person.answers.relationship?.value === 'head') ??
    household.members.find(person => person.role === 'Head' && person.answers.relationship?.value == null);
  const hasHead = head?.answers.relationship?.value === 'head';
  const view = session?.mode ?? (readonly ? 'answers' : panel ??
    (member && (hasCollectedAnswers(member) || isApproved(member)) ? 'answers' : 'methods'));
  const pendingQr = session?.mode === 'qr' && session.status === 'invited' ? session : undefined;
  const qrLink = pendingQr && !hiddenQrs.has(pendingQr.id) ? invitations.get(pendingQr.id) : undefined;

  useEffect(() => {
    const strip = tabs.current;
    const tab = strip?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!strip || !tab) return;
    const container = strip.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    if (item.left < container.left + 4) strip.scrollLeft += item.left - container.left - 4;
    else if (item.right > container.right - 4) strip.scrollLeft += item.right - container.right + 4;
  }, [member?.id]);

  function scrollToMember() {
    if (window.matchMedia('(max-width: 760px)').matches) {
      window.requestAnimationFrame(() => collectionPanel.current?.scrollIntoView({ block: 'start' }));
    }
  }
  function selectMember(person: Member) {
    setSelected(person.id);
    setPanel(undefined);
    setLanguage(person.interview?.language ?? 'en-IN');
    setProxy(Boolean(person.interview?.proxy));
    setNotice('');
    setError('');
  }
  function openPanel(next: MemberPanel) {
    if (!canLeave()) return;
    setPanel(next);
    setNotice('');
    setError('');
    scrollToMember();
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (error) { setError(messageOf(error)); }
    finally { setBusy(false); }
  }
  async function create(person: Member, mode: Interview['mode']) {
    await perform(async () => {
      const created = await request<{ interview: Interview; token?: string }>('/members/' + person.id + '/interviews', 'POST', { mode, language, proxy: mode !== 'qr' && proxy });
      if (created.token) {
        invitations.set(created.interview.id, location.origin + '/join#' + created.token);
      }
      setPanel(undefined);
      await refresh();
      scrollToMember();
    });
  }
  async function afterSession(next: MemberPanel) {
    setPanel(next);
    if (next === 'methods') setNotice('Session ended. Saved answers are still available.');
    await refresh().catch(() => {});
    scrollToMember();
  }
  function endQr(interview: Interview, switchMethod: boolean) {
    if (!window.confirm('End this QR interview? Its invitation will close. Saved answers will be kept.')) return;
    void perform(async () => {
      await request('/interviews/' + interview.id + '/end', 'POST');
      invitations.delete(interview.id);
      await afterSession(switchMethod ? 'methods' : 'answers');
    });
  }
  async function invitationLink(interview: Interview) {
    const stored = invitations.get(interview.id);
    if (stored) return stored;
    const { token } = await request<{ token: string }>('/interviews/' + interview.id + '/invitation', 'POST');
    const link = location.origin + '/join#' + token;
    invitations.set(interview.id, link);
    return link;
  }
  function showInvitation(interview: Interview) {
    if (qrLink) { setHiddenQrs(current => new Set(current).add(interview.id)); return; }
    void perform(async () => {
      await invitationLink(interview);
      setHiddenQrs(current => {
        const visible = new Set(current);
        visible.delete(interview.id);
        return visible;
      });
    });
  }
  function copyInvitation(interview: Interview) {
    void perform(async () => {
      const stored = invitations.get(interview.id);
      if (!stored && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const content = invitationLink(interview).then(link => new Blob([link], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        if (!navigator.clipboard?.writeText) throw new Error('Copy link is unavailable in this browser. Open the QR code to share the invitation.');
        await navigator.clipboard.writeText(stored ?? await invitationLink(interview));
      }
      setNotice('Invitation link copied.');
    });
  }
  function advance(approvedMember: Member) {
    const index = household.members.findIndex(person => person.id === approvedMember.id);
    const remaining = [...household.members.slice(index + 1), ...household.members.slice(0, index)];
    const next = remaining.find(person => !isApproved(person) && !person.interview?.active);
    if (next) selectMember(next);
    setNotice(shortName(approvedMember.name) + ' approved.');
  }

  return <>
    <button className="text-button breadcrumb" onClick={back}><ArrowLeft size={17} /> Assigned households</button>
    <section className="house-title"><div className="tile big"><House size={26} /></div><div><div className="kicker">{household.code}</div><h1>{household.name}</h1></div>
      <Tag tone={status} label={labels[status]} /></section>
    <div className="metrics">
      <Metric label="Members" value={household.members.length} icon={<Users size={21} />} />
      <Metric label="Collected" value={collected} icon={<ClipboardList size={21} />} />
      <Metric label="Approved" value={approved} icon={<ShieldCheck size={21} />} />
    </div>
    <div className="workspace-grid">
      <section className="card roster">
        <div className="section-head">
          <h2>Household members</h2>
          {!readonly && <button className="text-button" aria-expanded={add} onClick={() => setAdd(!add)}><Plus size={17} /> Add member</button>}
        </div>
        <div className="member-list" ref={tabs} role="tablist" aria-label="Household members">
          {household.members.map((person, index) => {
            const status = collectionStatus(person);
            const current = member?.id === person.id;
            return <button className="member-tab" role="tab" key={person.id} id={'member-tab-' + person.id}
              aria-controls="member-work" aria-selected={current} tabIndex={current ? 0 : -1} disabled={busy}
              onClick={() => { if (!current && canLeave()) selectMember(person); }}
              onKeyDown={event => {
                const count = household.members.length;
                const target = { ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count, Home: 0, End: count - 1 }[event.key];
                if (target === undefined) return;
                event.preventDefault();
                if (target === index || !canLeave()) return;
                selectMember(household.members[target]);
                tabs.current?.querySelectorAll('button')[target]?.focus({ preventScroll: true });
              }}>
              <span className="member-tab-name"><strong>{shortName(person.name)}</strong>{head?.id === person.id && <span className="head-badge">Head</span>}</span>
              <Tag tone={status.tone} label={status.label} />
            </button>;
          })}
        </div>
        {add && !readonly && <form className="add-form" onSubmit={event => {
          event.preventDefault();
          if (!canLeave()) return;
          void perform(async () => {
            const result = await request<{ id: string }>('/households/' + household.id + '/members', 'POST', { nickname, head: !head && newHead });
            await refresh();
            setSelected(result.id); setPanel(undefined); setLanguage('en-IN'); setProxy(false); setAdd(false); setNickname(''); setNewHead(false);
          });
        }}>
          <label className="form-field">Nickname or short name<input value={nickname} onChange={e => setNickname(e.target.value)} maxLength={60} required /></label>
          {!head && <label className="check"><input type="checkbox" checked={newHead} onChange={e => setNewHead(e.target.checked)} /> Head of household</label>}
          <button className="primary" disabled={busy}>Confirm add member</button>
        </form>}
      </section>
      <div className="member-work" ref={collectionPanel} id="member-work" role={member ? 'tabpanel' : undefined}
        aria-labelledby={member ? 'member-tab-' + member.id : undefined}>
        {error && <p className="notice error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {member && !session && !readonly && (view === 'answers' || hasCollectedAnswers(member)) && <div className="member-heading">
          {view === 'answers' && <button className="text-button" onClick={() => openPanel('methods')}><ArrowLeft size={16} /> Other collection methods</button>}
          {view === 'methods' && hasCollectedAnswers(member) && <button className="text-button" onClick={() => openPanel('answers')}><ClipboardCheck size={17} /> {isApproved(member) ? 'View answers' : 'Review answers'}</button>}
        </div>}
        {member && view === 'methods' && <>
          <section className="card methods">
            <div className="section-head"><div><h3>Choose a collection method</h3><p>{capturedCount(member.answers)} of {fields.length} answers captured</p></div><Mic className="method-icon" size={21} /></div>
            <CollectionMethods member={member} capabilities={capabilities} language={language} setLanguage={setLanguage}
              proxy={proxy} setProxy={setProxy} busy={busy} onChoose={method => {
                if (method === 'manual') openPanel('answers');
                else void create(member, method);
              }} />
          </section>
          <button className="text-button danger" disabled={busy} onClick={() => {
            if (window.confirm('Remove ' + member.name + ' and their saved answers from this household?')) {
              void perform(async () => {
                await request('/members/' + member.id, 'DELETE');
                const next = household.members.find(person => person.id !== member.id);
                if (next) selectMember(next);
                await refresh();
              });
            }
          }}><Trash2 size={16} /> Remove member</button>
        </>}
        {member && session?.mode === 'qr' && <section className="card">
          <div className="section-head"><div><h3>QR interview</h3><p>{collectionStatus(member).label} · {languages[session.language].name}</p></div><QrCode size={23} /></div>
          <InterviewCountdown interview={session} />
          {qrLink && <div className="qr-code"><QRCodeSVG value={qrLink} level="M" size={164} marginSize={3} title="Member interview invitation" /></div>}
          <p className="subtle">You can open another member’s tab while this interview is active. Switching this member’s collection method ends their QR session.</p>
          <div className="actions">
            {pendingQr && <>
              <button className="primary" aria-expanded={Boolean(qrLink)} disabled={busy} onClick={() => showInvitation(pendingQr)}><QrCode size={16} /> {qrLink ? 'Hide QR' : 'Show QR'}</button>
              <button disabled={busy} onClick={() => copyInvitation(pendingQr)}><Copy size={16} /> Copy link</button>
            </>}
            <button disabled={busy} onClick={() => endQr(session, true)}>Switch collection method</button>
            <button disabled={busy} onClick={() => endQr(session, false)}>End session</button>
          </div>
        </section>}
        {member && session?.mode === 'live' && <Suspense fallback={<p role="status">Loading voice interview…</p>}>
          <VoiceRoom key={session.id} session={session} captured={capturedCount(member.answers)} base={'/interviews/' + session.id}
            close={() => afterSession('answers')} switchMethod={() => afterSession('methods')} />
        </Suspense>}
        {member && session?.mode === 'recorded' && <Recorder key={session.id} interview={session} member={member}
          leaveGuard={leaveGuard} close={afterSession} />}
        {member && view === 'answers' && <AnswerForm key={member.id} member={member} readonly={readonly} canBeHead={!head || head.id === member.id}
          leaveGuard={leaveGuard} onSaved={onSave} next={advance} />}
        {!member && <p className="notice">Add a member to begin collection.</p>}
      </div>
    </div>
    <section className="card submit-card">
      <div className="tile big">{readonly ? <CheckCircle2 size={25} /> : <Send size={24} />}</div>
      <div><h3>{readonly ? 'Household submitted' : 'Household submission'}</h3>
        <p>{approved} of {household.members.length} members approved</p>
        {!readonly && !ready && <small>{!hasHead && household.members.length ? 'Assign a head of household and approve all members.' : 'Approve all members and finish their active sessions to submit.'}</small>}
      </div>
      {readonly ? <button onClick={back}>Return to dashboard</button> : ready && <button className="primary" disabled={busy} onClick={() => {
        if (canLeave() && window.confirm('Submit this household’s reviewed answers?')) {
          void perform(async () => { await request('/households/' + household.id + '/submit', 'POST'); await refresh(); });
        }
      }}>Confirm submission <ChevronRight size={17} /></button>}
    </section>
  </>;
}

function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<{ id: string; review: boolean }>();
  const [refreshing, setRefreshing] = useState(false);
  const refreshSequence = useRef(0);
  const refreshPending = useRef(false);
  const leaveGuard = useRef<LeaveGuard['current']>(null);
  const invitations = useRef(new Map<string, string>());
  const [error, setError] = useState('');
  const [capabilities, setCapabilities] = useState({ voice: false, recording: false });
  async function refresh(background = false) {
    if (background && refreshPending.current) return;
    const sequence = ++refreshSequence.current;
    refreshPending.current = true;
    try {
      const snapshot = await request<Workspace>('/workspace');
      if (sequence !== refreshSequence.current) return;
      setWorkspace(snapshot);
      setError('');
    } catch (error) {
      if (sequence !== refreshSequence.current) return;
      if (error instanceof RequestError && error.status === 401) { setWorkspace(undefined); setActive(undefined); invitations.current.clear(); return; }
      setError(messageOf(error));
      throw error;
    } finally {
      if (sequence === refreshSequence.current) refreshPending.current = false;
    }
  }
  function saveMember(member: Member) {
    const householdId = active?.id;
    refreshSequence.current++;
    refreshPending.current = false;
    setWorkspace(current => current && ({
      ...current,
      households: current.households.map(household => household.id === householdId ?
        { ...household, members: household.members.map(person => person.id === member.id ? member : person) } : household),
    }));
  }
  function canLeave() {
    const guard = leaveGuard.current;
    if (!guard) return true;
    if (guard.block) { window.alert(guard.message); return false; }
    return window.confirm(guard.message);
  }
  function goBack() { if (canLeave()) setActive(undefined); }
  async function refreshNow() {
    setRefreshing(true);
    try { await refresh(); }
    catch { /* The workspace displays the request error. */ }
    finally { setRefreshing(false); }
  }
  useEffect(() => {
    void refresh().catch(() => {}).finally(() => setLoading(false));
    void request<Capabilities>('/health').then(setCapabilities).catch(() => {});
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [active?.id]);
  useEffect(() => {
    if (!workspace) return;
    const update = () => { if (!document.hidden) void refresh(true).catch(() => {}); };
    const timer = setInterval(update, 2500);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [Boolean(workspace)]);
  if (loading) return <main className="loading"><Brand /><p role="status">Loading workspace…</p></main>;
  if (!workspace) return <Login done={refresh} />;
  const household = workspace.households.find(h => h.id === active?.id);
  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <button className="nav-button" aria-label="Go to dashboard" onClick={goBack}><LayoutGrid size={18} /> <span>Workspace</span><ChevronDown size={14} /></button>
      <div className="side-bottom">
        <button className="account" aria-label="Sign out" onClick={() => {
          if (canLeave()) void request('/logout', 'POST').then(() => refresh()).catch(e => setError(messageOf(e)));
        }}>
          <span className="avatar">RD</span><span><strong>{workspace.enumerator.name}</strong><small>{workspace.enumerator.id}</small></span><LogOut size={17} aria-label="Sign out" />
        </button>
      </div>
    </aside>
    <main className="app-main">
      <header className="toolbar"><strong>{household ? 'Household workspace' : 'Enumerator dashboard'}</strong>
        <div className="toolbar-actions">
          <button aria-label="Refresh workspace" disabled={refreshing} onClick={() => void refreshNow()} title="Refresh workspace"><RotateCw size={15} /> <span>Refresh</span></button>
        </div>
      </header>
      <div className="content">
        {error && <p className="notice error" role="alert">{error}</p>}
        {household ? <HouseholdView key={household.id} household={household} capabilities={capabilities} refresh={refresh} openReview={Boolean(active?.review)}
          back={goBack} invitations={invitations.current} leaveGuard={leaveGuard} canLeave={canLeave} onSave={saveMember} />
          : <Dashboard workspace={workspace} open={(id, review = false) => { setActive({ id, review }); void refresh().catch(() => {}); }} />}
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(/^\/(join|interview)(\/|$)/.test(location.pathname) ? <Suspense fallback={<main className="loading"><Brand compact /><p role="status">Opening interview…</p></main>}><Citizen /></Suspense> : <App />);
