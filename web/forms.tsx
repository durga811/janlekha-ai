import { useEffect, useRef, useState } from 'react';
import { Check, CircleStop, Cloud, Mic, RotateCw, Sparkles } from 'lucide-react';
import { choices, displayValue, fields, isApproved, labels, missingFields, recordedTranscriptLimit, recordingLimitSeconds, unusualAge, validators } from '../shared/schema.ts';
import type { Answers, Field, Interview, Member, RecordingPreview, RecordingProgress } from '../shared/schema.ts';
import { messageOf, request } from './api.ts';
import { TimerChip } from './timer.tsx';
import { Dropdown } from './dropdown.tsx';

type Edit = { value: string | number | null; disposition: 'answer' | 'declined' | 'unknown' };
type Patch = Partial<Record<Field, Edit>>;
export type LeaveGuard = { current: { message: string; block: boolean } | null };
function useLeaveGuard(guard: LeaveGuard, message: string, block = false) {
  useEffect(() => {
    if (!message) return;
    guard.current = { message, block };
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { guard.current = null; window.removeEventListener('beforeunload', warn); };
  }, [guard, message, block]);
}
const reviewValue = (field: Field, answer: Edit) => answer.disposition === 'answer' ? displayValue(field, answer.value) : 'Not collected';

const scheduledLanguages = [
  'Assamese', 'Bengali', 'Bodo', 'Dogri', 'Gujarati', 'Hindi', 'Kannada', 'Kashmiri',
  'Konkani', 'Maithili', 'Malayalam', 'Manipuri', 'Marathi', 'Nepali', 'Odia',
  'Punjabi', 'Sanskrit', 'Santali', 'Sindhi', 'Tamil', 'Telugu', 'Urdu',
] as const;
const motherTongueOptions = [...scheduledLanguages, 'English'].map(language => ({ value: language, label: language }));

