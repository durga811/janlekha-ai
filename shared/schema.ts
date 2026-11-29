import { z } from 'zod';

export const fields = ['fullName', 'relationship', 'age', 'sex', 'maritalStatus', 'motherTongue', 'education'] as const;
export const fieldSchema = z.enum(fields);
export type Field = z.infer<typeof fieldSchema>;
export const labels: Record<Field, string> = {
  fullName: 'Full name', relationship: 'Relationship to head', age: 'Age in completed years', sex: 'Sex',
  maritalStatus: 'Marital status', motherTongue: 'Mother tongue', education: 'Highest education attained',
};
export const choices = {
  relationship: { head: 'Head', spouse: 'Spouse', child: 'Child', parent: 'Parent', sibling: 'Sibling', other: 'Other' },
  sex: { male: 'Male', female: 'Female', transgender: 'Transgender' },
  maritalStatus: { never_married: 'Never married', currently_married: 'Currently married', widowed: 'Widowed', divorced_separated: 'Divorced / separated' },
  education: { no_formal: 'No formal education', primary: 'Primary', secondary: 'Secondary', higher_secondary: 'Higher secondary', graduate: 'Graduate', postgraduate: 'Postgraduate', other: 'Other' },
};
const oneOf = (options: Record<string, string>) => z.string().refine(value => Object.hasOwn(options, value), 'Choose a listed option');
export const validators = {
  fullName: z.string().trim().min(1).max(100), relationship: oneOf(choices.relationship),
  age: z.number().int().min(0).max(120), sex: oneOf(choices.sex), maritalStatus: oneOf(choices.maritalStatus),
  motherTongue: z.string().trim().min(1).max(80), education: oneOf(choices.education),
};
export const unavailable = ['unknown', 'declined'] as const;
export const answerValue = z.union([z.string().max(100), z.number()]);
export const proposal = z.strictObject({
  field: fieldSchema, value: answerValue.nullable(), disposition: z.enum(['answer', ...unavailable]),
  evidence: z.string().trim().min(1).max(350),
});
export type Proposal = z.infer<typeof proposal>;
export const patchValue = z.strictObject({
  value: answerValue.nullable(), disposition: z.enum(['answer', ...unavailable]).optional(),
});
export const manualInput = z.strictObject({
  revision: z.number().int().nonnegative(), answers: z.partialRecord(fieldSchema, patchValue),
});
export const languageSchema = z.enum(['en-IN', 'hi-IN', 'od-IN']);
export type Language = z.infer<typeof languageSchema>;
export const voices = { shubh: 'Subha', priya: 'Priya' };
export const voiceSchema = z.enum(['shubh', 'priya']);
export type Voice = z.infer<typeof voiceSchema>;
export const spokenNames: Record<Language, Record<Voice, string>> = {
  'en-IN': voices,
  'hi-IN': { shubh: 'सुभा', priya: 'प्रिया' },
  'od-IN': { shubh: 'ସୁଭା', priya: 'ପ୍ରିୟା' },
};
export const languages: Record<Language, { name: string; label: string; sample: (name: string) => string; consent: string; adult: string }> = {
  'en-IN': { name: 'English', label: 'English', sample: name => `Hi, I’m ${name}. Thanks for taking a moment to talk with me.`, consent: 'I agree to share fictional answers and microphone audio with LiveKit, Sarvam and Gemini for this interview.', adult: 'I am 18 or older and this interview is for me.' },
  'hi-IN': { name: 'Hindi', label: 'हिंदी', sample: name => `नमस्ते, मैं ${name} हूँ। बात करने के लिए समय निकालने का धन्यवाद।`, consent: 'मैं इस साक्षात्कार के लिए काल्पनिक जवाब और माइक्रोफ़ोन ऑडियो LiveKit, Sarvam और Gemini के साथ साझा करने के लिए सहमत हूँ।', adult: 'मेरी उम्र 18 वर्ष या अधिक है और यह साक्षात्कार मेरे लिए है।' },
  'od-IN': { name: 'Odia', label: 'ଓଡ଼ିଆ', sample: name => `ନମସ୍କାର, ମୁଁ ${name}। କଥା ହେବାକୁ ସମୟ ଦେଇଥିବାରୁ ଧନ୍ୟବାଦ।`, consent: 'ଏହି ସାକ୍ଷାତକାର ପାଇଁ କାଳ୍ପନିକ ଉତ୍ତର ଓ ମାଇକ୍ରୋଫୋନ୍ ଅଡିଓ LiveKit, Sarvam ଏବଂ Gemini ସହ ବାଣ୍ଟିବାକୁ ମୁଁ ସମ୍ମତ।', adult: 'ମୋ ବୟସ ୧୮ ବର୍ଷ ବା ତାଠାରୁ ଅଧିକ ଏବଂ ଏହି ସାକ୍ଷାତକାର ମୋ ପାଇଁ।' },
};
export type Source = 'manual' | 'live' | 'qr' | 'recorded';
export type Answer = {
  value: string | number | null;
  disposition: 'answer' | 'unknown' | 'declined';
  state: 'proposed' | 'confirmed' | 'conflict';
  source: Source;
  alternative?: Pick<Proposal, 'value' | 'disposition'>;
};
export type Answers = Partial<Record<Field, Answer>>;
export const recordingLimitSeconds = 15 * 60;
export const recordedTranscriptLimit = 100_000;
export type RecordingPreview = { transcript: string; answers: Proposal[]; revision: number; extractionError?: string };
export type RecordingProgress = { status: 'idle' | 'pending' } | { status: 'ready'; preview: RecordingPreview };
export type InterviewStatus = 'invited' | 'connected' | 'interviewing' | 'processing' | 'awaiting_apply' | 'disconnected' | 'completed' | 'incomplete' | 'expired' | 'revoked' | 'error';
export interface Interview {
  id: string; mode: Exclude<Source, 'manual'>; language: Language; voice: Voice;
  status: InterviewStatus; inviteExpires: number; expires: number; active: boolean; proxy: boolean;
}
export interface Member {
  id: string; name: string; role: string; minor: boolean; revision: number; approvalRevision: number | null;
  answers: Answers; interview: Interview | null;
}
export interface Household {
  id: string; code: string; name: string; submittedAt: number | null; members: Member[];
}
export const missingFields = (answers: Answers) => fields.filter(field => !answers[field] || answers[field]?.state === 'conflict');
export const capturedCount = (answers: Answers) => fields.length - missingFields(answers).length;
export const isApproved = (member: Member) => member.revision === member.approvalRevision;
export const unusualAge = (answer?: Answer) => typeof answer?.value === 'number' && answer.value >= 100;
export function displayValue(field: Field, value: string | number | null, disposition?: Answer['disposition']) {
  if (disposition === 'unknown') return 'Unknown';
  if (disposition === 'declined') return 'Declined';
  if (value === null) return 'Unanswered';
  if (Object.hasOwn(choices, field)) return (choices[field as keyof typeof choices] as Record<string, string>)[String(value)] ?? String(value);
  return String(value);
}
