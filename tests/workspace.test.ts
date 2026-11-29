import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import { capturedCount, isApproved } from '../shared/schema.ts';
import type { Household, Proposal } from '../shared/schema.ts';

const values = {
  fullName: 'Suresh Das', relationship: 'head', age: 45, sex: 'male', maritalStatus: 'currently_married',
  motherTongue: 'Odia', education: 'primary',
} as const;
const inputs = Object.fromEntries(Object.entries(values).map(([field, value]) => [field, { value }]));
const config = { language: 'od-IN', voice: 'shubh', proxy: false } as const;
const setup = (db: Store, code = 'HH-002') => {
  const workspace = db.workspace(db.login());
  const household = db.households(workspace).find(record => record.code === code)!;
  return { workspace, household, member: household.members[0] };
};

test('the same questionnaire draft accepts multi-field voice proposals and manual corrections', () => {
  const path = mkdtempSync(join(tmpdir(), 'janlekha-test-'));
  const filename = join(path, 'test.db');
  const db = new Store(filename);
  try {
    const { workspace, household, member } = setup(db);
    const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'live' }, 15);
    db.db.prepare('UPDATE interview SET admitted = 1 WHERE id = ?').run(interview.id);
    const entries = Object.entries(values);
    const transcript = entries.map(([, value]) => value).join(', ');
    const proposals = entries.map(([field, value]) => ({ field, value, evidence: String(value), disposition: 'answer' })) as Proposal[];
    const turn = randomUUID();
    const result = db.propose(interview.id, 0, turn, transcript, proposals);
    assert.equal(capturedCount(result.member.answers), 7);
    assert.equal(result.member.revision, 1);
    assert.equal(db.propose(interview.id, 0, turn, transcript, proposals).member.revision, 1);
    assert.throws(() => db.propose(interview.id, 0, randomUUID(), transcript, proposals), /changed/);
    const invalid = db.propose(interview.id, 1, randomUUID(), 'Age 121', [
      { field: 'age', value: 121, evidence: '121', disposition: 'answer' },
      { field: 'fullName', value: 'Fictional', evidence: 'not in turn', disposition: 'answer' },
    ]);
    assert.deepEqual(invalid.invalid, ['age', 'fullName']);
    assert.equal(invalid.member.revision, 1);
    assert.throws(() => db.save(member.id, workspace, { revision: 1, answers: { age: { value: 46 } } }), /current collection/);
    assert.throws(() => db.approve(member.id, workspace, 1, false), /active session/);
    db.transaction(() => db.release(interview.id, 'completed'));
    const edit = db.save(member.id, workspace, { revision: 1, answers: { age: { value: 46 } } });
    assert.equal(edit.answers.age?.value, 46);
    assert.equal(edit.answers.fullName?.source, 'live');
    assert.equal(edit.answers.age?.source, 'manual');
    assert.equal(isApproved(db.approve(member.id, workspace, edit.revision, false)), true);
    assert.equal(isApproved(db.save(member.id, workspace, { revision: edit.revision, answers: { age: { value: 47 } } })), false);
    assert.throws(() => db.submit(household.id, workspace), /Approve every member/);
    const restarted = new Store(filename);
    try { assert.equal(restarted.member(member.id, workspace).answers.age?.value, 47); }
    finally { restarted.db.close(); }
  } finally { db.db.close(); rmSync(path, { recursive: true, force: true }); }
});

test('manual answers are preserved and alternatives require review', () => {
  const db = new Store(':memory:');
  try {
    const { workspace, member } = setup(db);
    const edited = db.save(member.id, workspace, { revision: 0, answers: inputs });
    const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'live' }, 15);
    db.db.prepare('UPDATE interview SET admitted = 1 WHERE id = ?').run(interview.id);
    const proposed: Proposal = { field: 'age', value: 56, evidence: 'I am 56', disposition: 'answer' };
    const next = db.propose(interview.id, edited.revision, randomUUID(), 'I am 56', [proposed]).member;
    assert.equal(next.answers.age?.value, 45);
    assert.equal(next.answers.age?.alternative?.value, 56);
    assert.equal(next.answers.age?.state, 'conflict');
    db.release(interview.id, 'incomplete');
    assert.throws(() => db.approve(member.id, workspace, next.revision, false), /conflicting/);
    const resolved = db.save(member.id, workspace, { revision: next.revision, answers: {
      age: { value: 56 }, motherTongue: { value: null, disposition: 'declined' },
    } });
    assert.throws(() => db.approve(member.id, workspace, resolved.revision, false), /flagged/);
    assert.equal(isApproved(db.approve(member.id, workspace, resolved.revision, true)), true);
  } finally { db.db.close(); }
});

