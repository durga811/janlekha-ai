import { z } from 'zod';
import { recordedTranscriptLimit, speechLanguage } from '../shared/schema.ts';
import type { Language } from '../shared/schema.ts';
import { sarvam } from './providers.ts';
import { AppError, requireThat } from './store.ts';

const batchPath = '/speech-to-text/job/v1';
const signedLinks = z.record(z.string(), z.object({
  file_url: z.url({ protocol: /^https$/ }),
}));
const jobStatus = z.object({
  job_state: z.enum(['Accepted', 'Pending', 'Running', 'Completed', 'PartiallyCompleted', 'Failed']),
  job_details: z.array(z.object({
    outputs: z.array(z.object({ file_name: z.string() })).nullish(),
  })).nullish(),
});
const transcriptFile = z.object({
  transcript: z.string().nullish(),
  diarized_transcript: z.object({
    entries: z.array(z.object({ speaker_id: z.string(), transcript: z.string() })),
  }).nullish(),
});

function valid<T>(schema: z.ZodType<T>, response: unknown): T {
  const parsed = schema.safeParse(response);
  requireThat(parsed.success, 502, 'Could not read the recording result. Try again.');
  return parsed.data;
}

async function storage(url: string, upload?: { audio: Blob; azure: boolean }) {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(45_000),
      ...(upload ? {
        method: 'PUT', body: upload.audio,
        headers: { 'Content-Type': upload.audio.type, ...(upload.azure ? { 'x-ms-blob-type': 'BlockBlob' } : {}) },
      } : {}),
    });
    if (!response.ok) throw new Error();
    return upload ? undefined : await response.json() as unknown;
  } catch {
    throw new AppError(502, 'The recording could not be transferred. Try again.');
  }
}

export async function startRecordingJob(audio: Blob, filename: string, language: Language) {
  const job = valid(z.object({ job_id: z.string() }), await sarvam(batchPath, JSON.stringify({
    job_parameters: { model: 'saaras:v4', mode: language === 'hi-IN-x-hinglish' ? 'codemix' : 'transcribe',
      language_code: speechLanguage(language), with_diarization: true, num_speakers: 2 },
  })));
  const upload = valid(z.object({ upload_urls: signedLinks, storage_container_type: z.string() }),
    await sarvam(batchPath + '/upload-files', JSON.stringify({ job_id: job.job_id, files: [filename] })));
  const url = upload.upload_urls[filename]?.file_url;
  requireThat(url, 502, 'Could not start the recording upload. Try again.');
  await storage(url, { audio, azure: upload.storage_container_type.startsWith('Azure') });
  await sarvam(batchPath + '/' + encodeURIComponent(job.job_id) + '/start', '{}');
  return job.job_id;
}

export async function recordingStatus(jobId: string) {
  return valid(jobStatus, await sarvam(batchPath + '/' + encodeURIComponent(jobId) + '/status'));
}

export async function downloadRecordingTranscript(jobId: string, output: string) {
  const download = valid(z.object({ download_urls: signedLinks }),
    await sarvam(batchPath + '/download-files', JSON.stringify({ job_id: jobId, files: [output] })));
  const url = download.download_urls[output]?.file_url;
  requireThat(url, 502, 'Could not retrieve the transcript. Try again.');
  const data = valid(transcriptFile, await storage(url));
  const entries = data.diarized_transcript?.entries;
  const transcript = (entries?.length
    ? entries.map(line => `Speaker ${line.speaker_id}: ${line.transcript}`).join('\n')
    : data.transcript ?? '').trim();
  requireThat(transcript, 422, 'No clear speech was detected. Try another recording.');
  requireThat(transcript.length <= recordedTranscriptLimit, 422, 'The transcript is too long to process. Try a shorter recording.');
  return transcript;
}
