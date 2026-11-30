import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, LoaderCircle, Mic, MicOff, Repeat2, Square, Volume2 } from 'lucide-react';
import { Room, RoomEvent, Track } from 'livekit-client';
import type { RemoteParticipant } from 'livekit-client';
import { fields, languages, languageSchema } from '../shared/schema.ts';
import type { Interview, Language } from '../shared/schema.ts';
import { messageOf, request, RequestError } from './api.ts';
import { Brand } from './brand.tsx';
import enumerator from './assets/enumerator.png';

const statusLabels: Record<string, string> = {
  connecting: 'Connecting…',
  speaking: 'JanaLekha is speaking', listening: 'Listening to you…', idle: 'Ready to start',
  processing: 'Understanding your answer…', muted: 'Microphone muted', reconnecting: 'Reconnecting…',
  disconnected: 'Call disconnected', completed: 'Interview completed', incomplete: 'Interview ended',
  expired: 'Interview expired', revoked: 'Interview ended', error: 'Voice service unavailable', ending: 'Ending interview…',
};
const waveformBars = Array.from({ length: 13 }, (_, index) => index);
function joinError(error: unknown) {
  if (error instanceof RequestError) return error.message;
  if (error instanceof DOMException && error.name === 'NotAllowedError') return 'Allow microphone access in your browser, then try again.';
  if (error instanceof DOMException && error.name === 'NotFoundError') return 'No microphone was found. Connect one, then try again.';
  if (error instanceof DOMException && error.name === 'NotSupportedError') return 'Open this interview in a secure browser to use the microphone.';
  return 'Could not connect to the interview. Try again.';
}

