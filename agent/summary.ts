import { choices, displayValue, fields, labels, missingFields } from '../shared/schema.ts';
import type { Answers, Field, Language } from '../shared/schema.ts';
import { prompts } from './prompts.ts';

type Facts = Partial<Record<Field, string>>;
type Context = { proxy: boolean; subject: string; headName: string | null };

const proxySummary: Record<Language, (name: string) => string> = {
  'en-IN': name => `Here’s what I recorded for ${name}. `,
  'hi-IN': name => `मैंने ${name} के लिए ये जवाब दर्ज किए हैं। `,
  'hi-IN-x-hinglish': name => `मैंने ${name} के लिए ये answers note किए हैं। `,
  'od-IN': name => `ମୁଁ ${name}ଙ୍କ ପାଇଁ ଏହି ଉତ୍ତରଗୁଡ଼ିକ ଲେଖିଛି। `,
};

const tongues: Partial<Record<Language, Record<string, string>>> = {
  'hi-IN': { english: 'अंग्रेज़ी', hindi: 'हिंदी', odia: 'ओड़िया' },
  'hi-IN-x-hinglish': { english: 'English', hindi: 'हिंदी', odia: 'ओड़िया' },
  'od-IN': { english: 'ଇଂରାଜୀ', hindi: 'ହିନ୍ଦୀ', odia: 'ଓଡ଼ିଆ' },
};
const spokenLabels: Partial<Record<Language, readonly string[]>> = {
  'en-IN': ['the full name', 'the household relationship', 'the age', 'the sex', 'marital status', 'mother tongue', 'the last class completed', 'reading and writing', 'work in the past year', 'the birthplace'],
  'hi-IN': ['पूरा नाम', 'परिवार में रिश्ता', 'उम्र', 'लिंग', 'वैवाहिक स्थिति', 'मातृभाषा', 'पढ़ाई', 'पढ़ना और लिखना', 'पिछले साल का काम', 'जन्मस्थान'],
  'hi-IN-x-hinglish': ['full name', 'परिवार में relation', 'age', 'sex', 'marital status', 'mother tongue', 'पढ़ाई', 'पढ़ना और लिखना', 'पिछले साल का काम', 'birthplace'],
  'od-IN': ['ପୂରା ନାମ', 'ପରିବାରରେ ସମ୍ପର୍କ', 'ବୟସ', 'ଲିଙ୍ଗ', 'ବୈବାହିକ ସ୍ଥିତି', 'ମାତୃଭାଷା', 'ପଢ଼ା', 'ପଢ଼ିବା ଓ ଲେଖିବା', 'ଗତ ବର୍ଷର କାମ', 'ଜନ୍ମସ୍ଥାନ'],
};

const englishEducation: Record<string, string> = {
  no_formal: 'had no formal schooling', primary: 'completed primary school', secondary: 'completed secondary school',
  higher_secondary: 'completed higher secondary school', graduate: 'completed a college degree',
  postgraduate: 'completed postgraduate study', other: 'reported a different schooling level',
};

function englishSentences(facts: Facts, { proxy, headName }: Context) {
  const who = proxy ? 'They' : 'You';
  const whose = proxy ? 'their' : 'your';
  const motherTongueOwner = facts.birthplace ? whose : proxy ? 'Their' : 'Your';
  const relationship = facts.relationship === 'head' ? 'the head of the household' :
    facts.relationship && facts.relationship !== 'other' ?
      `${headName ? `${headName}’s` : 'the household head’s'} ${choices.relationship[facts.relationship as keyof typeof choices.relationship].toLowerCase()}` : null;
  const neverMarried = facts.maritalStatus === 'never_married';
  const marital = facts.maritalStatus === 'currently_married' ? 'married' :
    facts.maritalStatus === 'divorced_separated' ? 'divorced or separated' :
      facts.maritalStatus && !neverMarried ? displayValue('maritalStatus', facts.maritalStatus).toLowerCase() : '';
  const demographics = [facts.sex, marital].filter(Boolean).join(' and ');
  const origin = [
    facts.birthplace && `${who} were born in ${facts.birthplace}`,
    facts.motherTongue && `${motherTongueOwner} mother tongue is ${facts.motherTongue}`,
  ].filter(Boolean).join(', and ');
  const schooling = [facts.education && englishEducation[facts.education], facts.literacy && (facts.literacy === 'literate' ? 'can read and write' : 'cannot read and write')].filter(Boolean).join(' and ');
  const identity = !proxy && facts.fullName ? (facts.age ? `You’re ${facts.fullName}, ${facts.age} years old` :
    `Your full name is ${facts.fullName}`) : facts.age && `${who} are ${facts.age} years old`;
  return [identity,
    relationship ? `${who} are ${relationship}` : facts.relationship === 'other' &&
      `I recorded a different relationship to ${headName ?? 'the head of the household'}`,
    demographics && `${who} are ${demographics}`,
    neverMarried && `${who} have never been married`,
    origin,
    schooling && `${who} ${schooling}`,
    facts.workedLastYear && `${who} ${facts.workedLastYear === 'yes' ? 'worked' : 'did not work'} in the past year`,
  ];
}

