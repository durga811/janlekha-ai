import { fields } from '../shared/schema.ts';
import type { Field, Language } from '../shared/schema.ts';

const standardPrompts = {
  'en-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `Hi, I’m ${interviewer}. I’m here to collect a few household details for ${name}. Are you the adult authorized to answer for them, and can we begin?`
      : `Hi, I’m ${interviewer}. I’m here to collect a few household details. Am I speaking with ${name}, and is now a good time to begin?`,
    questions: ['What is your full name?', 'How are you related to the person listed as the head of your household?', 'How old are you in completed years?', 'How do you report your sex: male, female or transgender?', 'What is your marital status?', 'What is your mother tongue?', 'What was the last class or degree you completed?', 'Can you read and write in any language?', 'Did you do any work in the past twelve months?', 'What is your birthplace?'],
    fullName: (name: string, full: boolean, proxy: boolean) => proxy ? `What’s ${name}’s full name?` : full ? `I have you as ${name}. Is that your full name? If it needs a correction, tell me how I should record it.` : `${name}, could you tell me your full name?`,
    relationship: (name: string, proxy: boolean, subject: string) => proxy ? `How is ${subject} related to ${name}?` : `How are you related to ${name}?`,
    clarifySummary: (items: string) => `Could we clarify ${items}? You can tell me now or check with your enumerator. `,
    educationHelp: 'I mean the last class or degree you finished, like Class 10, Class 12, or a college degree. What did you finish?',
    switched: 'Of course, let’s continue in English. ',
    summary: 'Here’s what I captured. ', check: 'Is that correct?', retry: 'Could you say that again?',
    close: 'Thank you. The enumerator will review your answers.',
    end: 'I’ll stop here. Please speak with your enumerator.',
    conflict: 'I heard two different answers. ',
    values: {},
  },
  'hi-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `नमस्ते, मैं ${interviewer} हूँ। मुझे ${name} के लिए परिवार की कुछ जानकारी लेनी है। क्या आपको उनकी ओर से जवाब देने की अनुमति है और आपकी उम्र 18 साल या उससे ज़्यादा है? क्या हम शुरू करें?`
      : `नमस्ते, मैं ${interviewer} हूँ। मुझे परिवार की कुछ जानकारी लेनी है। क्या मेरी बात ${name} से हो रही है? क्या अभी शुरू कर सकते हैं?`,
    questions: ['आपका पूरा नाम क्या है?', 'परिवार के मुखिया से आपका क्या रिश्ता है?', 'आपकी पूरी उम्र कितने साल है?', 'आप अपना लिंग क्या बताते हैं: पुरुष, महिला या ट्रांसजेंडर?', 'आपकी वैवाहिक स्थिति क्या है?', 'आपकी मातृभाषा क्या है?', 'आपने आख़िरी कौन सी कक्षा या डिग्री पूरी की?', 'क्या आप किसी भी भाषा में पढ़ और लिख सकते हैं?', 'पिछले बारह महीनों में क्या आपने कोई काम किया?', 'आपका जन्म कहाँ हुआ?'],
    fullName: (name: string, full: boolean, proxy: boolean) => proxy ? `${name} का पूरा नाम क्या है?` : full ? `मेरे पास आपका नाम ${name} लिखा है। क्या यह आपका पूरा नाम है? अगर इसमें कुछ बदलना है, तो सही नाम बताइए।` : `${name}, क्या आप अपना पूरा नाम बता सकते हैं?`,
    relationship: (name: string, proxy: boolean, subject: string) => proxy ? `${subject} का ${name} से क्या रिश्ता है?` : `${name} से आपका क्या रिश्ता है?`,
    clarifySummary: (items: string) => `क्या हम ${items} के बारे में एक बार पक्का कर लें? आप अभी बता सकते हैं या अपने गणनाकर्मी से बाद में बात कर सकते हैं। `,
    educationHelp: 'मेरा मतलब आख़िरी कक्षा या डिग्री से है जो आपने पूरी की, जैसे दसवीं, बारहवीं या स्नातक। आपने कहाँ तक पढ़ाई पूरी की?',
    switched: 'ज़रूर, अब हम हिंदी में बात करेंगे। ',
    summary: 'मैंने ये जवाब दर्ज किए हैं। ', check: 'क्या ये सही हैं?', retry: 'कृपया फिर से कहेंगे?',
    close: 'धन्यवाद। गणनाकर्मी आपके जवाबों की समीक्षा करेंगे।',
    end: 'हम साक्षात्कार यहीं रोकते हैं। कृपया अपने गणनाकर्मी से बात करें।',
    conflict: 'मुझे दो अलग जवाब मिले। ',
    values: { head:'मुखिया', spouse:'पति या पत्नी', child:'संतान', parent:'माता या पिता', sibling:'भाई या बहन', other:'अन्य', male:'पुरुष', female:'महिला', transgender:'ट्रांसजेंडर', never_married:'अविवाहित', currently_married:'विवाहित', widowed:'विधवा या विधुर', divorced_separated:'तलाकशुदा या अलग', no_formal:'औपचारिक शिक्षा नहीं', primary:'प्राथमिक', secondary:'माध्यमिक', higher_secondary:'उच्च माध्यमिक', graduate:'स्नातक', postgraduate:'स्नातकोत्तर', literate:'पढ़ और लिख सकते हैं', not_literate:'पढ़ और लिख नहीं सकते', yes:'हाँ', no:'नहीं' },
  },
  'od-IN': {
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `ନମସ୍କାର, ମୁଁ ${interviewer}। ${name}ଙ୍କ ପାଇଁ ପରିବାର ବିଷୟରେ କିଛି ତଥ୍ୟ ନେବି। ଆପଣ ତାଙ୍କ ତରଫରୁ ଉତ୍ତର ଦେବାକୁ ଅନୁମତି ପାଇଥିବା ବୟସ୍କ ବ୍ୟକ୍ତି କି? ଆମେ ଆରମ୍ଭ କରିବା କି?`
      : `ନମସ୍କାର, ମୁଁ ${interviewer}। ପରିବାର ବିଷୟରେ କିଛି ତଥ୍ୟ ନେବି। ମୁଁ ${name}ଙ୍କ ସହ କଥା ହେଉଛି କି? ଆମେ ଏବେ ଆରମ୍ଭ କରିବା କି?`,
    questions: ['ଆପଣଙ୍କ ପୂରା ନାମ କଣ?', 'ପରିବାରର ମୁଖ୍ୟଙ୍କ ସହ ଆପଣଙ୍କ ସମ୍ପର୍କ କଣ?', 'ଆପଣଙ୍କ ବୟସ ପୂରା କେତେ ବର୍ଷ?', 'ଆପଣ ନିଜ ଲିଙ୍ଗ କଣ କହିବେ: ପୁରୁଷ, ମହିଳା କିମ୍ବା ଟ୍ରାନ୍ସଜେଣ୍ଡର?', 'ଆପଣଙ୍କ ବୈବାହିକ ସ୍ଥିତି କଣ?', 'ଆପଣଙ୍କ ମାତୃଭାଷା କଣ?', 'ଆପଣ କେଉଁ ଶ୍ରେଣୀ ବା ଡିଗ୍ରୀ ପର୍ଯ୍ୟନ୍ତ ପଢ଼ା ସାରିଛନ୍ତି?', 'ଆପଣ କୌଣସି ଭାଷାରେ ପଢ଼ି ଓ ଲେଖି ପାରନ୍ତି କି?', 'ଗତ ବାର ମାସରେ ଆପଣ କିଛି କାମ କରିଥିଲେ କି?', 'ଆପଣଙ୍କ ଜନ୍ମ କେଉଁଠି ହୋଇଥିଲା?'],
    fullName: (name: string, full: boolean, proxy: boolean) => proxy ? `${name}ଙ୍କ ପୂରା ନାମ କଣ?` : full ? `ମୋ ପାଖରେ ଆପଣଙ୍କ ନାମ ${name} ବୋଲି ଲେଖା ଅଛି। ଏହା ଆପଣଙ୍କ ପୂରା ନାମ କି? କିଛି ବଦଳାଇବାକୁ ଥିଲେ ଠିକ୍ ନାମ କହନ୍ତୁ।` : `${name}, ଆପଣ ନିଜ ପୂରା ନାମ କହିବେ କି?`,
    relationship: (name: string, proxy: boolean, subject: string) => proxy ? `${name}ଙ୍କ ସହ ${subject}ଙ୍କ ସମ୍ପର୍କ କଣ?` : `${name}ଙ୍କ ସହ ଆପଣଙ୍କ ସମ୍ପର୍କ କଣ?`,
    clarifySummary: (items: string) => `${items} ବିଷୟରେ ଆଉ ଥରେ କହିବେ କି? ଆପଣ ଏବେ କହିପାରିବେ, କିମ୍ବା ପରେ ଗଣନାକାରୀଙ୍କ ସହ କଥା ହୋଇପାରିବେ। `,
    educationHelp: 'ମାନେ ଆପଣ ଯେଉଁ ଶ୍ରେଣୀ ବା ଡିଗ୍ରୀ ପାସ୍ କରିଛନ୍ତି, ଯେମିତି ମାଟ୍ରିକ୍, ଯୁକ୍ତ ଦୁଇ ବା ସ୍ନାତକ। ଆପଣ କେତେ ପର୍ଯ୍ୟନ୍ତ ପଢ଼ା ସାରିଛନ୍ତି?',
    switched: 'ହଁ, ଆମେ ଏବେ ଓଡ଼ିଆରେ କଥା ହେବା। ',
    summary: 'ଆପଣଙ୍କ ଉତ୍ତରଗୁଡ଼ିକ ମୁଁ ଲେଖି ରଖିଛି। ', check: 'ଏହା ଠିକ୍ କି?', retry: 'ଦୟାକରି ପୁଣି ଥରେ କହିବେ କି?',
    close: 'ଧନ୍ୟବାଦ। ଗଣନାକାରୀ ଆପଣଙ୍କ ଉତ୍ତରଗୁଡ଼ିକ ଯାଞ୍ଚ କରିବେ।',
    end: 'ମୁଁ ଏଠାରେ ବନ୍ଦ କରୁଛି। ଦୟାକରି ଗଣନାକାରୀଙ୍କ ସହ କଥା ହୁଅନ୍ତୁ।',
    conflict: 'ମୁଁ ଦୁଇଟି ଭିନ୍ନ ଉତ୍ତର ଶୁଣିଲି। ',
    values: { head:'ମୁଖ୍ୟ', spouse:'ସ୍ୱାମୀ କିମ୍ବା ସ୍ତ୍ରୀ', child:'ସନ୍ତାନ', parent:'ବାପା କିମ୍ବା ମାଆ', sibling:'ଭାଇ କିମ୍ବା ଭଉଣୀ', other:'ଅନ୍ୟ', male:'ପୁରୁଷ', female:'ମହିଳା', transgender:'ଟ୍ରାନ୍ସଜେଣ୍ଡର', never_married:'ଅବିବାହିତ', currently_married:'ବିବାହିତ', widowed:'ବିଧବା କିମ୍ବା ବିପତ୍ନୀକ', divorced_separated:'ଛାଡ଼ପତ୍ର କିମ୍ବା ଅଲଗା', no_formal:'ଔପଚାରିକ ଶିକ୍ଷା ନାହିଁ', primary:'ପ୍ରାଥମିକ', secondary:'ମାଧ୍ୟମିକ', higher_secondary:'ଉଚ୍ଚ ମାଧ୍ୟମିକ', graduate:'ସ୍ନାତକ', postgraduate:'ସ୍ନାତକୋତ୍ତର', literate:'ପଢ଼ି ଓ ଲେଖି ପାରନ୍ତି', not_literate:'ପଢ଼ି ଓ ଲେଖି ପାରନ୍ତି ନାହିଁ', yes:'ହଁ', no:'ନାହିଁ' },
  },
};
export const prompts = {
  ...standardPrompts,
  'hi-IN-x-hinglish': {
    ...standardPrompts['hi-IN'],
    consent: (proxy: boolean, name: string, interviewer: string) => proxy
      ? `Hi, मैं ${interviewer} हूँ। मुझे ${name} के लिए कुछ household details लेनी हैं। क्या आप उनकी तरफ़ से जवाब देने वाले authorized adult हैं? शुरू करें?`
      : `Hi, मैं ${interviewer} हूँ। मुझे कुछ household details लेनी हैं। क्या मेरी बात ${name} से हो रही है? क्या अभी शुरू कर सकते हैं?`,
    questions: ['आपका full name क्या है?', 'परिवार के head से आपका क्या relation है?', 'आपकी age कितने पूरे साल है?', 'आप अपना sex क्या बताते हैं: male, female या transgender?', 'आपका marital status क्या है?', 'आपकी mother tongue क्या है?', 'आपने आख़िरी कौन सी class या degree complete की?', 'क्या आप किसी भी language में पढ़ और लिख सकते हैं?', 'पिछले बारह महीनों में क्या आपने कोई काम किया?', 'आपका जन्म कहाँ हुआ?'],
    fullName: (name: string, full: boolean, proxy: boolean) => proxy ? `${name} का full name क्या है?` : full ? `मेरे पास आपका नाम ${name} है। क्या यही आपका full name है? कोई correction हो तो बता दीजिए।` : `${name}, आप अपना full name बता सकते हैं?`,
    relationship: (name: string, proxy: boolean, subject: string) => proxy ? `${subject} का ${name} से क्या relation है?` : `${name} से आपका क्या relation है?`,
    clarifySummary: (items: string) => `क्या हम ${items} confirm कर लें? आप अभी बता सकते हैं या बाद में गणनाकर्मी के साथ check कर सकते हैं। `,
    educationHelp: 'मेरा मतलब आख़िरी class या degree से है, जैसे दसवीं, बारहवीं या graduation। आपने क्या complete किया?',
    switched: 'ज़रूर, अब हम Hinglish में बात करेंगे। ',
    summary: 'मैंने ये answers note किए हैं। ', check: 'क्या ये सही हैं?',
    close: 'Thank you। गणनाकर्मी आपके answers review करेंगे।',
    end: 'हम interview यहीं रोकते हैं। कृपया अपने गणनाकर्मी से बात करें।',
  },
};
export function questionFor(language: Language, field: Field, headName: string | null, proxy: boolean, subject: string) {
  const copy = prompts[language];
  if (field === 'fullName') return copy.fullName(subject, subject.trim().split(/\s+/).length > 1, proxy);
  if (field === 'relationship' && headName) return copy.relationship(headName, proxy, subject);
  if (field === 'birthplace' && proxy) return proxyBirthplace[language](subject);
  return copy.questions[fields.indexOf(field)];
}

