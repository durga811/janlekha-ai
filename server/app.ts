import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import serveStatic from '@fastify/static';
import { AccessToken, AgentDispatchClient, RoomServiceClient, RoomConfiguration, RoomAgentDispatch, TrackSource, TwirpError } from 'livekit-server-sdk';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { capturedCount, demoSignIn, fields, languageSchema, voiceSchema, manualInput, proposal, missingFields, recordedTranscriptLimit } from '../shared/schema.ts';
import type { RecordingPreview, RecordingProgress } from '../shared/schema.ts';
import { agentName, voiceAvailable, workerKey } from './config.ts';
import { AppError, Store, hash, MINUTE, publicSession, requireThat } from './store.ts';
import type { SessionRow } from './store.ts';
import { interpret } from './providers.ts';
import { downloadRecordingTranscript, recordingStatus, startRecordingJob } from './recording.ts';

const salt = randomBytes(16);
const passwordHash = scryptSync(demoSignIn, salt, 32);
const workspaceCookie = 'janlekha_workspace';
const idSchema = z.uuid();
const audioTypes = new Map([['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/ogg', 'ogg'], ['audio/wav', 'wav']]);
const audioLimit = 16 * 1024 * 1024;
type RecordingJob = {
  clip: string; expires: number; error?: AppError; preview?: RecordingPreview;
};
const setup = z.strictObject({
  mode: z.enum(['live', 'qr', 'recorded']), language: languageSchema, voice: voiceSchema.optional(), proxy: z.boolean(),
});
const where = (params: unknown) => z.object({ id: idSchema }).parse(params).id;
const citizenPath = (id: string) => '/api/citizen/' + id;
const equal = (left: string, right: string) => timingSafeEqual(Buffer.from(hash(left)), Buffer.from(hash(right)));
const participant = (id: string) => 'member-' + id;

