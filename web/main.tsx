import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownRight, ArrowLeft, ArrowRight, AudioLines, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Clock3, Copy, House, LayoutGrid, LogOut, Mic, PenLine, Plus, QrCode, RotateCw, Send, ShieldCheck, Target, Trash2, Users } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { capturedCount, fields, hasCollectedAnswers, isApproved, languages } from '../shared/schema.ts';
import type { Household, Interview, Language, Member } from '../shared/schema.ts';
import { messageOf, request, RequestError } from './api.ts';
import type { Capabilities, Workspace } from './api.ts';
import { AnswerForm, Recorder } from './forms.tsx';
import { Brand } from './brand.tsx';
import { TimerChip } from './timer.tsx';
import householdArt from './assets/household.png';
import interviewArt from './assets/household-interview.png';
import './styles.css';

const Citizen = lazy(() => import('./voice.tsx').then(module => ({ default: module.Citizen })));
const VoiceRoom = lazy(() => import('./voice.tsx').then(module => ({ default: module.VoiceRoom })));

const labels = { completed: 'Completed', review: 'Review', submit: 'Ready to submit', pending: 'Pending', progress: 'In progress' };
function needsReview(member: Member) {
  return !isApproved(member) && !member.interview?.active &&
    (capturedCount(member.answers) === fields.length || Object.values(member.answers).some(answer => answer.state === 'conflict'));
}
function householdStatus(household: Household): keyof typeof labels {
  if (household.submittedAt) return 'completed';
  if (household.members.some(member => needsReview(member) || member.interview?.status === 'awaiting_apply')) return 'review';
  if (household.members.length && household.members.every(member => isApproved(member) && !member.interview?.active)) return 'submit';
  return household.members.some(member => member.interview?.active || hasCollectedAnswers(member)) ? 'progress' : 'pending';
}
const sessionLabels: Record<Interview['status'], string> = {
  invited: 'Awaiting scan', connected: 'Connected', interviewing: 'Interviewing', disconnected: 'Disconnected',
  completed: 'Completed', incomplete: 'Incomplete', expired: 'Expired', revoked: 'Revoked', error: 'Provider error',
  processing: 'Processing recording', awaiting_apply: 'Ready to apply',
};
const methodLabels = { qr: 'QR interview', live: 'Live AI', recorded: 'Recorded interview' };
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      <h2>Enumerator sign in</h2><p>Sign in to open your assigned households.</p>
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
        <select aria-label="Filter households" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="all">All statuses</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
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
  const langTag = (id: string) => id === 'od-IN' ? 'or' : id.slice(0, 2);
  return <>
    <label className="form-field interview-language">Interview language
      <select lang={langTag(language)} value={language} disabled={busy} onChange={e => setLanguage(e.target.value as Language)}>
        {Object.entries(languages).map(([key, value]) => <option key={key} value={key} lang={langTag(key)}>{value.label}</option>)}
      </select>
    </label>
    <label className="check"><input type="checkbox" checked={proxy} disabled={busy} onChange={e => setProxy(e.target.checked)} /> An authorized adult is answering for this member.</label>
    {child && <p className="notice">This member needs an adult proxy for voice or recorded interviews.</p>}
    <div className="method-grid">
      <button onClick={() => onChoose('live')} disabled={busy || !capabilities.voice || child && !proxy}><span className="tile"><Mic size={19} /></span><span><strong>Live AI interview</strong><small>Speak on this device</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('qr')} disabled={busy || !capabilities.voice || child || proxy}><span className="tile"><QrCode size={19} /></span><span><strong>Share a QR code</strong><small>Interview on another phone</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('recorded')} disabled={busy || !capabilities.recording || child && !proxy}><span className="tile"><AudioLines size={19} /></span><span><strong>Record and auto-fill</strong><small>Extract answers from a clip</small></span><ArrowDownRight size={16} /></button>
      <button onClick={() => onChoose('manual')} disabled={busy}><span className="tile"><PenLine size={18} /></span><span><strong>Manual entry</strong><small>Type or select answers</small></span><ArrowDownRight size={16} /></button>
    </div>
    {!capabilities.voice && <p className="subtle">Live voice and QR interviews are currently unavailable.</p>}
  </>;
}
type Panel = 'methods' | 'manual' | 'review' | 'qr' | 'live' | 'recorded';
function HouseholdView({ household, capabilities, refresh, back, openReview, invitations }: {
  household: Household; capabilities: Capabilities; refresh: () => Promise<void>; back: () => void; openReview: boolean;
  invitations: Map<string, string>;
}) {
  const firstReview = openReview && household.members.find(needsReview);
  const firstRecording = openReview && !firstReview && household.members.find(member => member.interview?.active && member.interview.status === 'awaiting_apply');
  const [selected, setSelected] = useState(firstReview ? firstReview.id : firstRecording ? firstRecording.id : household.members[0]?.id);
  const [panel, setPanel] = useState<Panel>(firstReview ? 'review' : firstRecording ? 'recorded' : 'methods');
  const [language, setLanguage] = useState<Language>('en-IN');
  const [proxy, setProxy] = useState(false);
  const [visibleQr, setVisibleQr] = useState<string>();
  const [inlineMember, setInlineMember] = useState<string>();
  const [add, setAdd] = useState(false);
  const [nickname, setNickname] = useState('');
  const [newHead, setNewHead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const collectionPanel = useRef<HTMLDivElement>(null);

  const member = household.members.find(person => person.id === selected) || household.members[0];
  const session = member?.interview;
  const active = session?.active;
  const approved = household.members.filter(isApproved).length;
  const collected = household.members.filter(m => capturedCount(m.answers) === fields.length).length;
  const readonly = Boolean(household.submittedAt);
  const ready = household.members.length > 0 && approved === household.members.length && !household.members.some(m => m.interview?.active);
  const head = household.members.find(m => m.answers.relationship?.value === 'head') ??
    household.members.find(m => m.role === 'Head' && m.answers.relationship?.value == null);
  function openPanel(view: Panel) {
    setPanel(view);
    if (window.matchMedia('(max-width: 760px)').matches) {
      window.requestAnimationFrame(() => collectionPanel.current?.scrollIntoView({ block: 'start' }));
    }
  }
  function selectMember(person: Member) {
    if (person.id !== member?.id) {
      setProxy(Boolean(person.interview?.proxy));
      setLanguage(person.interview?.language || 'en-IN');
    }
    setSelected(person.id);
    setError('');
    setNotice('');
  }
  function select(person: Member, view: Panel) {
    selectMember(person);
    setInlineMember(undefined);
    openPanel(view);
  }
  function toggleMethods(person: Member) {
    if (inlineMember === person.id) {
      setInlineMember(undefined);
      return;
    }
    selectMember(person);
    setInlineMember(person.id);
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (error) { setError(messageOf(error)); }
    finally { setBusy(false); }
  }
  async function create(person: Member, mode: Interview['mode']) {
    const inParallelView = panel === 'qr';
    await perform(async () => {
      const created = await request<{ interview: Interview; token?: string }>('/members/' + person.id + '/interviews', 'POST', { mode, language, proxy: mode !== 'qr' && proxy });
      if (created.token) {
        invitations.set(created.interview.id, location.origin + '/join#' + created.token);
        setVisibleQr(created.interview.id);
      }
      await refresh();
      setSelected(person.id);
      setInlineMember(undefined);
      if (!inParallelView || mode !== 'qr') openPanel(mode);
      else window.requestAnimationFrame(() => document.getElementById('parallel-member-' + person.id)?.scrollIntoView({ block: 'nearest' }));
    });
  }
  function renderMethods(person: Member) {
    return <CollectionMethods member={person} capabilities={capabilities} language={language} setLanguage={setLanguage}
      proxy={proxy} setProxy={setProxy} busy={busy} onChoose={method => {
        if (method === 'manual') select(person, 'manual');
        else void create(person, method);
      }} />;
  }
  function revoke(id: string) {
    void perform(async () => { await request('/interviews/' + id + '/end', 'POST'); await refresh(); setNotice('Session ended. Saved answers are ready to edit.'); });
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
    if (visibleQr === interview.id) { setVisibleQr(undefined); return; }
    void perform(async () => {
      await invitationLink(interview);
      setVisibleQr(interview.id);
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
  function startReview() {
    const person = household.members.find(needsReview)
      || household.members.find(m => !isApproved(m) && !m.interview?.active) || member;
    if (person) select(person, 'review');
  }
  return <>
    <button className="text-button breadcrumb" onClick={back}><ArrowLeft size={17} /> Assigned households</button>
    <section className="house-title"><div className="tile big"><House size={26} /></div><div><div className="kicker">{household.code}</div><h1>{household.name}</h1><p>{head ? 'Head of household · ' + (head.answers.fullName?.value ?? head.name) : 'Household roster'}</p></div>
      <Tag tone={householdStatus(household)} label={labels[householdStatus(household)]} /></section>
    <div className="metrics">
      <Metric label="Members" value={household.members.length} icon={<Users size={21} />} />
      <Metric label="Collected" value={collected} icon={<ClipboardList size={21} />} />
      <Metric label="Approved" value={approved} icon={<ShieldCheck size={21} />} />
    </div>
    <div className="workspace-grid">
      <aside className="card roster">
        <div className="section-head"><div><h3>Household members</h3><p>Select one to work on.</p></div></div>
        <div className="member-list">{household.members.map(person => <button className={'member-row ' + (member?.id === person.id ? 'selected' : '')} key={person.id} onClick={() => select(person, panel === 'review' ? 'review' : 'methods')}>
          <span className="avatar">{person.name.trim().split(/\s+/).map(n => n[0]).slice(0, 2).join('')}</span>
          <span><strong>{person.answers.fullName?.value ?? person.name}</strong><small>{head?.id === person.id ? 'Head · ' : ''}{collectionStatus(person).label}</small></span>
          {isApproved(person) ? <CheckCircle2 size={17} /> : <ChevronRight size={17} />}
        </button>)}</div>
        {!readonly && <button className="text-button add-member" onClick={() => setAdd(!add)}><Plus size={17} /> Add member</button>}
        {add && <form className="add-form" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            const result = await request<{ id: string }>('/households/' + household.id + '/members', 'POST', { nickname, head: !head && newHead });
            await refresh(); setSelected(result.id); setPanel('methods'); setAdd(false); setNickname(''); setNewHead(false);
          });
        }}>
          <label className="form-field">Nickname or short name<input value={nickname} onChange={e => setNickname(e.target.value)} maxLength={60} required /></label>
          <label className="check"><input type="checkbox" checked={!head && newHead} disabled={Boolean(head)} onChange={e => setNewHead(e.target.checked)} /> Head of household</label>
          {head && <small>{head.answers.fullName?.value ?? head.name} is marked as head of household.</small>}
          <button className="primary" disabled={busy}>Confirm add member</button>
        </form>}
        <div className="roster-actions">
          {!readonly && <button className="full" onClick={startReview}><ClipboardCheck size={17} /> Review and approve</button>}
          <button className="full" onClick={() => { openPanel('qr'); setError(''); }}><QrCode size={17} /> Parallel interviews</button>
        </div>
      </aside>
      <div className="member-work" ref={collectionPanel}>
        {error && <p className="notice error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        {member && panel !== 'qr' && <div className="member-heading"><div>{head?.id === member.id && <div className="kicker">Head of household</div>}<h2>{member.answers.fullName?.value ?? member.name}</h2></div>
          {panel !== 'methods' && <button className="text-button" onClick={() => setPanel('methods')}><ArrowLeft size={16} /> Other collection methods</button>}
        </div>}
        {panel === 'methods' && member && !readonly && <>
          {session?.active ? <section className="card active-session">
            <div><h3>{session.mode === 'qr' ? 'QR interview' : session.mode === 'live' ? 'Live AI interview' : 'Recorded interview'}</h3>
              <p>{sessionLabels[session.status]} · {languages[session.language].name}</p></div>
            {session.mode === 'qr' && <InterviewCountdown interview={session} />}
            <div className="actions">
              <button className="primary" onClick={() => openPanel(session.mode)}>Open session <ArrowRight size={16} /></button>
              <button disabled={busy} onClick={() => revoke(session.id)}>End session</button>
            </div>
          </section> : <section className="card methods">
            <div className="section-head"><div><h3>Choose a collection method</h3><p>{capturedCount(member.answers)} of {fields.length} answers captured</p></div><Mic className="method-icon" size={21} /></div>
            {renderMethods(member)}
          </section>}
          {!active && <button className="text-button danger" disabled={busy} onClick={() => {
            if (window.confirm('Remove ' + member.name + ' and their saved answers from this household?')) {
              void perform(async () => { await request('/members/' + member.id, 'DELETE'); await refresh(); });
            }
          }}><Trash2 size={16} /> Remove member</button>}
        </>}
        {panel === 'qr' && <section className="card">
          <div className="section-head"><div><h2>Parallel interviews</h2><p>Each QR code has its own call. Members can start and finish independently.</p></div><QrCode size={23} /></div>
          {household.members.map(person => {
            const current = person.interview?.mode === 'qr' ? person.interview : undefined;
            const pending = current?.active && current.status === 'invited' ? current : undefined;
            const invitation = pending && invitations.get(pending.id);
            const showQr = Boolean(invitation && current?.id === visibleQr);
            const status = collectionStatus(person);
            const captured = capturedCount(person.answers);
            const showMethods = inlineMember === person.id && !person.interview?.active;
            const methodId = 'collection-methods-' + person.id;
            return <div className="qr-row" key={person.id} id={'parallel-member-' + person.id}>
              <div className="qr-details"><div><strong>{person.answers.fullName?.value ?? person.name}</strong>
                <small>{person.interview ? methodLabels[person.interview.mode] + ' · ' + languages[person.interview.language].name + ' · ' : ''}{captured} of {fields.length} captured</small>
                {current && !current.active && <small>QR {sessionLabels[current.status].toLowerCase()}</small>}</div>
                <Tag tone={status.tone} label={status.label} />
              </div>
              {current?.active && <InterviewCountdown interview={current} />}
              {!readonly && <div className="actions">
                {pending && <>
                  <button aria-expanded={showQr} disabled={busy} onClick={() => showInvitation(pending)}><QrCode size={16} /> {showQr ? 'Hide QR' : 'Show QR'}</button>
                  <button disabled={busy} onClick={() => copyInvitation(pending)}><Copy size={16} /> Copy link</button>
                </>}
                {current?.active && <button disabled={busy} onClick={() => revoke(current.id)}>Revoke</button>}
                {person.interview?.active && person.interview.mode !== 'qr' &&
                  <button onClick={() => select(person, person.interview!.mode)}>{person.interview.status === 'awaiting_apply' ? 'Review recording' : 'Open session'}</button>}
                {!person.interview?.active && (hasCollectedAnswers(person) || isApproved(person)) &&
                  <button onClick={() => select(person, isApproved(person) ? 'manual' : 'review')}>{isApproved(person) ? 'View answers' : 'Review answers'}</button>}
                {!person.interview?.active && !isApproved(person) && <button className={showMethods ? 'expanded-method' : ''} disabled={busy}
                  aria-expanded={showMethods} aria-controls={methodId} onClick={() => toggleMethods(person)}>{showMethods ? 'Hide methods' : 'Choose method'}</button>}
              </div>}
              {showMethods && !readonly && <div className="inline-methods" id={methodId} role="group" aria-label={'Collection methods for ' + person.name}>
                {renderMethods(person)}
              </div>}
              {showQr && invitation && <div className="qr-code"><QRCodeSVG value={invitation} level="M" size={164} marginSize={3} title="Member interview invitation" /></div>}
            </div>;
          })}
        </section>}
        {panel === 'live' && member && session?.mode === 'live' && <Suspense fallback={<p role="status">Loading voice interview…</p>}><VoiceRoom key={session.id} session={session} captured={capturedCount(member.answers)} base={'/interviews/' + session.id} close={() => { setPanel('manual'); void refresh().catch(() => {}); }} /></Suspense>}
        {panel === 'recorded' && member && session?.mode === 'recorded' && session.active && <Recorder key={session.id} interview={session} member={member} close={async () => { await refresh(); setPanel('manual'); }} />}
        {panel === 'recorded' && session?.mode === 'recorded' && !session.active && <p className="notice">Recording session ended. Your previously saved answers are available to edit.</p>}
        {member && panel !== 'qr' && (panel !== 'methods' || readonly || member.revision > 0) &&
          <AnswerForm key={member.id + panel} member={member} readonly={readonly} review={panel === 'review'} refresh={refresh} next={() => {
            const index = household.members.findIndex(person => person.id === member.id);
            const remaining = [...household.members.slice(index + 1), ...household.members.slice(0, index)];
            const next = remaining.find(person => !isApproved(person) && !person.interview?.active);
            if (next) select(next, 'review');
            else setNotice('Member approved. Check the household submission status below.');
          }} />}
        {!member && <p className="notice">Add a member to begin collection.</p>}
      </div>
    </div>
    <section className="card submit-card">
      <div className="tile big">{readonly ? <CheckCircle2 size={25} /> : <Send size={24} />}</div>
      <div><h3>{readonly ? 'Submitted and saved to server' : 'Household submission'}</h3><p>{approved} of {household.members.length} approved · {household.members.length - collected} with missing or conflicting answers</p></div>
      {readonly ? <button onClick={back}>Return to dashboard</button> : <button className="primary" disabled={!ready || busy} onClick={() => {
        if (window.confirm('Submit this household’s reviewed answers?')) {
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
  const invitations = useRef(new Map<string, string>());
  const [error, setError] = useState('');
  const [capabilities, setCapabilities] = useState({ voice: false, recording: false });
  async function refresh() {
    const sequence = ++refreshSequence.current;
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
    }
  }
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
    const update = () => { if (!document.hidden) void refresh().catch(() => {}); };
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
      <button className="nav-button" aria-label="Go to dashboard" onClick={() => setActive(undefined)}><LayoutGrid size={18} /> <span>Workspace</span><ChevronDown size={14} /></button>
      <div className="side-bottom">
        <button className="account" aria-label="Sign out" onClick={() => void request('/logout', 'POST').then(refresh).catch(e => setError(messageOf(e)))}>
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
        {household ? <HouseholdView key={household.id} household={household} capabilities={capabilities} refresh={refresh} openReview={Boolean(active?.review)} back={() => setActive(undefined)} invitations={invitations.current} />
          : <Dashboard workspace={workspace} open={(id, review = false) => { setActive({ id, review }); void refresh().catch(() => {}); }} />}
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(/^\/(join|interview)(\/|$)/.test(location.pathname) ? <Suspense fallback={<main className="loading"><Brand compact /><p role="status">Opening interview…</p></main>}><Citizen /></Suspense> : <App />);
