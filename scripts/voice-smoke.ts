import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { AudioFrame, AudioSource, LocalAudioTrack, Room, RoomEvent, TrackPublishOptions, TrackSource, dispose } from '@livekit/rtc-node';
import { buildApp } from '../server/app.ts';
import { port } from '../server/config.ts';
import { synthesize } from '../server/providers.ts';
import { capturedCount } from '../shared/schema.ts';
import type { Household, Language, Member } from '../shared/schema.ts';

const cases = {
  'en-IN': ['Yes, that is me and you have my consent.', 'My full name is Suresh Das. I am the head of my household. I am 45 years old. I am male. I am married. My mother tongue is Odia. I completed primary school.', 'Yes, all of those answers are correct.'],
  'hi-IN': ['जी हाँ, मैं ही सुरेश दास हूँ और मैं साक्षात्कार के लिए सहमत हूँ।', 'मेरा पूरा नाम सुरेश दास है। मैं परिवार का मुखिया हूँ। मेरी उम्र पैंतालीस साल है। मैं पुरुष हूँ और विवाहित हूँ। मेरी मातृभाषा ओड़िया है। मेरी शिक्षा प्राथमिक स्तर तक हुई है।', 'जी हाँ, सभी जवाब सही हैं।'],
  'od-IN': ['ହଁ, ମୁଁ ସୁରେଶ ଦାସ। ଆପଣ ପଚାରିପାରିବେ। ମୁଁ ରାଜି ଅଛି।', 'ମୋର ପୂରା ନାମ ସୁରେଶ ଦାସ। ମୁଁ ଘରର ମୁଖ୍ୟ। ମୋ ବୟସ ପଇଁଚାଳିଶ ବର୍ଷ। ମୁଁ ପୁରୁଷ ଓ ବିବାହିତ। ମୋ ମାତୃଭାଷା ଓଡ଼ିଆ। ମୁଁ ପ୍ରାଥମିକ ଶିକ୍ଷା ସମାପ୍ତ କରିଛି।', 'ହଁ, ସବୁ ଉତ୍ତର ଠିକ୍ ଅଛି।'],
};
const languages = process.argv.slice(2) as Language[];
assert.ok(languages.length && languages.every(language => cases[language]), 'Pass en-IN, hi-IN or od-IN.');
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
async function smoke(language: Language) {
  const login = await app.inject({ method: 'POST', url: '/api/login', payload: { email: 'hack@janlekha.com', password: 'hack@janlekha.com' } });
  assert.equal(login.statusCode, 200);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const call = async (url: string, method: 'GET' | 'POST' | 'PATCH' = 'GET', payload?: object) => {
    const response = await app.inject({ url, method, payload, headers: { cookie } });
    assert.equal(response.statusCode, 200, response.json().error);
    return response.json();
  };
  const workspace = await call('/api/workspace');
  const household = (workspace.households as Household[]).find(h => h.code === 'HH-002')!;
  const member = household.members[0];
  const saved = async (): Promise<Member> => (await call('/api/households/' + household.id)).members[0];
  const { interview } = await call('/api/members/' + member.id + '/interviews', 'POST', { mode: 'live', language, voice: 'shubh', proxy: false });
  const base = '/api/interviews/' + interview.id;
  const room = new Room();
  const source = new AudioSource(16000, 1, 180);
  let audio = false;
  let state = '';
  let prompt = '';
  room.on(RoomEvent.TrackSubscribed, () => { audio = true; });
  room.on(RoomEvent.ParticipantAttributesChanged, (_attrs, participant) => {
    state = participant.attributes.interviewState || state;
    prompt = participant.attributes.prompt || prompt;
  });
  const clips = await Promise.all(cases[language].map(text => synthesize(text, language, 'priya', 16000).then(pcm)));
  try {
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
    await push(clips[0]);
    await waitFor(async () => (await saved()).interview?.status === 'interviewing', language + ' oral consent');
    await delay(400);
    await waitFor(() => state === 'listening', language + ' first question');
    await push(clips[1]);
    const first = await waitFor(async () => {
      const member = await saved();
      return capturedCount(member.answers) === 7 ? member : undefined;
    }, language + ' seven persisted answers').catch(async error => {
      throw new Error(error.message + '. Last answers: ' + JSON.stringify((await saved()).answers));
    });
    assert.equal(capturedCount(first.answers), 7, JSON.stringify(first.answers));
    assert.equal(first.answers.age?.value, 45);
    await waitFor(() => state === 'listening' && prompt.length > 50, language + ' spoken summary');
    await delay(300);
    await push(clips[2]);
    await waitFor(async () => (await saved()).interview?.status === 'completed', language + ' completion');
    const draft = await saved();
    const edited = await call('/api/members/' + member.id, 'PATCH', { revision: draft.revision, answers: { age: { value: 46 } } });
    assert.equal(edited.answers.age.value, 46);
    const approved = await call('/api/members/' + member.id + '/approve', 'POST', { revision: edited.revision, reviewed: false });
    assert.equal(approved.approvalRevision, edited.revision);
    console.log(language, '7 collected, corrected and approved');
  } finally {
    await room.disconnect();
    await source.close();
    await call(base + '/end', 'POST');
  }
}
try {
  const results = await Promise.allSettled(languages.map(smoke));
  for (const [index, result] of results.entries()) if (result.status === 'rejected') {
    console.error(languages[index], result.reason instanceof Error ? result.reason.message : 'Test failed');
    process.exitCode = 1;
  }
} finally {
  await app.close();
  await dispose();
}