export function AnswerForm({ member, readonly, canBeHead, leaveGuard, onSaved, next }: {
  member: Member; readonly: boolean; canBeHead: boolean; leaveGuard: LeaveGuard;
  onSaved: (member: Member) => void; next: (member: Member) => void;
}) {
  const [patch, setPatch] = useState<Patch>({});
  const [revision, setRevision] = useState(member.revision);
  const [reviewed, setReviewed] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const dirty = Object.keys(patch).length > 0;
  const stale = dirty && revision !== member.revision;
  const approved = isApproved(member) && !dirty;
  const draft: Answers = { ...member.answers };
  for (const field of fields) {
    const edit = patch[field];
    if (!edit) continue;
    if (edit.value === null && edit.disposition === 'answer') delete draft[field];
    else draft[field] = { ...edit, state: 'confirmed', source: 'manual' };
  }
  const blankFields = fields.filter(field => !draft[field]);
  const unresolved = missingFields(draft).some(field => Boolean(draft[field]));
  const needsAcknowledgment = blankFields.length > 0 ||
    Object.values(draft).some(answer => answer.disposition !== 'answer') || unusualAge(draft.age);
  useLeaveGuard(leaveGuard, busy ? 'Wait for the answers to finish saving.' : dirty ? 'Leave this form and discard unsaved edits?' : '', busy);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  useEffect(() => { setReviewed(false); }, [member.revision]);

  function change(field: Field, value: Edit['value'], disposition: Edit['disposition'] = 'answer') {
    if (!dirty) setRevision(member.revision);
    setPatch(current => ({ ...current, [field]: { value, disposition } }));
    setReviewed(false);
    setError('');
    setFeedback('');
  }
  async function save(approve: boolean) {
    setBusy(true); setError(''); setFeedback('');
    try {
      const updates = { ...patch };
      if (approve && reviewed) {
        for (const field of blankFields) updates[field] = { value: null, disposition: 'unknown' };
      }
      const input = { revision: dirty ? revision : member.revision, answers: updates };
      const path = '/members/' + member.id;
      const saved = approve ? await request<Member>(path + '/approve', 'POST', { ...input, reviewed }) :
        await request<Member>(path, 'PATCH', input);
      onSaved(saved);
      setPatch({});
      if (approve) next(saved);
      else setFeedback('Draft saved. Review and approve when ready.');
    } catch (error) { setError(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <section className="card form-card">
    <div className="section-head"><div><h3>{readonly || approved ? 'Member answers' : 'Enter or review answers'}</h3>
      {!readonly && <p>{approved ? 'Member approved.' : 'Check the answers and enter any corrections using English letters.'}</p>}</div></div>
    <form onSubmit={event => {
      event.preventDefault();
      if (dirty && !stale && !busy && online && !readonly) void save(false);
    }}>
      <fieldset disabled={readonly || busy}>
        <div className="form-grid">
          {fields.map(field => {
            const saved = member.answers[field];
            const entry = patch[field];
            const value = draft[field]?.value ?? null;
            const disposition = draft[field]?.disposition ?? 'answer';
            const options = choices[field as keyof typeof choices];
            const rosterHead = field === 'relationship' && member.role === 'Head' && value === 'head';
            const answered = disposition === 'answer' && value !== null && (field !== 'birthplace' || validators.birthplace.safeParse(value).success);
            return <div className={'form-field ' + (saved?.state === 'conflict' && !entry ? 'conflict-field' : '')} key={field}>
              <label htmlFor={field}>{labels[field]}</label>
              {options ?
                <Dropdown id={field} label={labels[field]} disabled={readonly || busy || rosterHead} value={String(value ?? '')}
                  onChange={value => change(field, value || null)} options={[
                    { value: '', label: 'Select an answer' },
                    ...Object.entries(options).filter(([key]) => field !== 'relationship' || key !== 'head' || canBeHead)
                      .map(([value, label]) => ({ value, label })),
                  ]} /> : field === 'motherTongue' ?
                <Dropdown editable id={field} label={labels[field]} options={motherTongueOptions} disabled={readonly || busy}
                  placeholder="Enter answer" maxLength={80} value={String(value ?? '')} onChange={value => change(field, value || null)} /> :
                <input id={field} type={field === 'age' ? 'number' : 'text'}
                  min={field === 'age' ? 0 : undefined} max={field === 'age' ? 120 : undefined} maxLength={100} value={value ?? ''}
                  onChange={e => change(field, e.target.value === '' ? null : field === 'age' ? e.target.valueAsNumber : e.target.value)} placeholder={field === 'age' ? 'e.g. 45' : 'Enter answer'} />}
              {saved?.state === 'conflict' && !entry && saved.alternative && <div className="notice warning">
                <b>Conflicting answers</b>
                <div className="actions">
                  <button type="button" onClick={() => change(field, saved.value, saved.disposition)}>Keep {reviewValue(field, saved)}</button>
                  <button type="button" onClick={() => change(field, saved.alternative!.value, saved.alternative!.disposition)}>Use {reviewValue(field, saved.alternative)}</button>
                </div>
              </div>}
              <small className="field-status" data-answered={answered || undefined}>{answered ? 'Answered' : 'Not collected'}
                {field === 'age' && unusualAge(draft.age) ? ' · Verify unusual age' : ''}</small>
            </div>;
          })}
        </div>
        {!approved && !readonly && needsAcknowledgment && <label className="check">
          <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
          {blankFields.length ? 'I reviewed the answers. Leave blank fields as not collected.' : 'I reviewed the uncollected fields and any unusual answers.'}
        </label>}
        {!readonly && <div className="actions form-actions">
          {!approved && <button className="primary" type="button" disabled={stale || !online || unresolved || needsAcknowledgment && !reviewed}
            onClick={event => { if (event.currentTarget.form?.reportValidity()) void save(true); }}><Check size={17} /> {dirty ? 'Save & approve member' : 'Approve member'}</button>}
          {dirty && <button type="submit" disabled={stale || !online}><Cloud size={16} /> Save draft</button>}
        </div>}
      </fieldset>
    </form>
    {stale && <div className="notice warning">A newer revision is on the server. Your edits are still visible. <button onClick={() => { setPatch({}); setError(''); }}>Discard edits and load latest</button></div>}
    {!readonly && <div className="save-state" role="status">{!online ? 'Reconnect to save or approve answers.' : busy ? 'Saving…' : feedback || (dirty ? 'Unsaved edits' : '')}</div>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}

export function Recorder({ interview, member, close, leaveGuard }: {
  interview: Interview; member: Member; close: (next: 'answers' | 'methods') => Promise<void>; leaveGuard: LeaveGuard;
}) {
  type Stage = 'checking' | 'ready' | 'starting' | 'recording' | 'uploading' | 'processing' | 'retry' | 'preview' | 'extracting' | 'applying' | 'cancelling';
  const [consent, setConsent] = useState(false);
  const [stage, setStage] = useState<Stage>('checking');
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [result, setResult] = useState<RecordingPreview>();
  const [selected, setSelected] = useState<Partial<Record<Field, boolean>>>({});
  const [error, setError] = useState('');
  const mic = useRef<MediaRecorder | null>(null);
  const clip = useRef<{ audio: Blob; id: string } | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const captureStarted = useRef(0);
  const cancelled = useRef(false);
  const lifetime = useRef(new AbortController());
  const base = '/interviews/' + interview.id;
  const localAudio = stage === 'starting' || stage === 'recording' || stage === 'uploading' || stage === 'retry' && Boolean(clip.current);
  const updating = stage === 'applying' || stage === 'cancelling' || stage === 'extracting';
  useLeaveGuard(leaveGuard, localAudio ? 'Finish or switch out of this recording before leaving the member.' :
    updating ? 'Wait for the recording update to finish.' :
    stage === 'preview' && !result && transcript ? 'Leave and discard your unsaved transcript edits?' : '', localAudio || updating);

  function accept(data: RecordingPreview) {
    setTranscript(data.transcript);
    setResult(data);
    setSelected(Object.fromEntries(data.answers.map(item => [item.field, !member.answers[item.field]])));
    setError(data.extractionError ?? '');
    setStage('preview');
  }
  useEffect(() => () => {
    lifetime.current.abort();
    if (mic.current?.state === 'recording') {
      mic.current.onstop = null;
      mic.current.stop();
    }
    stream.current?.getTracks().forEach(track => track.stop());
  }, []);
  useEffect(() => {
    if (stage !== 'checking' && stage !== 'processing') return;
    const probe = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const progress = await request<RecordingProgress>(base + '/transcribe', 'GET', undefined, { signal: probe.signal });
        if (probe.signal.aborted) return;
        if (progress.status === 'ready') accept(progress.preview);
        else if (progress.status === 'idle') setStage('ready');
        else if (stage === 'checking') setStage('processing');
        else timer = setTimeout(() => void check(), 2000);
      } catch (error) {
        if (probe.signal.aborted) return;
        setError(messageOf(error));
        setStage('retry');
      }
    }
    void check();
    return () => { probe.abort(); clearTimeout(timer); };
  }, [stage, base]);
  useEffect(() => {
    if (stage !== 'recording') return;
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - captureStarted.current) / 1000);
      setSeconds(Math.min(elapsed, recordingLimitSeconds));
      if (elapsed >= recordingLimitSeconds && mic.current?.state === 'recording') mic.current.stop();
    }, 250);
    return () => clearInterval(timer);
  }, [stage]);

  async function upload() {
    if (!clip.current) { setStage('processing'); return; }
    setStage('uploading');
    setError('');
    try {
      await request(base + '/transcribe', 'POST', clip.current.audio, {
        signal: lifetime.current.signal, headers: { 'x-recording-id': clip.current.id },
      });
      if (!cancelled.current && !lifetime.current.signal.aborted) setStage('processing');
    } catch (error) {
      if (!cancelled.current && !lifetime.current.signal.aborted) { setError(messageOf(error)); setStage('retry'); }
    }
  }
  async function record() {
    setError(''); setStage('starting'); setSeconds(0);
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording needs HTTPS or localhost and a supported browser.');
      const source = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (lifetime.current.signal.aborted || cancelled.current) { source.getTracks().forEach(track => track.stop()); return; }
      stream.current = source;
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(mime => MediaRecorder.isTypeSupported(mime));
      if (!mimeType) throw new Error('This browser does not offer a supported recording format.');
      const recorder = new MediaRecorder(source, { mimeType, audioBitsPerSecond: 48_000 });
      mic.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
        if (recorder.state === 'recording' && Date.now() - captureStarted.current >= recordingLimitSeconds * 1000) recorder.stop();
      };
      recorder.onstop = () => {
        source.getTracks().forEach(track => track.stop());
        if (lifetime.current.signal.aborted || cancelled.current) return;
        clip.current = { audio: new Blob(chunks, { type: recorder.mimeType }), id: crypto.randomUUID() };
        setResult(undefined); setTranscript('');
        void upload();
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        source.getTracks().forEach(track => track.stop());
        setStage('ready'); setError('Recording failed. Try again.');
      };
      captureStarted.current = Date.now();
      recorder.start(1000);
      setStage('recording');
    } catch (error) {
      stream.current?.getTracks().forEach(track => track.stop());
      if (!cancelled.current && !lifetime.current.signal.aborted) {
        setStage('ready'); setError(messageOf(error));
      }
    }
  }
  async function extract() {
    setStage('extracting'); setError('');
    try {
      const data = await request<Omit<RecordingPreview, 'transcript'>>(base + '/extract', 'POST', { transcript }, { signal: lifetime.current.signal });
      if (!cancelled.current) accept({ transcript, ...data });
    } catch (error) {
      if (!cancelled.current) { setError(messageOf(error)); setStage('preview'); }
    }
  }
  async function apply() {
    if (!result) return;
    setStage('applying'); setError('');
    try {
      const answers = Object.fromEntries(result.answers.filter(item => selected[item.field]).map(({ field, value, disposition }) => [field, { value, disposition }]));
      await request(base + '/apply', 'PATCH', { revision: result.revision, answers });
      clip.current = null;
      await close('answers');
    } catch (error) { setError(messageOf(error)); setStage('preview'); }
  }
  async function switchMethod() {
    const discard = localAudio || Boolean(clip.current) || ['processing', 'preview'].includes(stage);
    const message = discard ? 'End this session and discard the recording and any unapplied answers? Saved answers will be kept.' :
      'End this recording session and choose another collection method? Saved answers will be kept.';
    if (!window.confirm(message)) return;
    setStage('cancelling');
    try {
      await request(base + '/end', 'POST');
      cancelled.current = true;
      if (mic.current?.state === 'recording') {
        mic.current.onstop = null;
        mic.current.stop();
      }
      stream.current?.getTracks().forEach(track => track.stop());
      await close('methods');
    } catch (error) {
      setStage(current => current === 'cancelling' ? stage : current);
      setError(messageOf(error));
    }
  }
  const busy = ['checking', 'starting', 'uploading', 'processing', 'extracting', 'applying', 'cancelling'].includes(stage);
  return <section className="card">
    <h3>Record and auto-fill</h3>
    <p>Record up to 15 minutes. Introduce the respondent before you begin.</p>
    {stage === 'ready' && <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I have permission to record and transcribe this interview.</label>}
    {stage === 'recording' && <TimerChip phase="recording" label="Recording" seconds={seconds} limit={recordingLimitSeconds} urgent={recordingLimitSeconds - seconds <= 60} />}
    {stage === 'uploading' && <p role="status">Uploading the recording…</p>}
    {stage === 'processing' && <p role="status">Transcribing and extracting answers… You can work on other members while this processes.</p>}
    {stage === 'extracting' && <p role="status">Extracting answers from the updated transcript…</p>}
    {transcript && <details className="recording-transcript">
      <summary>View or edit transcript</summary>
      <p className="subtle">When attribution is unclear, relabel speaker turns as “Enumerator” or “Respondent”.</p>
      <textarea aria-label="Temporary transcript" rows={6} maxLength={recordedTranscriptLimit} value={transcript} disabled={busy} onChange={e => { setTranscript(e.target.value); setResult(undefined); }} />
    </details>}
    {result && <div className="proposals">
      <h4>Proposed answers</h4>
      {result.answers.length === 0 && !result.extractionError && <p>No clear respondent answers found. Edit the transcript or enter answers manually.</p>}
      {result.answers.map(item => <label className="check" key={item.field}>
        <input type="checkbox" disabled={busy} checked={Boolean(selected[item.field])} onChange={e => setSelected(current => ({ ...current, [item.field]: e.target.checked }))} />
        <span>{labels[item.field]} · <strong>{reviewValue(item.field, item)}</strong>
          {member.answers[item.field] && <small>Replace saved answer “{reviewValue(item.field, member.answers[item.field]!)}”</small>}</span>
      </label>)}
    </div>}
    <div className="actions">
      {stage === 'ready' && <button className="primary" disabled={!consent} onClick={() => void record()}><Mic size={16} /> Start recording</button>}
      {stage === 'recording' && <button className="primary" onClick={() => mic.current?.stop()}><CircleStop size={17} /> Stop and process</button>}
      {stage === 'retry' && <button className="primary" onClick={() => void upload()}><RotateCw size={16} /> Retry processing</button>}
      {(stage === 'retry' || stage === 'preview') && <button onClick={() => {
        setTranscript(''); setResult(undefined); clip.current = null; setError(''); setStage('ready');
      }}><RotateCw size={15} /> Record again</button>}
      {stage === 'preview' && (!result || result.extractionError) && <button disabled={!transcript.trim()} onClick={() => void extract()}><Sparkles size={16} /> Extract answers</button>}
      {result && <button className="primary" disabled={busy || !Object.values(selected).some(Boolean)} onClick={() => void apply()}><Check size={17} /> Apply &amp; edit</button>}
      <button disabled={updating || stage === 'uploading' || stage === 'starting'} onClick={() => void switchMethod()}>Switch collection method</button>
    </div>
    <p className="subtle">Switching collection methods ends this recording session. Apply any answers you want to keep first.</p>
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}