test('two QR writers stay isolated and redemption is single-use with independent expiry', () => {
  const db = new Store(':memory:');
  try {
    const { workspace, household } = setup(db);
    const [head, spouse, , child] = household.members;
    const one = db.createInterview(head.id, workspace, { ...config, mode: 'qr' }, 15);
    const two = db.createInterview(spouse.id, workspace, { ...config, mode: 'qr' }, 15);
    assert.throws(() => db.createInterview(head.id, workspace, { ...config, mode: 'live' }, 15), /current session/);
    assert.throws(() => db.createInterview(child.id, workspace, { ...config, mode: 'qr' }, 15), /adult proxy/);
    assert.equal(db.redeem(one.token!).id, one.interview.id);
    assert.throws(() => db.redeem(one.token!), /already used/);
    assert.equal(db.activeSession(two.interview.id).status, 'invited');
    db.db.prepare('UPDATE interview SET invite_expires = 1 WHERE id = ?').run(two.interview.id);
    db.expire();
    assert.throws(() => db.redeem(two.token!), /expired/);
    db.release(one.interview.id, 'revoked');
    assert.throws(() => db.activeSession(one.interview.id), /ended/);
  } finally { db.db.close(); }
});

test('recording applies selected edits using the same schema, then a reviewed household submits once', () => {
  const db = new Store(':memory:');
  try {
    const { workspace, household, member } = setup(db, 'HH-004');
    const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'recorded' }, 15);
    assert.throws(() => db.save(member.id, workspace, { revision: 0, answers: { age: { value: 200 } } }, db.session(interview.id)), /Invalid age/);
    assert.equal(db.member(member.id).revision, 0);
    const saved = db.save(member.id, workspace, { revision: 0, answers: inputs }, db.session(interview.id));
    assert.equal(saved.answers.age?.source, 'recorded');
    assert.equal(saved.interview?.active, false);
    db.approve(member.id, workspace, saved.revision, false);
    const submitted = db.submit(household.id, workspace);
    assert.ok(submitted.submittedAt);
    assert.equal(db.submit(household.id, workspace).submittedAt, submitted.submittedAt);
    assert.throws(() => db.save(member.id, workspace, { revision: saved.revision, answers: {} }), /already been submitted/);
  } finally { db.db.close(); }
});

test('Fastify isolates enumerator workspaces and enforces authorization and browser origin', async () => {
  const app = await buildApp(':memory:');
  try {
    const login = async () => {
      const reply = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
      assert.equal(reply.statusCode, 200);
      assert.match(String(reply.headers['set-cookie']), /HttpOnly/);
      return String(reply.headers['set-cookie']).split(';')[0];
    };
    const one = await login();
    const two = await login();
    const first = await app.inject({ url: '/api/workspace', headers: { cookie: one } });
    const target = first.json<{ households: Household[] }>().households[0];
    assert.equal((await app.inject({ url: '/api/households/' + target.id, headers: { cookie: two } })).statusCode, 404);
    assert.equal((await app.inject({ url: '/api/workspace' })).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/internal/interviews/' + randomUUID() })).statusCode, 401);
    assert.equal((await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: one, origin: 'https://elsewhere.example' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie: one } })).statusCode, 200);
    assert.equal((await app.inject({ url: '/api/workspace', headers: { cookie: one } })).statusCode, 401);
  } finally { await app.close(); }
});