export async function buildApp(dbPath = process.env.DATABASE_PATH || './data/janlekha.db') {
  const app = Fastify({ bodyLimit: 32_768 });
  const db = new Store(dbPath, workerKey());
  await app.register(cookie);
  const secure = process.env.NODE_ENV === 'production';
  const configuredOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : undefined;
  const inviteMinutes = z.coerce.number().int().min(1).max(60).parse(process.env.QR_EXPIRY_MINUTES || 15);
  const livekitHost = voiceAvailable() ? process.env.LIVEKIT_URL!.replace(/^ws/, 'http') : undefined;
  const rooms = livekitHost ? new RoomServiceClient(livekitHost) : null;
  const dispatch = livekitHost ? new AgentDispatchClient(livekitHost) : null;
  const allowances = new Map<string, { count: number; until: number }>();
  const recordings = new Map<string, RecordingJob>();
  function limit(key: string, max: number, minutes: number) {
    const now = Date.now();
    const previous = allowances.get(key);
    const window = previous && previous.until > now ? previous : { count: 0, until: now + minutes * MINUTE };
    requireThat(window.count < max, 429, 'Too many requests. Try again later.');
    window.count++;
    allowances.set(key, window);
  }
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
    if (!req.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (req.url.startsWith('/api/internal/')) {
      const key = workerKey();
      requireThat(key && equal(req.headers.authorization ?? '', 'Bearer ' + key), 401, 'Worker authentication required.');
    } else if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin || req.headers['sec-fetch-site']) {
        const expected = configuredOrigin ?? (secure ? 'https://' : 'http://') + req.headers.host;
        requireThat(origin && (origin === expected ||
          !secure && !configuredOrigin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)), 403, 'Invalid request origin.');
      }
    }
    db.expire();
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send({ error: error.message });
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return reply.code(422).send({ error: [issue?.path.join('.'), issue?.message].filter(Boolean).join(' — ') });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: 'Request rejected. Check the size and format.' });
    request.log.error('Request failed');
    return reply.code(500).send({ error: 'The server could not complete this request. Try again.' });
  });
  for (const mime of audioTypes.keys()) {
    app.addContentTypeParser(mime, { parseAs: 'buffer', bodyLimit: audioLimit }, (_req, bytes, done) => done(null, bytes));
  }
  const workspace = (cookies: Record<string, string | undefined>) => db.workspace(cookies[workspaceCookie]);
  const citizenSession = (id: string, cookies: Record<string, string | undefined>) => {
    const row = db.session(id);
    const browser = cookies.janlekha_citizen;
    requireThat(row.mode === 'qr' && row.redeemed && browser && hash(browser) === row.browser, 403, 'This interview belongs to another browser.');
    return row;
  };
  async function makeToken(row: SessionRow) {
    requireThat(voiceAvailable(), 503, 'Voice interviews are unavailable. You can still save answers manually.');
    const metadata = JSON.stringify({ interview: row.id });
    if (row.admitted && rooms && dispatch) {
      try {
        const participants = await rooms.listParticipants(row.id);
        if (participants.every(person => person.identity === participant(row.id))) {
          // Tokens only dispatch on room creation. Replace a stalled dispatch when retrying an existing room.
          const previous = await dispatch.listDispatch(row.id);
          db.activeSession(row.id);
          for (const job of previous) {
            if (job.agentName === agentName) await dispatch.deleteDispatch(job.id, row.id);
          }
          await dispatch.createDispatch(row.id, agentName, { metadata });
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (!(error instanceof TwirpError && error.status === 404)) {
          throw new AppError(502, 'Could not reconnect the audio room. Try again.');
        }
      }
      db.activeSession(row.id);
    }
    const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
      identity: participant(row.id), ttl: 300,
    });
    token.addGrant({ roomJoin: true, room: row.id, canPublish: true, canPublishSources: [TrackSource.MICROPHONE], canSubscribe: true, canPublishData: true });
    token.roomConfig = new RoomConfiguration({
      agents: [new RoomAgentDispatch({ agentName, metadata })],
      maxParticipants: 2, emptyTimeout: 75, departureTimeout: 120,
    });
    const jwt = await token.toJwt();
    db.admitVoice(row.id);
    return { url: process.env.LIVEKIT_URL, token: jwt, identity: participant(row.id) };
  }
  const citizenView = (row: SessionRow) => {
    const { answers } = db.member(row.member);
    return { interview: publicSession(row), captured: capturedCount(answers) };
  };
  let cleaning = false;
  async function cleanup() {
    if (cleaning) return;
    cleaning = true;
    try {
      db.expire();
      for (const [key, value] of allowances) if (value.until <= Date.now()) allowances.delete(key);
      for (const [id, job] of recordings) if (job.expires <= Date.now() || !db.session(id).active) recordings.delete(id);
      const pending = db.db.prepare('SELECT * FROM media_cleanup').all();
      for (const row of pending) {
        const room = row.room as string;
        if (rooms) {
          let removed = false;
          try {
            // Remove the browser before deleting the room so its current Cloud token is revoked.
            await rooms.removeParticipant(room, participant(room));
            removed = true;
          } catch { /* the browser may already have left */ }
          try { await rooms.deleteRoom(room); removed = true; } catch { /* retry while the token could be valid */ }
          if (!removed && Number(row.until) > Date.now()) continue;
        }
        db.db.prepare('DELETE FROM media_cleanup WHERE room = ?').run(room);
      }
    } finally { cleaning = false; }
  }
  const interval = setInterval(() => { void cleanup().catch(() => app.log.error('Interview cleanup failed')); }, 2500).unref();
  app.addHook('onClose', async () => { clearInterval(interval); recordings.clear(); db.db.close(); });

  app.get('/api/health', () => ({ ok: true, voice: voiceAvailable(), recording: Boolean(process.env.SARVAM_API_KEY && process.env.GEMINI_API_KEY) }));
  app.post('/api/login', (req, reply) => {
    requireThat(process.env.DEMO_MODE !== 'false', 403, 'Sign-in is unavailable.');
    const input = z.strictObject({ email: z.string().trim().max(100), password: z.string().max(100) }).parse(req.body);
    limit('login:' + req.ip, 25, 15);
    requireThat(input.email.toLowerCase() === demoSignIn && timingSafeEqual(scryptSync(input.password, salt, 32), passwordHash), 401, 'Check your email and password.');
    const token = req.cookies[workspaceCookie];
    if (token) {
      try { db.workspace(token); return { ok: true }; } catch (error) { if (!(error instanceof AppError)) throw error; }
    }
    reply.setCookie(workspaceCookie, db.login(), { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: 8 * 3600 });
    return { ok: true };
  });
  app.post('/api/logout', (req, reply) => {
    db.logout(workspace(req.cookies));
    reply.clearCookie(workspaceCookie, { path: '/' });
    return { ok: true };
  });
  app.get('/api/workspace', req => ({
    enumerator: { name: 'Ramesh Das', id: 'EN-1024', day: 7 },
    households: db.households(workspace(req.cookies)),
  }));
  app.get('/api/households/:id', req => db.household(where(req.params), workspace(req.cookies)));
  app.post('/api/households/:id/members', req => {
    const household = db.household(where(req.params), workspace(req.cookies), true);
    const { nickname, head } = z.strictObject({
      nickname: z.string().trim().min(1).max(60), head: z.boolean(),
    }).parse(req.body);
    return { id: db.addMember(household.id, nickname, head ? 'Head' : 'Member', false) };
  });
  app.delete('/api/members/:id', req => {
    db.removeMember(where(req.params), workspace(req.cookies));
    return { ok: true };
  });
  app.patch('/api/members/:id', req => db.save(where(req.params), workspace(req.cookies), manualInput.parse(req.body)));
  app.post('/api/members/:id/approve', req => {
    const { revision, answers, reviewed } = manualInput.extend({
      answers: manualInput.shape.answers.optional(), reviewed: z.boolean(),
    }).parse(req.body);
    const memberId = where(req.params);
    const owner = workspace(req.cookies);
    return answers ? db.save(memberId, owner, { revision, answers }, { reviewed }) : db.approve(memberId, owner, revision, reviewed);
  });
  app.post('/api/households/:id/submit', req => db.submit(where(req.params), workspace(req.cookies)));
  app.post('/api/members/:id/interviews', req => {
    const owner = workspace(req.cookies);
    const config = setup.parse(req.body);
    requireThat(config.mode === 'recorded' ? process.env.SARVAM_API_KEY && process.env.GEMINI_API_KEY : voiceAvailable(),
      503, 'This collection method is temporarily unavailable. You can enter answers manually.');
    limit('sessions:' + owner, 20, 60);
    limit('sessions', 100, 60);
    return db.createInterview(where(req.params), owner, { ...config, voice: 'shubh' }, inviteMinutes);
  });
  const ownedSession = (cookies: Record<string, string | undefined>, id: string) => {
    const owner = workspace(cookies);
    const row = db.session(id);
    const member = db.member(row.member, owner);
    return { row, member, owner };
  };
  app.post('/api/interviews/:id/invitation', req => {
    const { row } = ownedSession(req.cookies, where(req.params));
    return { token: db.invitation(row.id) };
  });
  app.post('/api/interviews/:id/end', req => {
    const { row } = ownedSession(req.cookies, where(req.params));
    recordings.delete(row.id);
    return db.transaction(() => db.release(row.id, 'revoked'));
  });
  app.post('/api/interviews/:id/token', req => {
    const { row } = ownedSession(req.cookies, where(req.params));
    requireThat(row.mode === 'live', 403, 'This is not a shared-device interview.');
    z.strictObject({ consent: z.literal(true) }).parse(req.body);
    limit('token:' + row.id, 12, 15);
    return makeToken(db.activeSession(row.id));
  });
  app.post('/api/citizen/redeem', (req, reply) => {
    limit('redeem:' + req.ip, 60, 15);
    const { token } = z.strictObject({ token: z.string().regex(/^[\w-]{43}$/) }).parse(req.body);
    const redeemed = db.redeem(token);
    reply.setCookie('janlekha_citizen', redeemed.browser, {
      path: citizenPath(redeemed.id), httpOnly: true, sameSite: 'strict', secure, maxAge: 3600,
    });
    return { id: redeemed.id };
  });
  app.get('/api/citizen/:id', req => citizenView(citizenSession(where(req.params), req.cookies)));
  app.post('/api/citizen/:id/token', req => {
    const row = citizenSession(where(req.params), req.cookies);
    z.strictObject({ consent: z.literal(true), adult: z.literal(true) }).parse(req.body);
    limit('token:' + row.id, 12, 15);
    return makeToken(db.activeSession(row.id));
  });
  app.post('/api/citizen/:id/end', req => {
    const row = citizenSession(where(req.params), req.cookies);
    return db.transaction(() => db.release(row.id, 'revoked'));
  });

  function recording(req: { params: unknown; cookies: Record<string, string | undefined> }) {
    const ctx = ownedSession(req.cookies, where(req.params));
    requireThat(ctx.row.mode === 'recorded', 403, 'This session is not a recording.');
    db.activeSession(ctx.row.id);
    return ctx;
  }
  app.post('/api/interviews/:id/transcribe', { bodyLimit: audioLimit }, (req, reply) => {
    const ctx = recording(req);
    const { row } = ctx;
    const mime = (req.headers['content-type'] ?? '').split(';')[0];
    const ext = audioTypes.get(mime);
    requireThat(ext && Buffer.isBuffer(req.body) && req.body.length > 100, 415, 'Record a supported audio clip.');
    const clip = z.uuid().parse(req.headers['x-recording-id']);
    const prior = recordings.get(row.id);
    if (prior?.clip === clip && !prior.error) return reply.code(202).send({ status: 'pending' });
    limit('record:' + row.id, 6, 45);
    limit('speech-transcribe', 60, 60);
    const bytes = Uint8Array.from(req.body);
    const job: RecordingJob = { clip, expires: row.expires };
    recordings.set(row.id, job);
    db.db.prepare("UPDATE interview SET status = 'processing' WHERE id = ?").run(row.id);
    void startRecordingJob(new Blob([bytes], { type: mime }), 'interview.' + ext, row.language)
      .then(id => completeRecording(ctx, job, id)).catch(error => {
      job.error = error instanceof AppError ? error : new AppError(502, 'The recording could not be processed. Try again.');
      if (recordings.get(row.id) === job) {
        db.db.prepare("UPDATE interview SET status = 'error' WHERE id = ? AND active = 1").run(row.id);
      }
    });
    return reply.code(202).send({ status: 'pending' });
  });
  async function extractRecording({ row, member }: ReturnType<typeof recording>, transcript: string) {
    limit('extract:' + row.id, 10, 10);
    limit('gemini-extract', 120, 60);
    const result = await interpret({ transcript, stage: 'recorded', language: row.language, subject: member.name, proxy: Boolean(row.proxy), answers: member.answers },
      AbortSignal.timeout(22_000));
    db.activeSession(row.id);
    const seen = new Set();
    const answers = result.answers.flatMap(item => {
      if (item.field === 'relationship' && member.role === 'Head' && member.answers.relationship?.value === 'head') return [];
      if (seen.has(item.field) || !transcript.normalize().includes(item.evidence.normalize())) return [];
      try {
        db.validate(member.id, item.field, item.value, item.disposition);
        seen.add(item.field);
        return [item];
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return [];
      }
    });
    return { answers, revision: member.revision };
  }
  async function completeRecording(ctx: ReturnType<typeof recording>, job: RecordingJob, providerId: string) {
    const { row } = ctx;
    const started = Date.now();
    while (recordings.get(row.id) === job && Date.now() < job.expires) {
      db.activeSession(row.id);
      const status = await recordingStatus(providerId);
      if (['Completed', 'PartiallyCompleted', 'Failed'].includes(status.job_state)) {
        if (recordings.get(row.id) !== job) return;
        const output = status.job_details?.flatMap(detail => detail.outputs ?? [])[0];
        requireThat(output, 422, 'Could not transcribe the recording. Retry or record again.');
        const transcript = await downloadRecordingTranscript(providerId, output.file_name);
        if (recordings.get(row.id) !== job) return;
        db.activeSession(row.id);
        try {
          const extracted = await extractRecording(ctx, transcript);
          job.preview = { transcript, ...extracted };
        } catch (error) {
          job.preview = { transcript, answers: [], revision: ctx.member.revision,
            extractionError: error instanceof AppError ? error.message : 'Could not extract answers. Try again.' };
        }
        if (recordings.get(row.id) === job) {
          db.activeSession(row.id);
          db.db.prepare("UPDATE interview SET status = 'awaiting_apply' WHERE id = ?").run(row.id);
        }
        return;
      }
      await delay(Date.now() - started < 20_000 ? 2000 : 5000, undefined, { ref: false });
    }
  }
  app.get('/api/interviews/:id/transcribe', (req): RecordingProgress => {
    const { row } = recording(req);
    const job = recordings.get(row.id);
    if (!job) return { status: 'idle' };
    if (job.error) throw job.error;
    return job.preview ? { status: 'ready', preview: job.preview } : { status: 'pending' };
  });
  app.post('/api/interviews/:id/extract', { bodyLimit: 512_000 }, req => {
    const { transcript } = z.strictObject({ transcript: z.string().trim().min(1).max(recordedTranscriptLimit) }).parse(req.body);
    return extractRecording(recording(req), transcript);
  });
  app.patch('/api/interviews/:id/apply', req => {
    const { row, member, owner } = recording(req);
    const saved = db.save(member.id, owner, manualInput.parse(req.body), { recording: row });
    recordings.delete(row.id);
    return saved;
  });

  function voiceSession(id: string) {
    const row = db.activeSession(id);
    requireThat(row.mode !== 'recorded' && row.admitted, 403, 'This session has no voice admission.');
    return row;
  }
  app.get('/api/internal/interviews/:id', req => {
    const row = voiceSession(where(req.params));
    const { id, name, answers, revision, household } = db.member(row.member);
    const head = db.householdHead(household);
    return {
      interview: publicSession(row), subject: answers.fullName?.value ?? name, answers, revision, participant: participant(row.id),
      headName: head?.name ?? null, subjectIsHead: head?.id === id, consented: Boolean(row.consented),
    };
  });
  app.post('/api/internal/interviews/:id/language', req => {
    const row = voiceSession(where(req.params));
    const { language } = z.strictObject({ language: languageSchema }).parse(req.body);
    db.db.prepare('UPDATE interview SET language = ? WHERE id = ?').run(language, row.id);
    return publicSession(db.session(row.id));
  });
  app.post('/api/internal/interviews/:id/turn', req => {
    const row = voiceSession(where(req.params));
    const input = z.strictObject({
      turnId: z.uuid(), revision: z.number().int(), transcript: z.string().min(1).max(4000), answers: z.array(proposal).max(fields.length),
    }).parse(req.body);
    return db.propose(row.id, input.revision, input.turnId, input.transcript, input.answers);
  });
  app.post('/api/internal/interviews/:id/budget', req => {
    const row = voiceSession(where(req.params));
    requireThat(row.usage < 36, 429, 'Interview turn limit reached.');
    db.db.prepare('UPDATE interview SET usage = usage + 1 WHERE id = ?').run(row.id);
    return { ok: true };
  });
  app.post('/api/internal/interviews/:id/status', req => {
    const row = voiceSession(where(req.params));
    const { status } = z.strictObject({ status: z.enum(['connected', 'interviewing', 'disconnected', 'error', 'completed', 'incomplete']) }).parse(req.body);
    if (['completed', 'incomplete', 'error'].includes(status)) {
      const result = status === 'completed' && missingFields(db.member(row.member).answers).length ? 'incomplete' : status;
      return db.transaction(() => db.release(row.id, result));
    }
    db.db.prepare("UPDATE interview SET status = ?, consented = CASE WHEN ? = 'interviewing' THEN 1 ELSE consented END WHERE id = ?")
      .run(status, status, row.id);
    return publicSession(db.session(row.id));
  });

  const dist = resolve('dist');
  if (existsSync(resolve(dist, 'index.html'))) {
    await app.register(serveStatic, { root: dist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && /^\/(join|interview(?:\/[\w-]+)?)(?:\?|$)/.test(req.url)) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'This page does not exist.' });
    });
  }
  return app;
}
