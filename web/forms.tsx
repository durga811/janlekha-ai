import { useEffect, useRef, useState } from 'react';
import { Check, CircleStop, Cloud, Mic, RotateCw, Sparkles } from 'lucide-react';
import { choices, displayValue, fields, labels, missingFields, recordedTranscriptLimit, recordingLimitSeconds, unusualAge, validators } from '../shared/schema.ts';
import type { Answers, Field, Interview, Member, RecordingPreview, RecordingProgress } from '../shared/schema.ts';
import { messageOf, request } from './api.ts';
import { TimerChip } from './timer.tsx';

type Edit = { value: string | number | null; disposition: 'answer' | 'declined' | 'unknown' };
type Patch = Partial<Record<Field, Edit>>;
const reviewValue = (field: Field, answer: Edit) => answer.disposition === 'answer' ? displayValue(field, answer.value) : 'Not collected';

const scheduledLanguages = [
  'Assamese', 'Bengali', 'Bodo', 'Dogri', 'Gujarati', 'Hindi', 'Kannada', 'Kashmiri',
  'Konkani', 'Maithili', 'Malayalam', 'Manipuri', 'Marathi', 'Nepali', 'Odia',
  'Punjabi', 'Sanskrit', 'Santali', 'Sindhi', 'Tamil', 'Telugu', 'Urdu',
] as const;

export function AnswerForm({ member, readonly, review, refresh, next }: {
  member: Member; readonly: boolean; review: boolean; refresh: () => Promise<void>; next: () => void;
}) {
  const [patch, setPatch] = useState<Patch>({});
  const [revision, setRevision] = useState(member.revision);
  const [reviewed, setReviewed] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const mounted = useRef(true);
  const dirty = Object.keys(patch).length > 0;
  const stale = dirty && revision !== member.revision;
  const disabled = readonly || Boolean(member.interview?.active);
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
  useEffect(() => {
    mounted.current = true;
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { mounted.current = false; window.removeEventListener('online', update); window.removeEventListener('offline', update); };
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
      let latest = member;
      const updates = { ...patch };
      if (approve && reviewed) {
        for (const field of blankFields) updates[field] = { value: null, disposition: 'unknown' };
      }
      if (Object.keys(updates).length) {
        latest = await request<Member>('/members/' + member.id, 'PATCH', { revision: dirty ? revision : member.revision, answers: updates });
        setPatch({});
        await refresh();
      }
      if (approve) {
        await request('/members/' + member.id + '/approve', 'POST', { revision: latest.revision, reviewed });
        await refresh();
        if (mounted.current) next();
      } else setFeedback('Saved to server');
    } catch (error) { setError(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <section className="card form-card">
    <div className="section-head"><div><h3>{review ? 'Review answers' : 'Questionnaire'}</h3><p>{review ? 'Check each answer against what the member reported.' : 'Enter sample household details using English letters.'}</p></div></div>
    {disabled && !readonly && <p className="notice">An interview is active for this member. End it to edit or approve these answers.</p>}
    <form onSubmit={event => { event.preventDefault(); void save(false); }}>
      <fieldset disabled={disabled || busy}>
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
                <select id={field} disabled={rosterHead} value={String(value ?? '')} onChange={e => change(field, e.target.value || null)}>
                  <option value="">Select an answer</option>{Object.entries(options).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select> :
                <input id={field} list={field === 'motherTongue' ? 'tongues' : undefined} type={field === 'age' ? 'number' : 'text'}
                  min={field === 'age' ? 0 : undefined} max={field === 'age' ? 120 : undefined} maxLength={field === 'motherTongue' ? 80 : 100} value={value ?? ''}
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
        <datalist id="tongues">
          {scheduledLanguages.map(language => <option key={language} value={language} />)}
          <option value="English" />
        </datalist>
        {review && !readonly && needsAcknowledgment && <label className="check">
          <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
          {blankFields.length ? 'I reviewed the answers. Leave blank fields as not collected.' : 'I reviewed the uncollected fields and any unusual answers.'}
        </label>}
        {!readonly && <div className="actions form-actions">
          <button className={review ? '' : 'primary'} type="submit" disabled={!dirty || stale || !online}><Cloud size={16} /> Save answers</button>
          {review && <button className="primary" type="button" disabled={stale || !online || unresolved || needsAcknowledgment && !reviewed} onClick={() => void save(true)}><Check size={17} /> Approve member &amp; next</button>}
        </div>}
      </fieldset>
    </form>
    {stale && <div className="notice warning">A newer revision is on the server. Your edits are still visible. <button onClick={() => { setPatch({}); setError(''); }}>Discard edits and load latest</button></div>}
    <div className="save-state" role="status">{!online ? 'Offline · manual saving is online-only' : busy ? 'Syncing…' : feedback || (dirty ? 'Unsaved on this screen' : 'Online-only · saved answers are on the server')}</div>
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}

export function Recorder({ interview, member, close }: { interview: Interview; member: Member; close: () => Promise<void> }) {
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
      await close();
    } catch (error) { setError(messageOf(error)); setStage('preview'); }
  }
  async function cancel() {
    cancelled.current = true;
    setStage('cancelling');
    if (mic.current?.state === 'recording') {
      mic.current.onstop = null;
      mic.current.stop();
    }
    stream.current?.getTracks().forEach(track => track.stop());
    try { await request(base + '/end', 'POST'); await close(); }
    catch (error) { cancelled.current = false; setStage('ready'); setError(messageOf(error)); }
  }
  const busy = ['checking', 'starting', 'uploading', 'processing', 'extracting', 'applying', 'cancelling'].includes(stage);
  return <section className="card">
    <h3>Record and auto-fill</h3>
    <p>Record up to 15 minutes for {member.name} using sample household details. Introduce the respondent before you begin.</p>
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
      <button disabled={stage === 'applying' || stage === 'cancelling'} onClick={() => void cancel()}>{stage === 'preview' ? 'Open manual form' : 'Cancel recording'}</button>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}
