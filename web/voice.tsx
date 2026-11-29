import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio, Repeat2, Square, Volume2 } from 'lucide-react';
import { Room, RoomEvent, Track } from 'livekit-client';
import type { RemoteParticipant } from 'livekit-client';
import { languages, languageSchema, voices } from '../shared/schema.ts';
import type { Interview, Language } from '../shared/schema.ts';
import { messageOf, request } from './api.ts';

const statusLabels: Record<string, string> = {
  connecting: 'Connecting…',
  listening: 'Listening…', idle: 'Ready', processing: 'Processing…', reconnecting: 'Reconnecting…',
  disconnected: 'Disconnected', completed: 'Interview complete', incomplete: 'Interview ended',
  expired: 'Interview expired', revoked: 'Interview ended', error: 'Voice service unavailable',
};

export function VoiceRoom({ session, captured, base, citizen = false, close }: {
  session: Interview; captured: number; base: string; citizen?: boolean; close?: () => void;
}) {
  const [consent, setConsent] = useState(false);
  const [adult, setAdult] = useState(false);
  const [state, setState] = useState('');
  const [prompt, setPrompt] = useState('');
  const [spokenLanguage, setSpokenLanguage] = useState<Language>();
  const [question, setQuestion] = useState('');
  const [muted, setMuted] = useState(false);
  const [play, setPlay] = useState(false);
  const [error, setError] = useState('');
  const [ending, setEnding] = useState(false);
  const room = useRef<Room | null>(null);
  const disconnecting = useRef<Promise<void> | undefined>(undefined);
  const agent = useRef<RemoteParticipant | null>(null);
  const audioEl = useRef<HTMLDivElement>(null);
  const language = spokenLanguage ?? session.language;
  const locale = languages[language];
  const voiceName = voices[session.voice];
  const terminal = !session.active || ending;
  const dispose = () => {
    const current = room.current;
    room.current = null;
    agent.current = null;
    if (current) disconnecting.current = current.disconnect().catch(() => {});
    audioEl.current?.replaceChildren();
  };
  useEffect(() => () => dispose(), []);
  useEffect(() => { if (!session.active) dispose(); }, [session.active]);

  async function start() {
    if (room.current) return;
    const current = new Room();
    room.current = current;
    setError('');
    setState('connecting');
    setMuted(false);
    const show = (person: RemoteParticipant) => {
      if (room.current !== current || !person.attributes.interviewState) return;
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
    current.on(RoomEvent.TrackSubscribed, (track, _publication, person) => {
      if (room.current === current && track.kind === Track.Kind.Audio) {
        audioEl.current?.append(track.attach());
        show(person);
      }
    });
    current.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
    current.on(RoomEvent.AudioPlaybackStatusChanged, () => setPlay(!current.canPlaybackAudio));
    current.on(RoomEvent.Reconnecting, () => setState('reconnecting'));
    current.on(RoomEvent.Reconnected, () => setState(agent.current?.attributes.interviewState || 'connecting'));
    current.on(RoomEvent.ParticipantDisconnected, person => {
      if (room.current === current && person === agent.current) {
        setError('The agent disconnected. Reconnect to continue from the saved answers.');
        setState('disconnected');
        dispose();
      }
    });
    current.on(RoomEvent.Disconnected, () => {
      if (room.current === current) {
        dispose();
        setState('disconnected');
      }
    });
    const timeout = setTimeout(() => {
      if (room.current === current && !agent.current) {
        dispose();
        setState('disconnected');
        setError(citizen
          ? 'janLekha did not join. Reconnect to retry, or ask your enumerator for help.'
          : 'janLekha did not join. Reconnect to retry. If it keeps happening, check the voice worker terminal.');
      }
    }, 24_000);
    current.on(RoomEvent.Disconnected, () => clearTimeout(timeout));
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs HTTPS or localhost.');
      await disconnecting.current;
      if (room.current !== current) return;
      const token = await request<{ url: string; token: string }>(base + '/token', 'POST', citizen ? { consent: true, adult: true } : { consent: true });
      if (room.current !== current) return;
      await current.connect(token.url, token.token, { maxRetries: 1 });
      if (room.current !== current) { void current.disconnect(); return; }
      await current.startAudio().catch(() => setPlay(true));
      await current.localParticipant.setMicrophoneEnabled(true);
      if (room.current !== current) { void current.disconnect(); return; }
      current.remoteParticipants.forEach(show);
    } catch (error) {
      clearTimeout(timeout);
      if (room.current === current) {
        setError(messageOf(error));
        setState('disconnected');
        dispose();
      }
    }
  }
  async function end() {
    setEnding(true);
    try { await request(base + '/end', 'POST'); dispose(); close?.(); }
    catch (error) { setEnding(false); setError(messageOf(error)); }
  }
  const visibleState = terminal ? session.status : state;
  return <section className="card voice-card">
    <div ref={audioEl} aria-hidden="true" />
    <div className={'orb ' + visibleState}><Radio size={38} /></div>
    <div className="kicker">{locale.label} · AI interview</div>
    <h2>{visibleState === 'speaking' ? voiceName + ' is speaking' : visibleState === 'initializing' ? 'Connecting to ' + voiceName + '…' : statusLabels[visibleState] || voiceName}</h2>
    <div className="progress"><span style={{ width: (captured / 7) * 100 + '%' }} /></div>
    <small>{captured} of 7 captured</small>
    {prompt && !terminal && <p className="prompt" lang={language === 'od-IN' ? 'or' : language.slice(0, 2)}>{prompt}</p>}
    {question && language !== 'en-IN' && !terminal && <small>{question}</small>}
    {!state && !terminal && <div className="consent">
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{locale.consent}</label>
      {citizen && <label><input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} />{locale.adult}</label>}
    </div>}
    {error && <p role="alert" className="notice error">{error}</p>}
    {!terminal ? <div className="actions centered">
      {(!state || visibleState === 'disconnected' || visibleState === 'error') && <button className="primary" disabled={!consent || citizen && !adult} onClick={() => void start()}><Mic size={16} />{state ? 'Reconnect' : 'Start microphone'}</button>}
      {play && room.current && <button onClick={() => void room.current?.startAudio()}><Volume2 size={16} /> Enable sound</button>}
      {agent.current && <button onClick={() => {
        const destinationIdentity = agent.current?.identity;
        if (destinationIdentity) void room.current?.localParticipant.performRpc({ destinationIdentity, method: 'repeat', payload: '' }).catch(() => setError('Repeat is temporarily unavailable.'));
      }}><Repeat2 size={16} /> Repeat</button>}
      {room.current && agent.current && <button onClick={() => void room.current?.localParticipant.setMicrophoneEnabled(muted).then(() => setMuted(!muted)).catch(e => setError(messageOf(e)))}>{muted ? <MicOff size={16} /> : <Mic size={16} />} {muted ? 'Unmute' : 'Mute'}</button>}
      <button onClick={() => void end()} disabled={ending}><Square size={14} /> End</button>
    </div> : close && <button className="primary" onClick={close}>Return to saved answers</button>}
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
    <div className="brand"><span className="logo"><Radio size={20} /></span> janLekha</div>
    {snapshot ? <VoiceRoom session={snapshot.interview} captured={snapshot.captured} base={'/citizen/' + id} citizen />
      : <section className="card"><h2>Member interview</h2><p role="status">{error || 'Opening your invitation…'}</p></section>}
    {snapshot && error && <p className="notice error">{error}</p>}
  </main>;
}