const proxyBirthplace: Record<Language, (name: string) => string> = {
  'en-IN': name => `What is ${name}’s birthplace?`,
  'hi-IN': name => `${name} का जन्म कहाँ हुआ?`,
  'hi-IN-x-hinglish': name => `${name} का जन्म कहाँ हुआ?`,
  'od-IN': name => `${name}ଙ୍କ ଜନ୍ମ କେଉଁଠି ହୋଇଥିଲା?`,
};

const placeNameQuestion: Record<Language, string> = {
  'en-IN': 'What’s the name of the place where you were born?',
  'hi-IN': 'जिस जगह आपका जन्म हुआ, उसका नाम क्या है?',
  'hi-IN-x-hinglish': 'जहाँ आपका जन्म हुआ, उस जगह का नाम क्या है?',
  'od-IN': 'ଆପଣ ଯେଉଁଠାରେ ଜନ୍ମ ହୋଇଥିଲେ, ସେ ଜାଗାର ନାମ କଣ?',
};

const proxyPlaceName: Record<Language, string> = {
  'en-IN': 'What’s the name of the place where they were born?',
  'hi-IN': 'जहाँ उनका जन्म हुआ, उस जगह का नाम क्या है?',
  'hi-IN-x-hinglish': 'जहाँ उनका जन्म हुआ, उस जगह का नाम क्या है?',
  'od-IN': 'ସେ ଯେଉଁଠାରେ ଜନ୍ମ ହୋଇଥିଲେ, ସେ ଜାଗାର ନାମ କଣ?',
};

