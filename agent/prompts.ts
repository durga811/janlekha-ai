import { displayValue, fields } from '../shared/schema.ts';
import type { Answers, Field, Language } from '../shared/schema.ts';

export const prompts = {
  'en-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `Hi, I’m ${interviewer}. Are you the adult authorized to answer for ${name}? Is it okay to start the practice interview?`
      : `Hi, I’m ${interviewer}. Is this practice interview for ${name}? Is now a good time to start?`,
    questions: ['What is your full name?', 'How are you related to the person listed as the head of your household?', 'How old are you in completed years?', 'How do you report your sex: male, female or transgender?', 'What is your marital status?', 'What is your mother tongue?', 'What was the last class or degree you completed? For example, Class 10, Class 12, or a college degree.'],
    relationship: (name: string, head: boolean, proxy: boolean, subject: string) => head
      ? proxy ? `Is ${subject} the head of the household?` : `Are you ${name}, the head of the household?`
      : proxy ? `How is ${subject} related to ${name}?` : `How are you related to ${name}?`,
    educationHelp: 'I mean the last class or degree you finished. Did you finish Class 10, also called matriculation, Class 12, or a college degree? It’s fine to say you finished a different class or did not attend school.',
    switched: 'Of course, let’s continue in English. ',
    summary: 'Here’s what I captured. ', check: 'Is that correct?', retry: 'Could you say that again?',
    close: 'Thank you. The enumerator will review your answers.',
    end: 'I’ll stop here. Please speak with your enumerator.',
    conflict: 'I heard two different answers. ', unavailable: ['Unknown', 'Declined'],
    values: {},
  },
  'hi-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `नमस्ते, मैं ${interviewer} हूँ। क्या आप ${name} की ओर से जवाब देने वाले अधिकृत वयस्क हैं? क्या हम अभ्यास के सवाल शुरू करें?`
      : `नमस्ते, मैं ${interviewer} हूँ। क्या यह अभ्यास का साक्षात्कार ${name} के लिए है? क्या हम शुरू करें?`,
    questions: ['आपका पूरा नाम क्या है?', 'परिवार के मुखिया से आपका क्या रिश्ता है?', 'आपकी पूरी उम्र कितने साल है?', 'आप अपना लिंग क्या बताते हैं: पुरुष, महिला या ट्रांसजेंडर?', 'आपकी वैवाहिक स्थिति क्या है?', 'आपकी मातृभाषा क्या है?', 'आपने कौन सी आख़िरी कक्षा या डिग्री पूरी की? जैसे दसवीं, बारहवीं या स्नातक।'],
    relationship: (name: string, head: boolean, proxy: boolean, subject: string) => head
      ? proxy ? `क्या ${subject} परिवार के मुखिया हैं?` : `क्या आप ${name} हैं, और इस परिवार के मुखिया हैं?`
      : proxy ? `${subject} का ${name} से क्या रिश्ता है?` : `${name} से आपका क्या रिश्ता है?`,
    educationHelp: 'मेरा मतलब आख़िरी कक्षा या डिग्री से है जो आपने पूरी की। क्या आपने दसवीं यानी मैट्रिक, बारहवीं, या स्नातक पूरा किया? अगर कोई और कक्षा पूरी की या स्कूल नहीं गए, तो वह भी बता सकते हैं।',
    switched: 'ज़रूर, अब हम हिंदी में बात करेंगे। ',
    summary: 'मैंने ये जवाब दर्ज किए हैं। ', check: 'क्या ये सही हैं?', retry: 'कृपया फिर से कहेंगे?',
    close: 'धन्यवाद। गणनाकर्मी आपके जवाबों की समीक्षा करेंगे।',
    end: 'मैं साक्षात्कार यहीं रोक रही हूँ। कृपया अपने गणनाकर्मी से बात करें।',
    conflict: 'मुझे दो अलग जवाब मिले। ', unavailable: ['पता नहीं', 'जवाब नहीं देना चाहते'],
    values: { head:'मुखिया', spouse:'पति या पत्नी', child:'संतान', parent:'माता या पिता', sibling:'भाई या बहन', other:'अन्य', male:'पुरुष', female:'महिला', transgender:'ट्रांसजेंडर', never_married:'अविवाहित', currently_married:'विवाहित', widowed:'विधवा या विधुर', divorced_separated:'तलाकशुदा या अलग', no_formal:'औपचारिक शिक्षा नहीं', primary:'प्राथमिक', secondary:'माध्यमिक', higher_secondary:'उच्च माध्यमिक', graduate:'स्नातक', postgraduate:'स्नातकोत्तर' },
  },
  'od-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `ନମସ୍କାର, ମୁଁ ${interviewer}। ଆପଣ ${name}ଙ୍କ ପାଇଁ ଉତ୍ତର ଦେବାକୁ ଅନୁମତି ପାଇଥିବା ବୟସ୍କ ବ୍ୟକ୍ତି କି? ଆମେ ଅଭ୍ୟାସ ସାକ୍ଷାତକାର ଆରମ୍ଭ କରିବା କି?`
      : `ନମସ୍କାର, ମୁଁ ${interviewer}। ଏହି ଅଭ୍ୟାସ ସାକ୍ଷାତକାର ${name}ଙ୍କ ପାଇଁ କି? ଆମେ ଆରମ୍ଭ କରିବା କି?`,
    questions: ['ଆପଣଙ୍କ ପୂରା ନାମ କଣ?', 'ପରିବାରର ମୁଖ୍ୟଙ୍କ ସହ ଆପଣଙ୍କ ସମ୍ପର୍କ କଣ?', 'ଆପଣଙ୍କ ବୟସ ପୂରା କେତେ ବର୍ଷ?', 'ଆପଣ ନିଜ ଲିଙ୍ଗ କଣ କହିବେ: ପୁରୁଷ, ମହିଳା କିମ୍ବା ଟ୍ରାନ୍ସଜେଣ୍ଡର?', 'ଆପଣଙ୍କ ବୈବାହିକ ସ୍ଥିତି କଣ?', 'ଆପଣଙ୍କ ମାତୃଭାଷା କଣ?', 'ଆପଣ କେଉଁ ଶ୍ରେଣୀ ବା ଡିଗ୍ରୀ ପର୍ଯ୍ୟନ୍ତ ପଢ଼ା ସାରିଛନ୍ତି? ଯେମିତି ମାଟ୍ରିକ୍, ଯୁକ୍ତ ଦୁଇ ବା ସ୍ନାତକ।'],
    relationship: (name: string, head: boolean, proxy: boolean, subject: string) => head
      ? proxy ? `କଣ ${subject} ଏହି ପରିବାରର ମୁଖ୍ୟ?` : `ଆପଣ ${name} କି? ଆପଣ ଏହି ପରିବାରର ମୁଖ୍ୟ କି?`
      : proxy ? `${name}ଙ୍କ ସହ ${subject}ଙ୍କ ସମ୍ପର୍କ କଣ?` : `${name}ଙ୍କ ସହ ଆପଣଙ୍କ ସମ୍ପର୍କ କଣ?`,
    educationHelp: 'ଆପଣ ଯେଉଁ ଶ୍ରେଣୀ ବା ଡିଗ୍ରୀ ପାସ୍ କରିଛନ୍ତି, ସେଇଟା କହନ୍ତୁ। ମାଟ୍ରିକ୍ ମାନେ ଦଶମ ଶ୍ରେଣୀ, ଯୁକ୍ତ ଦୁଇ ମାନେ ଦ୍ୱାଦଶ, କିମ୍ବା ଆପଣ ସ୍ନାତକ ପାସ୍ କରିଥାଇପାରନ୍ତି। ଅନ୍ୟ କୌଣସି ଶ୍ରେଣୀ ପାସ୍ କରିଥିଲେ ବା ସ୍କୁଲ ଯାଇ ନଥିଲେ, ତାହା କହିପାରିବେ।',
    switched: 'ହଁ, ଆମେ ଏବେ ଓଡ଼ିଆରେ କଥା ହେବା। ',
    summary: 'ଆପଣଙ୍କ ଉତ୍ତରଗୁଡ଼ିକ ମୁଁ ଲେଖି ରଖିଛି। ', check: 'ଏହା ଠିକ୍ କି?', retry: 'ଦୟାକରି ପୁଣି ଥରେ କହିବେ କି?',
    close: 'ଧନ୍ୟବାଦ। ଗଣନାକାରୀ ଆପଣଙ୍କ ଉତ୍ତରଗୁଡ଼ିକ ଯାଞ୍ଚ କରିବେ।',
    end: 'ମୁଁ ଏଠାରେ ବନ୍ଦ କରୁଛି। ଦୟାକରି ଗଣନାକାରୀଙ୍କ ସହ କଥା ହୁଅନ୍ତୁ।',
    conflict: 'ମୁଁ ଦୁଇଟି ଭିନ୍ନ ଉତ୍ତର ଶୁଣିଲି। ', unavailable: ['ଜଣା ନାହିଁ', 'ଉତ୍ତର ଦେବାକୁ ଚାହାଁନ୍ତି ନାହିଁ'],
    values: { head:'ମୁଖ୍ୟ', spouse:'ସ୍ୱାମୀ କିମ୍ବା ସ୍ତ୍ରୀ', child:'ସନ୍ତାନ', parent:'ବାପା କିମ୍ବା ମାଆ', sibling:'ଭାଇ କିମ୍ବା ଭଉଣୀ', other:'ଅନ୍ୟ', male:'ପୁରୁଷ', female:'ମହିଳା', transgender:'ଟ୍ରାନ୍ସଜେଣ୍ଡର', never_married:'ଅବିବାହିତ', currently_married:'ବିବାହିତ', widowed:'ବିଧବା କିମ୍ବା ବିପତ୍ନୀକ', divorced_separated:'ଛାଡ଼ପତ୍ର କିମ୍ବା ଅଲଗା', no_formal:'ଔପଚାରିକ ଶିକ୍ଷା ନାହିଁ', primary:'ପ୍ରାଥମିକ', secondary:'ମାଧ୍ୟମିକ', higher_secondary:'ଉଚ୍ଚ ମାଧ୍ୟମିକ', graduate:'ସ୍ନାତକ', postgraduate:'ସ୍ନାତକୋତ୍ତର' },
  },
};
export function questionFor(language: Language, field: Field, headName: string | null, isHead: boolean, proxy: boolean, subject: string) {
  const copy = prompts[language];
  return field === 'relationship' && headName
    ? copy.relationship(headName, isHead, proxy, subject)
    : copy.questions[fields.indexOf(field)];
}
export function readBack(language: Language, answers: Answers) {
  const copy = prompts[language];
  const values: Record<string, string> = copy.values;
  return copy.summary + fields.map(field => {
    const a = answers[field]!;
    if (a.disposition !== 'answer') return copy.unavailable[a.disposition === 'unknown' ? 0 : 1];
    return values[String(a.value)] ?? displayValue(field, a.value, a.disposition);
  }).join(', ') + '. ' + copy.check;
}