export function VoiceRoom({ session, captured, base, citizen = false, close, switchMethod }: {
  session: Interview; captured: number; base: string; citizen?: boolean;
  close?: () => void | Promise<void>; switchMethod?: () => void | Promise<void>;
}) {
  const [consent, setConsent] = useState(false);
  const [adult, setAdult] = useState(false);
  const [state, setState] = useState('');
  const [prompt, setPrompt] = useState('');
  const [spokenLanguage, setSpokenLanguage] = useState<Language>();
  const [question, setQuestion] = useState('');
  const [muted, setMuted] = useState(false);
  const mutePreference = useRef(false);
  const [play, setPlay] = useState(false);
  const [error, setError] = useState('');
  const [ending, setEnding] = useState(false);
  const room = useRef<Room | null>(null);
  const disconnecting = useRef<Promise<void> | undefined>(undefined);
  const agent = useRef<RemoteParticipant | null>(null);
  const joinTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const canConnect = useRef(true);
  const audioEl = useRef<HTMLDivElement>(null);
  const waveEl = useRef<HTMLDivElement>(null);
  const language = spokenLanguage ?? session.language;
  const locale = languages[language];
  const script = language === 'od-IN' ? 'or' : language.slice(0, 2);
  const terminal = !session.active || ending;
  const visibleState = !session.active ? session.status : ending ? 'ending' :
    state === 'initializing' ? 'connecting' : muted && ['listening', 'speaking', 'processing', 'idle'].includes(state) ? 'muted' : state || 'idle';
  const dispose = () => {
    clearTimeout(joinTimer.current);
    clearTimeout(retryTimer.current);
    const current = room.current;
    room.current = null;
    agent.current = null;
    if (current) disconnecting.current = current.disconnect().catch(() => {});
    audioEl.current?.replaceChildren();
  };
  useEffect(() => () => dispose(), []);
  useEffect(() => {
    canConnect.current = session.active && !ending;
    if (!session.active) dispose();
  }, [session.active, ending]);
  useEffect(() => {
    const element = waveEl.current;
    if (visibleState !== 'listening' || !element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      const level = room.current?.localParticipant.audioLevel ?? 0;
      element.style.setProperty('--mic-level', String(0.2 + Math.min(1, Math.sqrt(level) * 1.4) * 0.8));
    }, 75);
    return () => {
      window.clearInterval(timer);
      element.style.removeProperty('--mic-level');
    };
  }, [visibleState]);

  async function start(attempt = 0) {
    if (room.current || !canConnect.current) return;
    const current = new Room({ audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    room.current = current;
    setError('');
    setPlay(false);
    setState(attempt ? 'reconnecting' : 'connecting');
    let connected = false;
    let agentJoinedAt = 0;
    const recover = (message: string, retry = true) => {
      if (room.current !== current) return;
      dispose();
      if (!canConnect.current) return;
      const nextAttempt = agentJoinedAt && Date.now() - agentJoinedAt >= 30_000 ? 1 : attempt + 1;
      if (retry && nextAttempt <= 2) {
        setState('reconnecting');
        retryTimer.current = setTimeout(() => void start(nextAttempt), 1200 * nextAttempt);
      } else {
        setState('disconnected');
        setError(message);
      }
    };
    const show = (person: RemoteParticipant) => {
      if (room.current !== current || !person.attributes.interviewState) return;
      if (!agent.current) agentJoinedAt = Date.now();
      clearTimeout(joinTimer.current);
      agent.current = person;
      setState(person.attributes.interviewState);
      setPrompt(person.attributes.prompt ?? '');
      const selected = languageSchema.safeParse(person.attributes.language);
      if (selected.success) setSpokenLanguage(selected.data);
      setQuestion(person.attributes.question ?? '');
    };
    current.on(RoomEvent.ParticipantAttributesChanged, (_attributes, person) => {
      if (!person.isLocal) show(person as RemoteParticipant);
    });
    current.on(RoomEvent.ParticipantConnected, show);
    current.on(RoomEvent.TrackSubscribed, (track, _publication, person) => {
      if (room.current === current && track.kind === Track.Kind.Audio) {
        audioEl.current?.append(track.attach());
        show(person);
      }
    });
    current.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
    current.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (room.current === current) setPlay(!current.canPlaybackAudio);
    });
    current.on(RoomEvent.Reconnecting, () => { if (room.current === current) setState('reconnecting'); });
    current.on(RoomEvent.Reconnected, () => {
      if (room.current === current) setState(agent.current?.attributes.interviewState || 'connecting');
    });
    current.on(RoomEvent.ParticipantDisconnected, person => {
      if (person.identity === agent.current?.identity) recover('The interviewer disconnected. Reconnect to continue from the saved answers.');
    });
    current.on(RoomEvent.Disconnected, () => {
      if (connected) recover('The call disconnected. Reconnect to continue from the saved answers.');
    });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Microphone unavailable', 'NotSupportedError');
      await disconnecting.current;
      if (room.current !== current) return;
      const token = await request<{ url: string; token: string }>(base + '/token', 'POST', citizen ? { consent: true, adult: true } : { consent: true }, { signal: AbortSignal.timeout(15_000) });
      if (room.current !== current) return;
      await current.connect(token.url, token.token, { maxRetries: 1 });
      if (room.current !== current) { void current.disconnect(); return; }
      connected = true;
      await current.startAudio().catch(() => { if (room.current === current) setPlay(true); });
      if (room.current !== current) return;
      await current.localParticipant.setMicrophoneEnabled(!mutePreference.current);
      if (room.current !== current) { void current.disconnect(); return; }
      current.remoteParticipants.forEach(show);
      if (!agent.current) joinTimer.current = setTimeout(() => {
        const hint = citizen ? 'Reconnect to try again or ask your enumerator for help.' : 'Reconnect to try again.';
        recover(`The interviewer could not join. ${hint}`);
      }, 40_000);
    } catch (error) {
      const retry = attempt > 0 && (!(error instanceof RequestError) || error.status >= 500)
        && !(error instanceof DOMException && ['NotAllowedError', 'NotFoundError'].includes(error.name));
      recover(joinError(error), retry);
    }
  }
  async function end(after = close) {
    canConnect.current = false;
    setEnding(true);
    try { await request(base + '/end', 'POST'); dispose(); await after?.(); }
    catch (error) { canConnect.current = session.active; setEnding(false); setError(messageOf(error)); }
  }
  const warning = ['disconnected', 'error', 'expired'].includes(visibleState);
  const busy = visibleState === 'processing' || visibleState === 'ending';
  return <section className="card voice-card">
    <div ref={audioEl} aria-hidden="true" />
    <div className="voice-stage" data-state={visibleState}>
      <div className="voice-avatar" aria-hidden="true">
        <img src={enumerator} alt="" width={480} height={480} />
        {busy && <span className="voice-badge"><LoaderCircle size={19} /></span>}
        {visibleState === 'muted' && <span className="voice-badge"><MicOff size={19} /></span>}
        {visibleState === 'completed' && <span className="voice-badge"><CircleCheck size={20} /></span>}
        {warning && <span className="voice-badge"><CircleAlert size={19} /></span>}
      </div>
      <div className="voice-wave" ref={waveEl} aria-hidden="true">{waveformBars.map(bar => <span key={bar} />)}</div>
      <h2 aria-live="polite" className="voice-status">{statusLabels[visibleState] ?? statusLabels.idle}</h2>
    </div>
    <div className="voice-progress">
      <small>{captured} of {fields.length} answers captured</small>
      <div className="progress" role="progressbar" aria-label="Answers captured" aria-valuemin={0} aria-valuemax={fields.length} aria-valuenow={captured}><span style={{ width: (captured / fields.length) * 100 + '%' }} /></div>
    </div>
    {prompt && !terminal && <div className="voice-question">
      <p className="prompt" lang={script}>{prompt}</p>
      {question && language !== 'en-IN' && <small>{question}</small>}
    </div>}
    {!state && !terminal && <div className="consent" lang={script}>
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{locale.consent}</label>
      {citizen && <label><input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} />{locale.adult}</label>}
    </div>}
    {error && <p role="alert" className="notice error">{error}</p>}
    {!terminal ? <div className="actions centered voice-actions">
      {(!state || visibleState === 'disconnected' || visibleState === 'error') && <button className="primary" disabled={!consent || citizen && !adult} onClick={() => void start()}><Mic size={16} />{state ? 'Reconnect' : 'Start microphone'}</button>}
      {play && room.current && <button onClick={() => void room.current?.startAudio()}><Volume2 size={16} /> Enable sound</button>}
      {agent.current && <button disabled={['speaking', 'processing', 'reconnecting'].includes(state)} onClick={() => {
        const destinationIdentity = agent.current?.identity;
        if (destinationIdentity) void room.current?.localParticipant.performRpc({ destinationIdentity, method: 'repeat', payload: '' }).catch(() => setError('Repeat is temporarily unavailable.'));
      }}><Repeat2 size={16} /> Repeat</button>}
      {room.current && agent.current && <button aria-pressed={muted} onClick={() => {
        const next = !mutePreference.current;
        void room.current?.localParticipant.setMicrophoneEnabled(!next).then(() => {
          mutePreference.current = next;
          setMuted(next);
        }).catch(() => setError('Could not change microphone access. Try again.'));
      }}>{muted ? <MicOff size={16} /> : <Mic size={16} />} {muted ? 'Unmute' : 'Mute'}</button>}
      <button className="end-call" onClick={() => void end()} disabled={ending}><Square size={14} /> End</button>
      {switchMethod && <button disabled={ending} onClick={() => {
        if (window.confirm('End this interview and choose another collection method? Saved answers will be kept.')) void end(switchMethod);
      }}>Switch collection method</button>}
    </div> : close && <button className="primary" onClick={() => void close()}>Return to saved answers</button>}
    {citizen && <p className="subtle">Ask your enumerator if you need help.</p>}
  </section>;
}