test('retry replaces a stalled voice dispatch and preserves an active agent and the saved draft', async t => {
  const config = {
    LIVEKIT_URL: 'wss://janlekha-test.invalid', LIVEKIT_API_KEY: 'synthetic-key',
    LIVEKIT_API_SECRET: 'synthetic-test-secret', GEMINI_API_KEY: 'synthetic', SARVAM_API_KEY: 'synthetic',
  };
  const original = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const mediaCalls: string[] = [];
  let participants: { identity: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.host, 'janlekha-test.invalid');
    if (url.pathname.endsWith('/ListParticipants')) {
      mediaCalls.push('list');
      return Response.json({ participants });
    }
    if (url.pathname.endsWith('/ListDispatch')) {
      mediaCalls.push('dispatches');
      return Response.json({ agentDispatches: [{ id: 'stalled', agentName: 'janlekha-interview' }] });
    }
    if (url.pathname.endsWith('/DeleteDispatch')) {
      mediaCalls.push('replace');
      return Response.json({});
    }
    assert.ok(url.pathname.endsWith('/CreateDispatch'));
    mediaCalls.push('dispatch');
    return Response.json({ id: 'new' });
  });
  const app = await buildApp(':memory:');
  try {
    const login = await app.inject({ url: '/api/login', method: 'POST', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
    assert.equal(login.statusCode, 200);
    const headers = { cookie: String(login.headers['set-cookie']).split(';')[0] };
    const workspace = await app.inject({ url: '/api/workspace', headers });
    const household = workspace.json<{ households: Household[] }>().households.find(h => h.code === 'HH-003')!;
    const member = household.members[0];
    const created = await app.inject({ url: '/api/members/' + member.id + '/interviews', method: 'POST', headers,
      payload: { mode: 'live', language: 'en-IN', voice: 'shubh', proxy: false } });
    assert.equal(created.statusCode, 200);
    const { interview } = created.json();
    const token = () => app.inject({ url: '/api/interviews/' + interview.id + '/token', method: 'POST', headers, payload: { consent: true } });
    assert.equal((await token()).statusCode, 200);
    assert.deepEqual(mediaCalls, []);
    assert.equal((await token()).statusCode, 200);
    assert.deepEqual(mediaCalls, ['list', 'dispatches', 'replace', 'dispatch']);
    participants = [{ identity: 'fictional-occupant' }];
    assert.equal((await token()).statusCode, 200);
    assert.deepEqual(mediaCalls, ['list', 'dispatches', 'replace', 'dispatch', 'list']);
    const refreshed = await app.inject({ url: '/api/households/' + household.id, headers });
    const latest = refreshed.json<Household>().members[0];
    assert.equal(latest.interview?.id, interview.id);
    assert.deepEqual(latest.answers, member.answers);
  } finally { await app.close(); }
});

