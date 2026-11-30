import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../server/app.ts';
import { hash, MINUTE, secret, Store } from '../server/store.ts';
import { workerKey } from '../server/config.ts';
import { capturedCount, fields, hasCollectedAnswers, isApproved, languageSchema, missingFields } from '../shared/schema.ts';
import { clarificationFor, questionFor } from '../agent/prompts.ts';
import { readBack } from '../agent/summary.ts';
import type { Household, Proposal } from '../shared/schema.ts';

const values = {
  fullName: 'Suresh Das', relationship: 'head', age: 45, sex: 'male', maritalStatus: 'currently_married',
  motherTongue: 'Odia', education: 'primary',
  literacy: 'literate', workedLastYear: 'yes', birthplace: 'Cuttack',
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
    assert.equal(capturedCount(result.member.answers), fields.length);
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

test('the household roster fills the head’s relationship and the interviewer asks for the real name', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const { household, member, workspace } = setup(db);
  assert.equal(member.answers.relationship?.value, 'head');
  assert.equal(hasCollectedAnswers(member), false);
  assert.equal(missingFields(member.answers).includes('relationship'), false);
  assert.equal(missingFields(household.members[1].answers).includes('relationship'), true);
  assert.throws(() => db.save(member.id, workspace, { revision: 0, answers: { relationship: { value: 'spouse' } } }), /household roster/);
  assert.match(questionFor('en-IN', 'fullName', null, false, 'Durga'), /Durga, could you tell me your full name/);
  assert.match(questionFor('en-IN', 'fullName', null, false, 'Durga Prasad'), /Is that your full name/);
  assert.match(questionFor('en-IN', 'relationship', 'Durga Prasad', false, 'Kiran'), /related to Durga Prasad/);
  const context = { subject: 'Durga Prasad', proxy: false, headName: 'Durga Prasad' };
  const summary = readBack('en-IN', { ...member.answers, age: { value: null, disposition: 'unknown', state: 'confirmed', source: 'live' } }, context);
  assert.match(summary, /You are the head of the household\./);
  assert.match(summary, /Could we clarify .*the age/);
  assert.doesNotMatch(summary, /unknown/i);
  assert.doesNotMatch(summary, /Self\b/);
  assert.match(readBack('en-IN', member.answers, { ...context, proxy: true }), /for Durga Prasad\. They are the head of the household/);
});

test('birthplace needs a place name and a valid answer replaces an older generic entry', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const { workspace, member } = setup(db);
  assert.equal(questionFor('en-IN', 'birthplace', null, false, 'Durga'), 'What is your birthplace?');
  assert.equal(questionFor('en-IN', 'birthplace', null, true, 'Durga'), 'What is Durga’s birthplace?');
  assert.match(clarificationFor('en-IN', 'birthplace', false) ?? '', /the name of the place where you were born/);
  assert.match(clarificationFor('en-IN', 'birthplace', true) ?? '', /the name of the place where they were born/);
  for (const value of ['village', 'A small town.', 'gaon']) {
    assert.throws(() => db.save(member.id, workspace, { revision: 0, answers: { birthplace: { value } } }), /actual birthplace name/);
  }
  const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'live' }, 15);
  db.admitVoice(interview.id);
  const vague = db.propose(interview.id, 0, randomUUID(), 'a village', [
    { field: 'birthplace', value: 'Village', disposition: 'answer', evidence: 'a village' },
  ]);
  assert.deepEqual(vague.invalid, ['birthplace']);
  assert.equal(vague.member.answers.birthplace, undefined);
  const legacy = { ...member.answers, birthplace: { value: 'Village', disposition: 'answer', state: 'proposed', source: 'live' } };
  db.db.prepare('UPDATE member SET answers = ? WHERE id = ?').run(JSON.stringify(legacy), member.id);
  assert.ok(missingFields(db.member(member.id).answers).includes('birthplace'));
  const named = db.propose(interview.id, 0, randomUUID(), 'Sunna Mohi', [
    { field: 'birthplace', value: 'Sunna Mohi', disposition: 'answer', evidence: 'Sunna Mohi' },
  ]);
  assert.deepEqual(named.conflicts, []);
  assert.equal(named.member.answers.birthplace?.value, 'Sunna Mohi');
});

test('proxy readback names the subject once in each interview language', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const { member, workspace } = setup(db);
  const saved = db.save(member.id, workspace, { revision: member.revision, answers: inputs });
  for (const language of languageSchema.options) {
    const summary = readBack(language, saved.answers, { proxy: true, subject: 'Suresh', headName: null });
    assert.equal(summary.match(/Suresh/g)?.length, 1, summary);
    assert.match(summary, /Suresh Das/);
    assert.match(summary, /45/);
    assert.match(summary, /Cuttack/);
  }
});