const extraHelp: Record<Language, Partial<Record<Field, string>>> = {
  'en-IN': {
    maritalStatus: 'Are you married now, never married, widowed, divorced, or separated?',
    workedLastYear: 'Any work counts, including helping on a family farm or in a family business. Did you do any work like that in the past year?',
  },
  'hi-IN': {
    maritalStatus: 'क्या आप अभी विवाहित हैं, कभी शादी नहीं हुई, जीवनसाथी का निधन हुआ है, या आप तलाकशुदा या अलग हैं?',
    workedLastYear: 'परिवार के खेत या कारोबार में मदद भी काम है। क्या आपने पिछले साल ऐसा कोई काम किया?',
  },
  'hi-IN-x-hinglish': {
    maritalStatus: 'क्या आप अभी married हैं, कभी शादी नहीं हुई, जीवनसाथी का निधन हुआ है, या आप divorced या अलग हैं?',
    workedLastYear: 'Family farm या business में मदद भी काम है। क्या आपने पिछले साल ऐसा कोई काम किया?',
  },
  'od-IN': {
    maritalStatus: 'ଆପଣ ଏବେ ବିବାହିତ, କେବେ ବିବାହ କରିନାହାନ୍ତି, ଜୀବନସାଥୀଙ୍କ ଦେହାନ୍ତ ହୋଇଛି, କିମ୍ବା ଛାଡ଼ପତ୍ର ହୋଇଛି ବା ଅଲଗା ରହୁଛନ୍ତି?',
    workedLastYear: 'ଘରର ଚାଷ ବା ବ୍ୟବସାୟରେ ସାହାଯ୍ୟ କରିଥିଲେ ତାହା ମଧ୍ୟ କାମ। ଗତ ବର୍ଷରେ ଆପଣ ସେପରି କିଛି କାମ କରିଥିଲେ କି?',
  },
};

export function clarificationFor(language: Language, field: Field, proxy: boolean) {
  if (field === 'birthplace') return (proxy ? proxyPlaceName : placeNameQuestion)[language];
  if (field === 'education') return prompts[language].educationHelp;
  return extraHelp[language][field];
}
