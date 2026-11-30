import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { AudioFrame, AudioSource, LocalAudioTrack, Room, RoomEvent, TrackPublishOptions, TrackSource, dispose } from '@livekit/rtc-node';
import { buildApp } from '../server/app.ts';
import { port } from '../server/config.ts';
import { synthesize } from '../server/providers.ts';
import { capturedCount, fields, validators } from '../shared/schema.ts';
import type { Household, Interview, Language, Member } from '../shared/schema.ts';

const cases = {
  'en-IN': ['Yes, that is me and you have my consent.', 'My full name is Suresh Das. I am the head of my household. I am 45 years old. I am male. I am married. My mother tongue is Odia. I completed primary school. I can read and write in Odia. I worked during the past twelve months.', 'Yes, all of those answers are correct.'],
  'hi-IN': ['जी हाँ, मैं ही सुरेश दास हूँ और मैं साक्षात्कार के लिए सहमत हूँ।', 'मेरा पूरा नाम सुरेश दास है। मैं परिवार का मुखिया हूँ। मेरी उम्र पैंतालीस साल है। मैं पुरुष हूँ और विवाहित हूँ। मेरी मातृभाषा ओड़िया है। मेरी शिक्षा प्राथमिक स्तर तक हुई है। मैं ओड़िया पढ़ और लिख सकता हूँ। मैंने पिछले बारह महीनों में काम किया। मेरा जन्म कटक में हुआ।', 'जी हाँ, सभी जवाब सही हैं।'],
  'hi-IN-x-hinglish': ['Yes, मैं ही सुरेश दास हूँ और interview के लिए सहमत हूँ।', 'मेरा full name सुरेश दास है। मैं घर का मुखिया हूँ। मेरी age पैंतालीस साल है। मैं पुरुष हूँ। मेरी शादी हो चुकी है और मैं विवाहित हूँ। मेरी mother tongue ओड़िया है। मैंने primary school complete किया है। मैं ओड़िया पढ़ और लिख सकता हूँ। मैंने पिछले बारह महीनों में काम किया। मेरा जन्म कटक में हुआ।', 'Yes, सारे answers सही हैं।'],
  'od-IN': ['ହଁ, ମୁଁ ସୁରେଶ ଦାସ। ଆପଣ ପଚାରିପାରିବେ। ମୁଁ ରାଜି ଅଛି।', 'ମୋର ପୂରା ନାମ ସୁରେଶ ଦାସ। ମୁଁ ଘରର ମୁଖ୍ୟ। ମୋ ବୟସ ପଇଁଚାଳିଶ ବର୍ଷ। ମୁଁ ପୁରୁଷ ଓ ବିବାହିତ। ମୋ ମାତୃଭାଷା ଓଡ଼ିଆ। ମୁଁ ପ୍ରାଥମିକ ଶିକ୍ଷା ସମାପ୍ତ କରିଛି। ମୁଁ ଓଡ଼ିଆ ପଢ଼ି ଓ ଲେଖି ପାରେ। ଗତ ବାର ମାସରେ ମୁଁ କାମ କରିଛି। ମୋର ଜନ୍ମ କଟକରେ ହୋଇଥିଲା।', 'ହଁ, ସବୁ ଉତ୍ତର ଠିକ୍ ଅଛି।'],
};
const qr = process.argv.includes('--qr');
const languages = process.argv.slice(2).filter(arg => arg !== '--qr') as Language[];
assert.ok(qr ? !languages.length : languages.length && languages.every(language => Object.hasOwn(cases, language)),
  'Pass --qr or one or more of en-IN, hi-IN, hi-IN-x-hinglish and od-IN.');
const app = await buildApp(':memory:');
await app.listen({ port, host: '127.0.0.1' });