test('a new sign-in has five fictional households with distinct collection states', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const households = db.households(db.workspace(db.login()));
  assert.equal(households.length, 5);
  const [completed, firstPending, review, secondPending, inProgress] = households;
  assert.ok(completed.submittedAt && isApproved(completed.members[0]));
  assert.ok([firstPending, secondPending].every(h => !h.members.some(hasCollectedAnswers)));
  assert.ok(!isApproved(review.members[0]) && !missingFields(review.members[0].answers).length);
  assert.ok(hasCollectedAnswers(inProgress.members[0]) && missingFields(inProgress.members[0].answers).length);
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

test('the owner can restore pending QR links after restart without extending or replacing old invitations', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'janlekha-invite-'));
  const path = join(folder, 'test.db');
  const key = 'fictional-invitation-signing-key';
  const originalKey = process.env.AGENT_API_SECRET;
  process.env.AGENT_API_SECRET = key;
  t.after(() => {
    if (originalKey === undefined) delete process.env.AGENT_API_SECRET;
    else process.env.AGENT_API_SECRET = originalKey;
    rmSync(folder, { recursive: true, force: true });
  });
  const db = new Store(path, key);
  const cookie = 'janlekha_workspace=' + db.login();
  const otherCookie = 'janlekha_workspace=' + db.login();
  const workspace = db.workspace(cookie.split('=')[1]);
  const [head, spouse] = db.households(workspace).find(h => h.code === 'HH-002')!.members;
  const one = db.createInterview(head.id, workspace, { ...config, mode: 'qr' }, 15);
  const two = db.createInterview(spouse.id, workspace, { ...config, mode: 'qr' }, 15);
  const originalLink = secret();
  db.db.prepare('UPDATE interview SET invite = ? WHERE id = ?').run(hash(originalLink), two.interview.id);
  db.db.close();

  const app = await buildApp(path);
  try {
    const recover = (id: string, owner?: string) => app.inject({ method: 'POST', url: `/api/interviews/${id}/invitation`,
      headers: owner ? { cookie: owner } : {} });
    assert.equal((await recover(one.interview.id)).statusCode, 401);
    assert.equal((await recover(one.interview.id, otherCookie)).statusCode, 404);
    const current = await recover(one.interview.id, cookie);
    assert.equal(current.statusCode, 200);
    assert.equal(current.json().token, one.token);
    const legacy = await recover(two.interview.id, cookie);
    assert.equal(legacy.statusCode, 200);
    assert.notEqual(legacy.json().token, originalLink);
    const snapshot = await app.inject({ url: '/api/workspace', headers: { cookie } });
    const household = snapshot.json<{ households: Household[] }>().households.find(h => h.code === 'HH-002')!;
    assert.equal(household.members[1].interview?.inviteExpires, two.interview.inviteExpires);
    const redeem = (token: string) => app.inject({ method: 'POST', url: '/api/citizen/redeem', payload: { token } });
    assert.equal((await redeem(originalLink)).json().id, two.interview.id);
    assert.equal((await redeem(legacy.json().token)).statusCode, 410);
    assert.equal((await recover(two.interview.id, cookie)).statusCode, 410);
  } finally { await app.close(); }
});

test('three QR calls start separate clocks and keep their deadlines on reconnect', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const initial = Date.now();
  let now = initial;
  t.mock.method(Date, 'now', () => now);
  const { workspace, household } = setup(db);
  const invites = household.members.slice(0, 3).map(member => db.createInterview(member.id, workspace, { ...config, mode: 'qr' }, 15));
  assert.equal(new Set(invites.map(({ interview }) => interview.id)).size, 3);
  for (const { token } of invites) db.redeem(token!);
  assert.throws(() => db.redeem(invites[0].token!), /already used/);
  assert.equal(db.session(invites[0].interview.id).admitted, 0);
  const [first, second, third] = invites.map(({ interview }, index) => {
    now = initial + index * 6 * MINUTE;
    return db.admitVoice(interview.id);
  });
  assert.equal(first.expires, initial + 30 * MINUTE);
  assert.equal(second.expires, initial + 36 * MINUTE);
  assert.equal(third.expires, initial + 42 * MINUTE);
  now = initial + 17 * MINUTE;
  assert.equal(db.admitVoice(first.id).expires, first.expires);
  db.release(second.id, 'completed');
  assert.equal(db.activeSession(first.id).id, first.id);
  assert.equal(db.activeSession(third.id).id, third.id);
  now = initial + 31 * MINUTE;
  db.expire();
  assert.equal(db.session(first.id).status, 'expired');
  assert.equal(db.session(second.id).status, 'completed');
  assert.equal(db.activeSession(third.id).id, third.id);
});

