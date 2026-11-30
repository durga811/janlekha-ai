import { cli, defineAgent, ServerOptions, voice } from '@livekit/agents';
import type { JobContext, JobProcess, llm } from '@livekit/agents';
import * as sarvam from '@livekit/agents-plugin-sarvam';
import { VAD } from '@livekit/agents-plugin-silero';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { agentName, port, voiceAvailable, workerKey } from '../server/config.ts';
import { interpret } from '../server/providers.ts';
import { labels, missingFields, speechLanguage, spokenNames } from '../shared/schema.ts';
import type { Interview, Member, Field } from '../shared/schema.ts';
import { clarificationFor, prompts, questionFor } from './prompts.ts';
import { readBack } from './summary.ts';

interface InterviewState {
  interview: Interview; subject: string; answers: Member['answers']; revision: number; participant: string;
  headName: string | null; consented: boolean;
}
class WorkerError extends Error {
  readonly status: number;
  constructor(status: number) { super('Interview service unavailable'); this.status = status; }
}
function workerClient(id: string) {
  const base = (process.env.AGENT_API_URL || `http://127.0.0.1:${port}`) + '/api/internal/interviews/' + id;
  return async <T>(path = '', payload?: unknown): Promise<T> => {
    const response = await fetch(base + path, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + workerKey(), 'content-type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new WorkerError(response.status);
    return await response.json() as T;
  };
}

async function run(ctx: JobContext) {
  const { interview: id } = z.object({ interview: z.uuid() }).parse(JSON.parse(ctx.job.metadata));
  if (id !== ctx.job.room?.name) return ctx.shutdown('Room mismatch');
  const api = workerClient(id);
  let snapshot = await api<InterviewState>();
  const { voice: speaker, proxy, expires } = snapshot.interview;
  let language = snapshot.interview.language;
  let copy = prompts[language];
  const session = new voice.AgentSession({
    stt: new sarvam.STT({ model: 'saaras:v3', languageCode: 'unknown', mode: 'codemix', streaming: false }),
    tts: new sarvam.TTS({ model: 'bulbul:v3', targetLanguageCode: speechLanguage(language), speaker }),
    vad: ctx.proc.userData.vad as VAD,
    turnHandling: {
      turnDetection: 'vad', endpointing: { minDelay: 900, maxDelay: 3000 },
      interruption: { mode: 'vad', minDuration: 800, falseInterruptionTimeout: 1600, resumeFalseInterruption: true },
    },
    transcriptionTimeout: 5000,
  });
  let stage: 'consent' | 'question' | 'summary' = snapshot.consented ? 'question' : 'consent';
  let prompt = copy.consent(proxy, snapshot.subject, spokenNames[language][speaker]);
  let activeField: Field | undefined;
  let summaryDelivered = -1;
  let closing = false;
  let processing = false;
  let speech: voice.SpeechHandle | undefined;
  const lifetime = new AbortController();
  const status = (value: string) => api('/status', { status: value });
  const attrs = (values: Record<string, string>) => {
    void ctx.room.localParticipant?.setAttributes(values).catch(() => {});
  };
  function speak(text: string, newPrompt = true) {
    if (newPrompt) prompt = text;
    attrs({ prompt: text, language, question: activeField ? labels[activeField] : '' });
    speech = session.say(text, { addToChatCtx: false, allowInterruptions: !closing });
    return speech;
  }
  function next(prefix = '') {
    activeField = missingFields(snapshot.answers)[0];
    if (activeField) {
      stage = 'question';
      const question = questionFor(language, activeField, snapshot.headName, proxy, snapshot.subject);
      speak(prefix + (snapshot.answers[activeField]?.state === 'conflict' ? copy.conflict : '') + question);
    } else {
      stage = 'summary';
      summaryDelivered = -1;
      const revision = snapshot.revision;
      speak(prefix + readBack(language, snapshot.answers, { proxy, subject: snapshot.subject, headName: snapshot.headName })).addDoneCallback(handle => {
        if (!handle.interrupted && stage === 'summary' && revision === snapshot.revision) summaryDelivered = revision;
      });
    }
  }
  function close(result: 'incomplete' | 'completed') {
    if (closing) return;
    closing = true;
    activeField = undefined;
    const handle = speak(result === 'completed' ? copy.close : copy.end);
    handle.addDoneCallback(() => {
      void status(result).catch(() => {}).finally(() => ctx.shutdown(result));
    });
  }
  class InterviewAgent extends voice.Agent {
    override async onUserTurnCompleted(_chat: llm.ChatContext, message: llm.ChatMessage) {
      const transcript = message.textContent?.trim().slice(0, 4000);
      if (!transcript || closing || processing) throw new voice.StopResponse();
      processing = true;
      attrs({ interviewState: 'processing' });
      try {
        [snapshot] = await Promise.all([api<InterviewState>(), api('/budget', {})]);
        const result = await interpret({
          transcript, language, subject: snapshot.subject, proxy, stage, activeField, prompt, answers: snapshot.answers,
        }, AbortSignal.any([lifetime.signal, AbortSignal.timeout(14_000)]));
        let switched = '';
        if (result.switchLanguage && result.switchLanguage !== language && result.intent !== 'end' &&
          !(stage === 'consent' && result.intent === 'decline')) {
          const target = result.switchLanguage;
          await this.updateOptions({ tts: new sarvam.TTS({ model: 'bulbul:v3', targetLanguageCode: speechLanguage(target), speaker }) });
          await api('/language', { language: target });
          language = target;
          copy = prompts[language];
          switched = copy.switched;
          if (stage === 'consent') prompt = copy.consent(proxy, snapshot.subject, spokenNames[language][speaker]);
        }
        const clarification = activeField && clarificationFor(language, activeField, proxy);
        if (result.intent === 'end' || stage === 'consent' && result.intent === 'decline') {
          close('incomplete');
        } else if (stage === 'consent' && result.intent !== 'agree') {
          speak(switched + prompt, false);
        } else if (result.intent === 'repeat' && !switched) {
          if (stage === 'summary') next();
          else speak(prompt);
        } else {
          const answers = stage === 'consent' ? result.answers.filter(answer => answer.field !== 'fullName') : result.answers;
          if (stage === 'consent') {
            await status('interviewing');
            stage = 'question';
          }
          if (answers.length) {
            const turn = await api<{ member: Member }>('/turn', {
              turnId: randomUUID(), revision: snapshot.revision, transcript, answers,
            });
            snapshot = { ...snapshot, answers: turn.member.answers, revision: turn.member.revision,
              subject: String(turn.member.answers.fullName?.value ?? snapshot.subject) };
          }
          const pendingField = missingFields(snapshot.answers)[0];
          if (stage === 'summary' && result.intent === 'agree' && !switched && summaryDelivered === snapshot.revision &&
            !missingFields(snapshot.answers).length) close('completed');
          else if (stage === 'question' && activeField === pendingField && clarification && !switched &&
            (result.intent === 'clarify' || activeField === 'birthplace' && snapshot.answers.birthplace?.state !== 'conflict')) speak(clarification);
          else next(switched);
        }
      } catch (error) {
        if (error instanceof WorkerError && [404, 410].includes(error.status)) ctx.shutdown('Interview ended');
        else if (error instanceof WorkerError && error.status === 429) close('incomplete');
        else if (!lifetime.signal.aborted) {
          console.warn('Voice turn retry:', error instanceof WorkerError ? error.status : error instanceof Error ? error.name : 'Error');
          speak(copy.retry, false);
        }
      } finally { processing = false; }
      throw new voice.StopResponse();
    }
  }
  const expiry = setTimeout(() => ctx.shutdown('Interview expired'), Math.max(0, expires - Date.now()));
  ctx.addShutdownCallback(async () => {
    clearTimeout(expiry);
    lifetime.abort();
    if (!closing) await status('disconnected').catch(() => {});
  });
  await ctx.connect();
  await ctx.waitForParticipant(snapshot.participant);
  await session.start({
    agent: new InterviewAgent({ instructions: 'Collect household questionnaire answers in the respondent’s language.' }), room: ctx.room,
    inputOptions: { participantIdentity: snapshot.participant, closeOnDisconnect: false }, outputOptions: { transcriptionEnabled: false }, record: false,
  });
  session.on(voice.AgentSessionEventTypes.AgentStateChanged, event => attrs({
    interviewState: event.newState === 'thinking' ? 'processing' : event.newState,
  }));
  session.on(voice.AgentSessionEventTypes.Error, event => {
    if (event.error.recoverable || closing) return;
    closing = true;
    attrs({ interviewState: 'reconnecting' });
    void status('disconnected').catch(() => {}).finally(() => ctx.shutdown('Provider unavailable'));
  });
  ctx.room.on('participantDisconnected', person => {
    if (!closing && person.identity === snapshot.participant) void status('disconnected').catch(() => {});
  });
  ctx.room.on('participantConnected', person => {
    if (!closing && person.identity === snapshot.participant) {
      void status(stage === 'consent' ? 'connected' : 'interviewing').catch(() => {});
      if (!processing && (!speech || speech.done())) {
        if (stage === 'summary') next();
        else speak(prompt, false);
      }
    }
  });
  ctx.room.localParticipant?.registerRpcMethod('repeat', async call => {
    if (call.callerIdentity === snapshot.participant && !closing && !processing && (!speech || speech.done())) {
      if (stage === 'summary') next();
      else speak(prompt, false);
    }
    return '';
  });
  if (snapshot.consented) {
    await status('interviewing');
    next();
  } else speak(prompt);
}

export default defineAgent({
  prewarm: async (proc: JobProcess) => { proc.userData.vad = await VAD.load(); },
  entry: async (ctx: JobContext) => {
    try { await run(ctx); }
    catch (error) {
      console.error('Could not start interview:', error instanceof Error ? error.name : 'Error');
      ctx.shutdown('Interview setup failed');
    }
  },
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!voiceAvailable()) {
    console.error('Set the LiveKit, Sarvam and Gemini variables before starting the voice worker.');
    process.exit(1);
  }
  cli.runApp(new ServerOptions({
    agent: fileURLToPath(import.meta.url), agentName, numIdleProcesses: 1, logLevel: 'warn', host: '127.0.0.1',
  }));
}