export function Citizen() {
  const [id, setId] = useState(location.pathname.split('/')[2] || '');
  const [snapshot, setSnapshot] = useState<{ interview: Interview; captured: number }>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (id) return;
    const token = location.hash.slice(1);
    history.replaceState({}, '', '/join');
    if (!token) { setError('Ask your enumerator for an interview invitation.'); return; }
    void request<{ id: string }>('/citizen/redeem', 'POST', { token }).then(result => {
      history.replaceState({}, '', '/interview/' + result.id);
      setId(result.id);
    }).catch(error => setError(messageOf(error)));
  }, [id]);
  useEffect(() => {
    if (!id) return;
    let live = true;
    const fetchState = () => void request<typeof snapshot>('/citizen/' + id).then(snapshot => {
      if (live) { setSnapshot(snapshot); setError(''); }
    }).catch(error => { if (live) setError(messageOf(error)); });
    fetchState();
    const timer = setInterval(fetchState, 2500);
    return () => { live = false; clearInterval(timer); };
  }, [id]);
  return <main className="citizen-page">
    <Brand compact />
    {snapshot ? <VoiceRoom session={snapshot.interview} captured={snapshot.captured} base={'/citizen/' + id} citizen />
      : <section className="card"><h2>Member interview</h2><p role="status">{error || 'Opening your invitation…'}</p></section>}
    {snapshot && error && <p className="notice error">{error}</p>}
  </main>;
}