test('the shared questionnaire saves English values with evidence in the interview language', t => {
  const db = new Store(':memory:');
  t.after(() => db.db.close());
  const { workspace, member } = setup(db);
  assert.throws(() => db.save(member.id, workspace, { revision: 0, answers: { fullName: { value: 'ସୁରେଶ ଦାସ' } } }), /English letters/);
  const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'live' }, 15);
  db.admitVoice(interview.id);
  const revised = db.propose(interview.id, 0, randomUUID(), 'ମୋର ନାମ ସୁରେଶ ଦାସ। ମୋ ମାତୃଭାଷା ଓଡ଼ିଆ।', [
    { field: 'fullName', value: 'Suresh Das', evidence: 'ସୁରେଶ ଦାସ', disposition: 'answer' },
    { field: 'motherTongue', value: 'ଓଡ଼ିଆ', evidence: 'ଓଡ଼ିଆ', disposition: 'answer' },
  ]);
  assert.equal(revised.member.answers.fullName?.value, 'Suresh Das');
  assert.deepEqual(revised.invalid, ['motherTongue']);
  const spoken = db.propose(interview.id, revised.member.revision, randomUUID(), 'ମୋ ମାତୃଭାଷା ଓଡ଼ିଆ।', [
    { field: 'motherTongue', value: 'Odia', evidence: 'ଓଡ଼ିଆ', disposition: 'answer' },
  ]);
  assert.equal(spoken.member.answers.motherTongue?.value, 'Odia');
});

test('recording applies selected edits using the same schema, then a reviewed household submits once', () => {
  const db = new Store(':memory:');
  try {
    const { workspace, household, member } = setup(db, 'HH-004');
    const { interview } = db.createInterview(member.id, workspace, { ...config, mode: 'recorded' }, 15);
    const recording = db.session(interview.id);
    assert.throws(() => db.save(member.id, workspace, { revision: 0, answers: { age: { value: 200 } } }, { recording }), /Invalid age/);
    assert.equal(db.member(member.id).revision, 0);
    const saved = db.save(member.id, workspace, { revision: 0, answers: inputs }, { recording });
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
      payload: { mode: 'live', language: 'en-IN', proxy: false } });
    assert.equal(created.statusCode, 200);
    const { interview } = created.json();
    assert.equal(interview.voice, 'shubh');
    const token = () => app.inject({ url: '/api/interviews/' + interview.id + '/token', method: 'POST', headers, payload: { consent: true } });
    assert.equal((await token()).statusCode, 200);
    assert.deepEqual(mediaCalls, []);
    const path = '/api/internal/interviews/' + interview.id;
    const internal = { authorization: 'Bearer ' + workerKey() };
    for (const status of ['interviewing', 'disconnected']) {
      assert.equal((await app.inject({ url: path + '/status', method: 'POST', headers: internal, payload: { status } })).statusCode, 200);
    }
    assert.equal((await app.inject({ url: path, headers: internal })).json().consented, true);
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
    assert.deepEqual(saved?.answers, member.answers);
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

test('approving edited answers saves them atomically and unlocks household submission', async t => {
  const app = await buildApp(':memory:');
  t.after(() => app.close());
  const login = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
  assert.equal(login.statusCode, 200);
  const headers = { cookie: String(login.headers['set-cookie']).split(';')[0] };
  const workspace = await app.inject({ url: '/api/workspace', headers });
  const household = workspace.json<{ households: Household[] }>().households.find(h => h.code === 'HH-004')!;
  const member = household.members[0];
  const url = '/api/members/' + member.id + '/approve';
  const approval = (answers: Record<string, { value: string | number }>, revision = member.revision) => app.inject({
    url, method: 'POST', headers, payload: { revision, answers, reviewed: false },
  });
  const submit = () => app.inject({ url: '/api/households/' + household.id + '/submit', method: 'POST', headers });
  assert.equal((await submit()).statusCode, 409);
  assert.equal((await approval({ age: { value: 46 } })).statusCode, 422);
  const afterFailure = (await app.inject({ url: '/api/households/' + household.id, headers })).json<Household>().members[0];
  assert.equal(afterFailure.revision, member.revision);
  assert.deepEqual(afterFailure.answers, member.answers);
  const approved = await approval(inputs);
  assert.equal(approved.statusCode, 200);
  assert.equal(isApproved(approved.json()), true);
  assert.equal((await approval({ age: { value: 47 } })).statusCode, 409);
  const submitted = await submit();
  assert.equal(submitted.statusCode, 200);
  assert.ok(submitted.json().submittedAt);
  assert.equal(submitted.json().members[0].answers.age.value, 45);
});