function hindiSentences(facts: Facts, { proxy, headName }: Context, language: 'hi-IN' | 'hi-IN-x-hinglish') {
  const mixed = language === 'hi-IN-x-hinglish';
  const who = proxy ? 'वे' : 'आप';
  const whose = proxy ? 'उनका' : 'आपका';
  const ageOf = proxy ? 'उनकी' : 'आपकी';
  const values: Record<string, string> = prompts[language].values;
  const relationship = facts.relationship === 'head' ? `${who} इस परिवार के मुखिया हैं` :
    facts.relationship === 'other' ? `${headName ?? 'परिवार के मुखिया'} से रिश्ता अन्य के रूप में दर्ज है` :
      facts.relationship && `${who} ${headName ?? 'परिवार के मुखिया'} के ${values[facts.relationship]} हैं`;
  const identity = [!proxy && facts.fullName && `${whose} ${mixed ? 'full name' : 'पूरा नाम'} ${facts.fullName} है`,
    facts.age && `${ageOf} ${mixed ? 'age' : 'उम्र'} ${facts.age} साल है`].filter(Boolean).join(' और ');
  return [identity, relationship,
    facts.sex && `लिंग ${values[facts.sex]} दर्ज है`,
    facts.maritalStatus && `${who} ${values[facts.maritalStatus]} हैं`,
    facts.birthplace && `${whose} जन्म ${facts.birthplace} में हुआ था`,
    facts.motherTongue && `${ageOf} ${mixed ? 'mother tongue' : 'मातृभाषा'} ${facts.motherTongue} है`,
    facts.education && `पढ़ाई का स्तर ${values[facts.education]} है`,
    facts.literacy && `${who} ${values[facts.literacy]}`,
    facts.workedLastYear && `${proxy ? 'उन्होंने' : 'आपने'} पिछले साल ${facts.workedLastYear === 'yes' ? 'काम किया' : 'कोई काम नहीं किया'}`,
  ];
}

function odiaSentences(facts: Facts, { proxy, headName }: Context) {
  const who = proxy ? 'ସେ' : 'ଆପଣ';
  const whose = proxy ? 'ତାଙ୍କ' : 'ଆପଣଙ୍କ';
  const values: Record<string, string> = prompts['od-IN'].values;
  const relationship = facts.relationship === 'head' ? `${who} ଏହି ପରିବାରର ମୁଖ୍ୟ` :
    facts.relationship === 'other' ? `${headName ?? 'ପରିବାରର ମୁଖ୍ୟ'}ଙ୍କ ସହ ସମ୍ପର୍କ ଅନ୍ୟ ବୋଲି ଲେଖା ହୋଇଛି` :
      facts.relationship && `${who} ${headName ?? 'ପରିବାରର ମୁଖ୍ୟ'}ଙ୍କ ${values[facts.relationship]}`;
  const identity = [!proxy && facts.fullName && `${whose} ପୂରା ନାମ ${facts.fullName}`, facts.age && `${whose} ବୟସ ${facts.age} ବର୍ଷ`].filter(Boolean).join(' ଏବଂ ');
  return [identity, relationship,
    facts.sex && `ଲିଙ୍ଗ ${values[facts.sex]} ବୋଲି ଲେଖା ହୋଇଛି`,
    facts.maritalStatus && `${who} ${values[facts.maritalStatus]}`, facts.birthplace && `${whose} ଜନ୍ମ ${facts.birthplace}ରେ ହୋଇଥିଲା`,
    facts.motherTongue && `${whose} ମାତୃଭାଷା ${facts.motherTongue}`, facts.education && `ପଢ଼ାର ସ୍ତର ${values[facts.education]}`,
    facts.literacy && `${who} ${values[facts.literacy]}`,
    facts.workedLastYear && `${who} ଗତ ବର୍ଷ ${facts.workedLastYear === 'yes' ? 'କାମ କରିଥିଲେ' : 'କିଛି କାମ କରିନଥିଲେ'}`,
  ];
}

export function readBack(language: Language, answers: Answers, context: Context) {
  const copy = prompts[language];
  const missing = missingFields(answers);
  const facts: Facts = {};
  const toClarify: string[] = [];
  for (const [index, field] of fields.entries()) {
    const answer = answers[field];
    if (missing.includes(field) || answer?.disposition === 'unknown') toClarify.push(spokenLabels[language]?.[index] ?? labels[field]);
    else if (answer?.disposition === 'answer') {
      const value = String(answer.value);
      facts[field] = field === 'motherTongue' ? tongues[language]?.[value.toLowerCase()] ?? value : value;
    }
  }
  const sentences = language === 'en-IN' ? englishSentences(facts, context) :
    language === 'od-IN' ? odiaSentences(facts, context) : hindiSentences(facts, context, language);
  const fullStop = language === 'en-IN' ? '.' : '।';
  const known = sentences.filter(Boolean).join(`${fullStop} `);
  const summary = context.proxy ? proxySummary[language](facts.fullName ?? context.subject) : copy.summary;
  return (known || context.proxy && facts.fullName ? summary : '') + (known ? known + `${fullStop} ` : '') +
    (toClarify.length ? copy.clarifySummary(toClarify.join(', ')) : '') + copy.check;
}