async function waitFor<T>(check: () => T | Promise<T>, description: string) {
  const expires = Date.now() + 30_000;
  while (Date.now() < expires) {
    const result = await check();
    if (result) return result;
    await delay(200);
  }
  throw new Error('Timed out waiting for ' + description);
}
function pcm(wav: Buffer) {
  let offset = 12;
  while (offset + 8 < wav.length) {
    const size = wav.readUInt32LE(offset + 4);
    if (wav.toString('ascii', offset, offset + 4) === 'data') return wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + size % 2;
  }
  throw new Error('Missing PCM data');
}
async function signIn() {
  const login = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
  assert.equal(login.statusCode, 200);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const call = async (url: string, method: 'GET' | 'POST' | 'PATCH' = 'GET', payload?: object, useCookie = cookie) => {
    const response = await app.inject({ url, method, payload, headers: { cookie: useCookie } });
    assert.equal(response.statusCode, 200, response.json().error);
    return response.json();
  };
  const workspace = await call('/api/workspace');
  const household = (workspace.households as Household[]).find(h => h.code === 'HH-002')!;
  return { call, household };
}
async function parallelQr() {
  const { call, household } = await signIn();
  const rooms = await Promise.all(household.members.slice(0, 3).map(async member => {
    const { interview, token } = await call('/api/members/' + member.id + '/interviews', 'POST', { mode: 'qr', language: 'en-IN', proxy: false });
    const redeemed = await app.inject({ url: '/api/citizen/redeem', method: 'POST', payload: { token } });
    assert.equal(redeemed.statusCode, 200);
    assert.equal(redeemed.json().id, interview.id);
    const cookie = String(redeemed.headers['set-cookie']).split(';')[0];
    const base = '/api/citizen/' + interview.id;
    return { id: interview.id as string, room: new Room(), base, cookie };
  }));
  async function connect(item: typeof rooms[number]) {
    let subscribed = false;
    item.room.once(RoomEvent.TrackSubscribed, () => { subscribed = true; });
    const token = await call(item.base + '/token', 'POST', { consent: true, adult: true }, item.cookie);
    await item.room.connect(token.url, token.token, { autoSubscribe: true, dynacast: false });
    assert.equal(item.room.name, item.id);
    await waitFor(() => subscribed, 'QR interviewer audio');
  }
  try {
    const joined = await Promise.allSettled(rooms.map(async (item, index) => { await delay(index * 1500); await connect(item); }));
    for (const result of joined) if (result.status === 'rejected') throw result.reason;
    const [first, second, third] = rooms;
    const snapshot = async (item: typeof first): Promise<Interview> => (await call(item.base, 'GET', undefined, item.cookie)).interview;
    const times = await Promise.all(rooms.map(snapshot));
    assert.ok(times.every(interview => interview.active && interview.started));
    assert.ok(times[0].expires < times[1].expires && times[1].expires < times[2].expires);
    await call(second.base + '/end', 'POST', undefined, second.cookie);
    await waitFor(() => !second.room.isConnected, 'ended QR room to disconnect');
    assert.ok(first.room.isConnected && third.room.isConnected);
    await first.room.disconnect();
    first.room = new Room();
    await connect(first);
    assert.equal((await snapshot(first)).expires, times[0].expires);
    assert.equal((await snapshot(third)).expires, times[2].expires);
    console.log('Three QR calls joined separate rooms, ended independently, and kept their deadlines on reconnect.');
  } finally {
    await Promise.all(rooms.map(async item => {
      await item.room.disconnect();
      await call(item.base + '/end', 'POST', undefined, item.cookie);
    }));
  }
}
async function smoke(language: Language) {
  const { call, household } = await signIn();
  const member = household.members[0];
  const saved = async (): Promise<Member> => (await call('/api/households/' + household.id)).members[0];
  const startLanguage = language === 'hi-IN-x-hinglish' ? 'en-IN' : language;
  const { interview } = await call('/api/members/' + member.id + '/interviews', 'POST', { mode: 'live', language: startLanguage, proxy: false });
  const base = '/api/interviews/' + interview.id;
  const room = new Room();
  const source = new AudioSource(16000, 1, 180);
  let audio = false;
  let state = '';
  let prompt = '';
  let spokenLanguage = '';
  room.on(RoomEvent.TrackSubscribed, () => { audio = true; });
  room.on(RoomEvent.ParticipantAttributesChanged, (_attrs, participant) => {
    state = participant.attributes.interviewState || state;
    prompt = participant.attributes.prompt || prompt;
    spokenLanguage = participant.attributes.language || spokenLanguage;
  });
  try {
    const clips: Buffer[] = [];
    for (const text of cases[language]) clips.push(await synthesize(text, language, 'priya', 16000).then(pcm));
    const birthplaceReplies: Buffer[] = [];
    if (language === 'en-IN') {
      for (const text of ['I was born in a village.', 'I was born in Cuttack.']) birthplaceReplies.push(await synthesize(text, language, 'priya', 16000).then(pcm));
    }
    const languageRequest = startLanguage === language ? null : await synthesize(
      'Can we do the interview in Hinglish, a mix of Hindi and English, please?', startLanguage, 'priya', 16000,
    ).then(pcm);
    const token = await call(base + '/token', 'POST', { consent: true });
    await room.connect(token.url, token.token, { autoSubscribe: true, dynacast: false });
    await room.localParticipant!.publishTrack(LocalAudioTrack.createAudioTrack('test-mic', source),
      new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }));
    const push = async (data: Buffer) => {
      for (let pos = 0; pos < data.length; pos += 640) {
        const chunk = data.subarray(pos, pos + 640);
        const samples = new Int16Array(320);
        for (let i = 0; i < chunk.length / 2; i++) samples[i] = chunk.readInt16LE(i * 2);
        await source.captureFrame(new AudioFrame(samples, 16000, 1, 320));
      }
      for (let i = 0; i < 80; i++) await source.captureFrame(AudioFrame.create(16000, 1, 320));
      await source.waitForPlayout();
    };
    await waitFor(() => audio && state === 'speaking', language + ' greeting audio');
    await waitFor(() => state === 'listening', language + ' greeting to finish');
    console.log(language, 'greeting delivered');
    if (languageRequest) {
      await push(languageRequest);
      await waitFor(() => spokenLanguage === language && state === 'speaking', language + ' language switch');
      await waitFor(() => state === 'listening', language + ' switched greeting to finish');
      assert.equal((await saved()).interview?.language, language);
      console.log('Switched from English to Hinglish on request.');
    }
    await push(clips[0]);
    await waitFor(async () => (await saved()).interview?.status === 'interviewing', language + ' oral consent');
    assert.equal((await saved()).answers.fullName, undefined, 'Consent must leave the roster name unverified.');
    await delay(400);
    await waitFor(() => state === 'listening', language + ' first question');
    await push(clips[1]);
    if (birthplaceReplies.length) {
      await waitFor(() => state === 'listening' && prompt === 'What is your birthplace?', 'explicit birthplace question');
      await delay(400);
      await push(birthplaceReplies[0]);
      await waitFor(() => state === 'listening' && /name of the place where you were born/.test(prompt), 'request for the actual birthplace name').catch(async error => {
        const member = await saved();
        throw new Error(`${error.message}. Last agent state: ${state}. Last prompt: ${prompt}. Birthplace captured: ${Boolean(member.answers.birthplace)}.`);
      });
      assert.equal((await saved()).answers.birthplace, undefined);
      await delay(400);
      await push(birthplaceReplies[1]);
    }
    const first = await waitFor(async () => {
      const member = await saved();
      return capturedCount(member.answers) === fields.length ? member : undefined;
    }, language + ' all persisted answers').catch(async error => {
      throw new Error(error.message + '. Last answers: ' + JSON.stringify((await saved()).answers));
    });
    assert.equal(capturedCount(first.answers), fields.length, JSON.stringify(first.answers));
    assert.equal(first.answers.age?.value, 45);
    assert.ok(validators.fullName.safeParse(first.answers.fullName?.value).success);
    assert.equal(first.answers.motherTongue?.value, 'Odia');
    assert.equal(first.answers.literacy?.value, 'literate');
    assert.equal(first.answers.workedLastYear?.value, 'yes');
    assert.ok(validators.birthplace.safeParse(first.answers.birthplace?.value).success);
    await waitFor(() => state === 'listening' && prompt.length > 50, language + ' spoken summary');
    if (language === 'en-IN') {
      assert.match(prompt, /You are the head of the household/);
      assert.match(prompt, /born in Cuttack/i);
    }
    await delay(300);
    await push(clips[2]);
    await waitFor(async () => (await saved()).interview?.status === 'completed', language + ' completion');
    const draft = await saved();
    const edited = await call('/api/members/' + member.id, 'PATCH', { revision: draft.revision, answers: { age: { value: 46 } } });
    assert.equal(edited.answers.age.value, 46);
    const approved = await call('/api/members/' + member.id + '/approve', 'POST', { revision: edited.revision, reviewed: false });
    assert.equal(approved.approvalRevision, edited.revision);
    console.log(language, fields.length, 'collected, corrected and approved');
  } finally {
    await room.disconnect();
    await source.close();
    await call(base + '/end', 'POST');
  }
}
try {
  if (qr) await parallelQr();
  else {
    const results = await Promise.allSettled(languages.map(smoke));
    for (const [index, result] of results.entries()) if (result.status === 'rejected') {
      console.error(languages[index], result.reason instanceof Error ? result.reason.message : 'Test failed');
      process.exitCode = 1;
    }
  }
} finally {
  await app.close();
  await dispose();
}