test('a stopped recording becomes ready on the dashboard before any preview is opened', async t => {
  const config = { SARVAM_API_KEY: 'synthetic', GEMINI_API_KEY: 'synthetic' };
  const original = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const transcript = 'I am sixty-five years old.';
  const transcriptUrl = 'https://recordings-test.invalid/transcript.json';
  const uploadUrl = 'https://recordings-test.invalid/interview.wav';
  t.mock.method(globalThis, 'fetch', async (input: string | URL, options?: RequestInit) => {
    const url = new URL(input);
    if (url.host === 'generativelanguage.googleapis.com') {
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({
        intent: 'answer', answers: [{ field: 'age', value: 65, disposition: 'answer', evidence: transcript }],
      }) }] } }] });
    }
    if (url.href === uploadUrl) {
      assert.equal(options?.method, 'PUT');
      return new Response(null, { status: 201 });
    }
    if (url.href === transcriptUrl) return Response.json({ transcript });
    assert.equal(url.host, 'api.sarvam.ai');
    switch (url.pathname) {
      case '/speech-to-text/job/v1': return Response.json({ job_id: 'synthetic' });
      case '/speech-to-text/job/v1/upload-files': return Response.json({
        storage_container_type: 'Azure_V1', upload_urls: { 'interview.wav': { file_url: uploadUrl } },
      });
      case '/speech-to-text/job/v1/synthetic/start': return Response.json({});
      case '/speech-to-text/job/v1/synthetic/status': return Response.json({
        job_state: 'Completed', job_details: [{ outputs: [{ file_name: 'transcript.json' }] }],
      });
      case '/speech-to-text/job/v1/download-files':
        return Response.json({ download_urls: { 'transcript.json': { file_url: transcriptUrl } } });
      default: throw new Error('Unexpected recording API call');
    }
  });
  const app = await buildApp(':memory:');
  try {
    const login = await app.inject({ url: '/api/login', method: 'POST', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
    assert.equal(login.statusCode, 200);
    const headers = { cookie: String(login.headers['set-cookie']).split(';')[0] };
    const workspace = await app.inject({ url: '/api/workspace', headers });
    const household = workspace.json<{ households: Household[] }>().households.find(h => h.code === 'HH-004')!;
    const member = household.members[0];
    const created = await app.inject({ url: '/api/members/' + member.id + '/interviews', method: 'POST', headers,
      payload: { mode: 'recorded', language: 'en-IN', voice: 'shubh', proxy: false } });
    assert.equal(created.statusCode, 200);
    const { interview } = created.json();
    assert.ok(interview.expires > Date.now() + 15 * 60_000);
    const base = '/api/interviews/' + interview.id;
    const stopped = await app.inject({ url: base + '/transcribe', method: 'POST',
      headers: { ...headers, 'content-type': 'audio/wav', 'x-recording-id': randomUUID() },
      payload: Buffer.alloc(256, 1) });
    assert.equal(stopped.statusCode, 202);
    let saved: Household['members'][number] | undefined;
    for (let attempt = 0; attempt < 30; attempt++) {
      const reply = await app.inject({ url: '/api/households/' + household.id, headers });
      saved = reply.json<Household>().members[0];
      if (saved?.interview?.status === 'awaiting_apply') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(saved?.interview?.status, 'awaiting_apply');
    assert.deepEqual(saved?.answers, {});
    const progress = await app.inject({ url: base + '/transcribe', headers });
    assert.equal(progress.json().preview.answers[0].value, 65);
    const apply = await app.inject({ url: base + '/apply', method: 'PATCH', headers, payload: { revision: 0, answers: { age: { value: 65 } } } });
    assert.equal(apply.json().answers.age.value, 65);
    assert.equal(apply.json().interview.active, false);
  } finally { await app.close(); }
});

test('a roster nickname is separate from the collected full name and only one head can be tagged', async () => {
  const app = await buildApp(':memory:');
  try {
    const login = await app.inject({ url: '/api/login', method: 'POST', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
    assert.equal(login.statusCode, 200);
    const headers = { cookie: String(login.headers['set-cookie']).split(';')[0] };
    const workspace = await app.inject({ url: '/api/workspace', headers });
    const household = workspace.json<{ households: Household[] }>().households.find(h => h.code === 'HH-002')!;
    const add = (nickname: string, head: boolean) => app.inject({
      url: '/api/households/' + household.id + '/members', method: 'POST', headers, payload: { nickname, head },
    });
    assert.equal(household.members[0].name, 'Suresh');
    assert.equal(household.members[0].answers.fullName, undefined);
    assert.equal((await add('Another head', true)).statusCode, 409);
    const created = await add('Nila', false);
    assert.equal(created.statusCode, 200);
    const id = created.json().id;
    const duplicate = await app.inject({
      url: '/api/members/' + id, method: 'PATCH', headers, payload: { revision: 0, answers: { relationship: { value: 'head' } } },
    });
    assert.equal(duplicate.statusCode, 422);
    const saved = await app.inject({
      url: '/api/members/' + id, method: 'PATCH', headers, payload: { revision: 0, answers: { fullName: { value: 'Nila Das' } } },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().name, 'Nila');
    assert.equal(saved.json().answers.fullName.value, 'Nila Das');
  } finally { await app.close(); }
});
