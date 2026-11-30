import { z } from 'zod';

export const demoSignIn = 'hack@janlekha.com';

export const fields = ['fullName', 'relationship', 'age', 'sex', 'maritalStatus', 'motherTongue', 'education', 'literacy', 'workedLastYear', 'birthplace'] as const;
export const fieldSchema = z.enum(fields);
export type Field = z.infer<typeof fieldSchema>;
export const labels: Record<Field, string> = {
  fullName: 'Full name', relationship: 'Relationship to head', age: 'Age in completed years', sex: 'Sex',
  maritalStatus: 'Marital status', motherTongue: 'Mother tongue', education: 'Highest education attained',
  literacy: 'Literacy', workedLastYear: 'Worked in the past year', birthplace: 'Birthplace',
};
export const choices = {
  relationship: { head: 'Self (head of household)', spouse: 'Spouse', child: 'Child', parent: 'Parent', sibling: 'Sibling', other: 'Other' },
  sex: { male: 'Male', female: 'Female', transgender: 'Transgender' },
  maritalStatus: { never_married: 'Never married', currently_married: 'Currently married', widowed: 'Widowed', divorced_separated: 'Divorced / separated' },
  education: { no_formal: 'No formal education', primary: 'Primary', secondary: 'Secondary', higher_secondary: 'Higher secondary', graduate: 'Graduate', postgraduate: 'Postgraduate', other: 'Other' },
  literacy: { literate: 'Can read and write', not_literate: 'Cannot read and write' },
  workedLastYear: { yes: 'Yes', no: 'No' },
};
const oneOf = (options: Record<string, string>) => z.string().refine(value => Object.hasOwn(options, value), 'Choose a listed option');
const englishText = (max: number) => z.string().trim().min(1).max(max).refine(
  value => /\p{Script=Latin}/u.test(value) && /^[\p{Script=Latin}\p{M}0-9 .,'’()/-]+$/u.test(value),
  'Write this answer using English letters.',
);
const barePlaceType = /^(?:(?:a|an|the|my|our|some|in)\s+)*(?:(?:small|big|little|local)\s+)?(?:village|town|city|district|state|country|place|rural area|urban area|gaon|ganv|gaaon|shahar|shehar|zila|gram|gama|desh)[.!?]?$/iu;
export const validators = {
  fullName: englishText(100), relationship: oneOf(choices.relationship),
  age: z.number().int().min(0).max(120), sex: oneOf(choices.sex), maritalStatus: oneOf(choices.maritalStatus),
  motherTongue: englishText(80), education: oneOf(choices.education), literacy: oneOf(choices.literacy),
  workedLastYear: oneOf(choices.workedLastYear), birthplace: englishText(100).refine(value => !barePlaceType.test(value), 'Enter the actual place name.'),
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
export const languageSchema = z.enum(['en-IN', 'hi-IN', 'hi-IN-x-hinglish', 'od-IN']);
export type Language = z.infer<typeof languageSchema>;
export const speechLanguage = (language: Language) => language === 'hi-IN-x-hinglish' ? 'hi-IN' : language;
export const voices = { shubh: 'Shubha', priya: 'Priya' };
export const voiceSchema = z.enum(['shubh', 'priya']);
export type Voice = z.infer<typeof voiceSchema>;
export const spokenNames: Record<Language, Record<Voice, string>> = {
  'en-IN': voices,
  'hi-IN': { shubh: 'शुभा', priya: 'प्रिया' },
  'hi-IN-x-hinglish': { shubh: 'शुभा', priya: 'प्रिया' },
  'od-IN': { shubh: 'ଶୁଭା', priya: 'ପ୍ରିୟା' },
};
export const languages: Record<Language, { name: string; label: string; consent: string; adult: string }> = {
  'en-IN': { name: 'English', label: 'English', consent: 'I agree to share my microphone audio and sample answers for this interview.', adult: 'I am 18 or older and this interview is for me.' },
  'hi-IN': { name: 'Hindi', label: 'हिंदी', consent: 'मैं इस बातचीत के लिए अपने माइक्रोफ़ोन की आवाज़ और नमूने के जवाब साझा करने के लिए सहमत हूँ।', adult: 'मेरी उम्र 18 वर्ष या अधिक है और यह साक्षात्कार मेरे लिए है।' },
  'hi-IN-x-hinglish': { name: 'Hinglish', label: 'Hinglish', consent: 'मैं इस interview के लिए अपना microphone audio और sample answers share करने के लिए सहमत हूँ।', adult: 'मैं 18 साल या उससे ज़्यादा उम्र का हूँ और यह interview मेरे लिए है।' },
  'od-IN': { name: 'Odia', label: 'ଓଡ଼ିଆ', consent: 'ଏହି ସାକ୍ଷାତକାର ପାଇଁ ମୋ ମାଇକ୍ରୋଫୋନ୍‌ର ଶବ୍ଦ ଏବଂ ନମୁନା ଉତ୍ତର ସେୟାର କରିବାକୁ ମୁଁ ସମ୍ମତ।', adult: 'ମୋ ବୟସ ୧୮ ବର୍ଷ ବା ତାଠାରୁ ଅଧିକ ଏବଂ ଏହି ସାକ୍ଷାତକାର ମୋ ପାଇଁ।' },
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
  status: InterviewStatus; inviteExpires: number; expires: number; active: boolean; proxy: boolean; started: boolean;
}
export interface Member {
  id: string; name: string; role: string; minor: boolean; revision: number; approvalRevision: number | null;
  answers: Answers; interview: Interview | null;
}
export interface Household {
  id: string; code: string; name: string; submittedAt: number | null; members: Member[];
}
export const missingFields = (answers: Answers) => fields.filter(field => {
  const answer = answers[field];
  return !answer || answer.state === 'conflict' || field === 'birthplace' && answer.disposition === 'answer' && !validators.birthplace.safeParse(answer.value).success;
});
export const capturedCount = (answers: Answers) => fields.length - missingFields(answers).length;
export const isApproved = (member: Member) => member.revision === member.approvalRevision && !missingFields(member.answers).length;
export const hasCollectedAnswers = (member: Member) => fields.some(field => member.answers[field] &&
  !(field === 'relationship' && member.role === 'Head' && member.answers.relationship?.value === 'head'));
export const unusualAge = (answer?: Answer) => typeof answer?.value === 'number' && answer.value >= 100;
export function displayValue(field: Field, value: string | number | null, disposition?: Answer['disposition']) {
  if (disposition === 'unknown') return 'Unknown';
  if (disposition === 'declined') return 'Declined';
  if (value === null) return 'Unanswered';
  if (Object.hasOwn(choices, field)) return (choices[field as keyof typeof choices] as Record<string, string>)[String(value)] ?? String(value);
  return String(value);
}
