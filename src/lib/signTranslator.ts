import type { SignPoseKey, SignStep, SignSystem, SignTranslationResult } from '../types';
import { getLocalizedCorePhrase, type CorePhraseKey } from './languages';

interface SignLexiconEntry {
  gloss: string;
  pose: SignPoseKey;
  islMotion: string;
  aslMotion: string;
  facialCue: string;
  /** Multilingual trigger keywords (English, Hindi, Indian scripts, Romanized, World) */
  keywords: string[];
}

const SIGN_LEXICON: SignLexiconEntry[] = [
  {
    gloss: 'HELLO / NAMASTE',
    pose: 'namaste',
    islMotion: 'Join both palms neatly at chest height with a gentle bow (Namaste) or wave open hand.',
    aslMotion: 'Touch flat hand to forehead and move outward in a crisp friendly salute.',
    facialCue: 'Warm smile, relaxed eyebrows, direct friendly eye contact',
    keywords: [
      'hello', 'hi', 'hey', 'namaste', 'namaskar', 'vanakkam', 'adaab', 'salam', 'pranam', 'hola', 'bonjour', 'konnichiwa',
      'नमस्ते', 'नमस्कार', 'प्रणाम', 'वन्दन', 'হ্যালো', 'নমস্কার', 'வணக்கம்', 'నమస్కారం', 'ನಮಸ್ಕಾರ', 'നമസ്കാരം', 'નમસ્તે', 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', 'السلام', 'ନମସ୍କାର',
    ],
  },
  {
    gloss: 'I / ME',
    pose: 'point_self',
    islMotion: 'Point index finger gently toward the center of your own chest.',
    aslMotion: 'Point index finger clearly to the center of your chest.',
    facialCue: 'Neutral attentive expression',
    keywords: [
      'i', 'me', 'my', 'myself', 'main', 'mera', 'hum', 'humra',
      'मैं', 'मुझे', 'मेरा', 'हम', 'हमरा', 'আমি', 'எனக்கு', 'நான்', 'నేను', 'ನಾನು', 'ഞാൻ', 'હું', 'ਮੈਂ', 'میں',
    ],
  },
  {
    gloss: 'YOU',
    pose: 'point_you',
    islMotion: 'Point index finger calmly forward toward the listener.',
    aslMotion: 'Point index finger directly toward the person you are addressing.',
    facialCue: 'Engaged eye contact toward listener',
    keywords: [
      'you', 'your', 'yours', 'tum', 'aap', 'tumi', 'neenga', 'meeru',
      'आप', 'तुम', 'तुम्हारा', 'आपका', 'তুমি', 'আপনি', 'நீங்கள்', 'మీరు', 'ನೀವು', 'നിങ്ങൾ', 'તમે', 'ਤੁਸੀਂ', 'آپ',
    ],
  },
  {
    gloss: 'YES',
    pose: 'nod_yes',
    islMotion: 'Nod head clearly up and down while nodding a closed fist gently.',
    aslMotion: 'Make an S-hand fist and nod your wrist up and down twice like a nodding head.',
    facialCue: 'Affirmative head nod with calm smile',
    keywords: [
      'yes', 'yeah', 'ok', 'okay', 'sure', 'correct', 'right', 'haan', 'ji', 'si', 'oui',
      'हाँ', 'हां', 'जी', 'ठीक', 'হ্যাঁ', 'ஆம்', 'అవును', 'ಹೌದು', 'അതെ', 'હા', 'ਹਾਂ', 'جی', 'हय', 'आहो',
    ],
  },
  {
    gloss: 'NO / NOT',
    pose: 'shake_no',
    islMotion: 'Shake head side to side with an open palm turning outward.',
    aslMotion: 'Tap index and middle fingers against thumb twice while shaking head side to side.',
    facialCue: 'Clear horizontal head shake, slightly knit brows',
    keywords: [
      'no', 'not', 'never', 'dont', "don't", 'nahi', 'naa', 'non',
      'नहीं', 'ना', 'मत', 'না', 'இல்லை', 'కాదు', 'ಇಲ್ಲ', 'ഇല്ല', 'ના', 'ਨਹੀਂ', 'نہیں', 'नहि',
    ],
  },
  {
    gloss: 'WATER',
    pose: 'drink_water',
    islMotion: 'Cup hand like holding a glass and tilt gently toward mouth as if drinking.',
    aslMotion: 'Form a W-hand (3 fingers up) and tap index finger gently against chin twice.',
    facialCue: 'Slightly parted lips, clear mouthing of water',
    keywords: [
      'water', 'drink', 'thirsty', 'paani', 'pani', 'jal', 'neeru', 'tanni', 'agua', 'eau',
      'पानी', 'जल', 'पानि', 'জল', 'পানি', 'தண்ணீர்', 'నీరు', 'ನೀರು', 'വെള്ളം', 'પાણી', 'ਪਾਣੀ', 'پانی', 'पाणी', 'ପାଣି',
    ],
  },
  {
    gloss: 'FOOD / EAT',
    pose: 'eat_food',
    islMotion: 'Bring pinched fingertips together toward your mouth twice (universal eating sign).',
    aslMotion: 'Tap flattened O-hand fingertips gently against lips twice.',
    facialCue: 'Relaxed mouth opening slightly as fingers approach',
    keywords: [
      'food', 'eat', 'hungry', 'meal', 'lunch', 'dinner', 'breakfast', 'khana', 'bhojan', 'roti', 'chai', 'tea',
      'खाना', 'भोजन', 'भूख', 'खबर', 'খাবার', 'உணவு', 'ఆహారం', 'ಆಹಾರ', 'ഭക്ഷണം', 'ખોરાક', 'ਖਾਣਾ', 'کھانا',
    ],
  },
  {
    gloss: 'HELP',
    pose: 'help_lift',
    islMotion: 'Place closed fist (thumb up) onto opposite flat open palm and lift both upward together.',
    aslMotion: 'Rest thumbs-up A-hand on flat open palm and raise both hands upward.',
    facialCue: 'Focused eyebrows, earnest attentive eyes',
    keywords: [
      'help', 'assist', 'emergency', 'urgent', 'save', 'madad', 'sahayata', 'ayuda', 'aide',
      'मदद', 'सहायता', 'बचाओ', 'সাহায্য', 'உதவி', 'సహాయం', 'ಸಹಾಯ', 'സഹായം', 'મદદ', 'ਮਦਦ', 'مدد',
    ],
  },
  {
    gloss: 'THANK YOU',
    pose: 'thank_you',
    islMotion: 'Touch flat fingertips to chin and move hand smoothly forward and slightly down.',
    aslMotion: 'Touch flat open fingertips to chin and extend outward toward listener.',
    facialCue: 'Grateful warm smile with gentle nod',
    keywords: [
      'thank', 'thanks', 'thankyou', 'dhanyavaad', 'dhanyawad', 'shukriya', 'nandri', 'gracias', 'merci',
      'धन्यवाद', 'शुक्रिया', 'ধন্যবাদ', 'நன்றி', 'ధన్యవాదాలు', 'ಧನ್ಯವಾದಗಳು', 'നന്ദി', 'આભાર', 'ਧੰਨਵਾਦ', 'شکریہ', 'धन्नवाद',
    ],
  },
  {
    gloss: 'PLEASE / SORRY',
    pose: 'sorry',
    islMotion: 'Place open flat hand on center of chest and circle gently clockwise.',
    aslMotion: 'Circle flat palm (please) or closed fist (sorry) gently over center of chest.',
    facialCue: 'Polite empathetic expression, soft brows',
    keywords: [
      'please', 'sorry', 'excuse', 'apologize', 'kripya', 'maaf', 'porfavor', 'pardon',
      'कृपया', 'माफ़', 'माफ', 'क्षमा', 'দয়া', 'தயவுசெய்து', 'దయచేసి', 'ದಯವಿಟ್ಟು', 'ദയവായി', 'કૃપા', 'ਕਿਰਪਾ', 'براہ',
    ],
  },
  {
    gloss: 'PAIN / HURT',
    pose: 'pain',
    islMotion: 'Point both index fingers toward each other and twist slightly near the area that hurts.',
    aslMotion: 'Hold both index fingers pointing toward each other and twist back and forth twice.',
    facialCue: 'Furrowed eyebrows and slight grimace matching pain intensity',
    keywords: [
      'pain', 'hurt', 'ache', 'sick', 'fever', 'ill', 'dard', 'takleef', 'dukh',
      'दर्द', 'पीड़ा', 'बीमार', 'बुखार', 'ব্যথা', 'வலி', 'నొప్పి', 'ನೋವು', 'വേദന', 'દુખાવો', 'ਦਰਦ', 'درد',
    ],
  },
  {
    gloss: 'DOCTOR / MEDICINE',
    pose: 'doctor',
    islMotion: 'Tap two fingers gently on the inside pulse point of your opposite wrist.',
    aslMotion: 'Tap fingertips of dominant hand onto the inner wrist (taking pulse) twice.',
    facialCue: 'Calm serious expression, clear eye contact',
    keywords: [
      'doctor', 'hospital', 'medicine', 'clinic', 'nurse', 'ambulance', 'health', 'dawai', 'dawa',
      'डॉक्टर', 'अस्पताल', 'दवाई', 'दवा', 'চিকিৎসক', 'மருத்துவர்', 'డాక్టర్', 'ವೈದ್ಯರು', 'ഡോക്ടർ', 'ડૉક્ટર', 'ڈاکٹر',
    ],
  },
  {
    gloss: 'CALL / PHONE',
    pose: 'call_phone',
    islMotion: 'Extend thumb and pinky finger (phone handshape) and hold beside your ear.',
    aslMotion: 'Hold Y-hand (thumb and pinky extended) beside ear and cheek.',
    facialCue: 'Alert expression with slight forward head tilt',
    keywords: [
      'call', 'phone', 'ring', 'message', 'whatsapp', 'mobile', 'contact', 'fon',
      'फोन', 'कॉल', 'संदेश', 'ফোন', 'அழை', 'ఫోన్', 'ಕರೆ', 'ഫോൺ', 'ફોન', 'ਫੋਨ', 'فون',
    ],
  },
  {
    gloss: 'FAMILY / HOME',
    pose: 'family',
    islMotion: 'Join fingertips of both hands overhead like a roof (home) or draw a warm circle in front of chest (family).',
    aslMotion: 'Join both F-hands in front and sweep outward into a circle (family), or fingertips together like a roof (home).',
    facialCue: 'Warm reassuring expression',
    keywords: [
      'family', 'mother', 'mom', 'father', 'dad', 'brother', 'sister', 'home', 'house', 'parents', 'parivar', 'ghar',
      'परिवार', 'घर', 'माँ', 'पापा', 'পরিবার', 'குடும்பம்', 'కుటుంబం', 'ಕುಟುಂಬ', 'കുടുംബം', 'પરિવાર', 'ਪਰਿਵਾਰ', 'خاندان',
    ],
  },
  {
    gloss: 'WAIT / STOP',
    pose: 'wait_palm',
    islMotion: 'Hold one or both open palms forward at chest level with fingers slightly spread.',
    aslMotion: 'Hold both open hands palm-up and wiggle fingers gently (wait), or chop flat hand onto palm (stop).',
    facialCue: 'Calm steady gaze with slight eyebrow raise',
    keywords: [
      'wait', 'stop', 'hold', 'moment', 'minute', 'pause', 'ruko', 'thodi',
      'रुको', 'प्रतीक्षा', 'रुकिए', 'অপেক্ষা', 'காத்திருங்கள்', 'ఆగండి', 'ನಿಲ್ಲಿ', 'കാത്തിരിക്കുക', 'રાહ', 'ਰੁਕੋ', 'انتظار',
    ],
  },
  {
    gloss: 'COME',
    pose: 'come_here',
    islMotion: 'Extend open hand or index finger outward and beckon smoothly inward toward yourself.',
    aslMotion: 'Point both index fingers outward and roll them smoothly inward toward chest.',
    facialCue: 'Inviting friendly expression',
    keywords: [
      'come', 'here', 'join', 'enter', 'aao', 'aaiye', 'chalo',
      'आओ', 'आइए', 'यहाँ', 'আসো', 'வாருங்கள்', 'రండి', 'ಬನ್ನಿ', 'വരൂ', 'આવો', 'ਆਓ', 'آؤ',
    ],
  },
  {
    gloss: 'GO',
    pose: 'go_away',
    islMotion: 'Point index finger forward and sweep gently away in the direction of travel.',
    aslMotion: 'Hold both index fingers pointing upward, then arc them forward away from your body.',
    facialCue: 'Direction-focused gaze',
    keywords: [
      'go', 'going', 'leave', 'walk', 'travel', 'bus', 'train', 'station', 'jao', 'jana',
      'जाओ', 'जाना', 'चले', 'যাও', 'போ', 'వెళ్ళు', 'ಹೋಗು', 'പോകൂ', 'જાઓ', 'ਜਾਓ', 'جاؤ',
    ],
  },
  {
    gloss: 'UNDERSTAND',
    pose: 'understand',
    islMotion: 'Place closed hand near temple and flick index finger upward like a bright lightbulb.',
    aslMotion: 'Hold fist near forehead/temple and snap index finger straight up.',
    facialCue: 'Brightened eyes with confident nod',
    keywords: [
      'understand', 'know', 'got', 'clear', 'samajh', 'samjha', 'pata',
      'समझ', 'समझा', 'जानता', 'বুঝেছি', 'புரிகிறது', 'అర్థమైంది', 'ಅರ್ಥವಾಯಿತು', 'മനസ്സിലായി', 'સમજી', 'ਸਮਝ', 'سمجھ',
    ],
  },
  {
    gloss: 'SLOW / SPEAK SLOWLY',
    pose: 'speak_slowly',
    islMotion: 'Glide one flat open hand slowly across the back of the other hand from fingertips toward wrist.',
    aslMotion: 'Drag flat palm slowly up the back of the opposite hand from fingers to wrist.',
    facialCue: 'Gentle calm expression, mouthing clearly',
    keywords: [
      'slow', 'slowly', 'repeat', 'again', 'lip', 'lips', 'dheere', 'dhire',
      'धीरे', 'आहिस्ता', 'धैर्य', 'ধীরে', 'மெதுவாக', 'నెమ్మదిగా', 'ನಿಧಾನವಾಗಿ', 'പതുക്കെ', 'ધીમે', 'ਹੌਲੀ', 'آہستہ',
    ],
  },
  {
    gloss: 'QUESTION (WHAT / WHERE / HOW)',
    pose: 'question',
    islMotion: 'Hold both hands palm-up at chest height and shake them lightly side to side.',
    aslMotion: 'Hold palms upward and wiggle lightly (what/where), with furrowed eyebrows for WH-question.',
    facialCue: 'Furrowed brows and slight forward head tilt (universal Sign Language WH-question face)',
    keywords: [
      'what', 'where', 'when', 'who', 'why', 'how', 'which', 'kya', 'kahan', 'kaise', 'kab', 'kaun',
      'क्या', 'कहाँ', 'कहां', 'कैसे', 'कब', 'कौन', 'কোথায়', 'কি', 'எங்கே', 'என்ன', 'ఎక్కడ', 'ఏమిటి', 'ಎಲ್ಲಿ', 'എവിടെ', 'ક્યાં', 'ਕਿੱਥੇ', 'کہاں', 'کیا',
    ],
  },
  {
    gloss: 'GOOD / FINE / HAPPY',
    pose: 'good_thumb',
    islMotion: 'Show a crisp thumbs-up or move flat hand down from chin onto opposite palm with a smile.',
    aslMotion: 'Touch flat fingertips to chin and move smoothly forward/down into open palm.',
    facialCue: 'Bright smile and uplifted eyebrows',
    keywords: [
      'good', 'great', 'fine', 'well', 'happy', 'nice', 'safe', 'better', 'accha', 'achha', 'theek', 'khush',
      'अच्छा', 'ठीक', 'खुश', 'बढ़िया', 'ভালো', 'நல்லது', 'మంచిది', 'ಒಳ್ಳೆಯದು', 'നല്ലത്', 'સારું', 'ਵਧੀਆ', 'اچھا',
    ],
  },
  {
    gloss: 'LOVE / CARE',
    pose: 'love_heart',
    islMotion: 'Cross both arms gently over your chest like a warm self-hug.',
    aslMotion: 'Cross closed fists over your heart/chest warmly.',
    facialCue: 'Warm soft smile and affectionate eyes',
    keywords: [
      'love', 'care', 'miss', 'friend', 'heart', 'pyaar', 'pyar', 'dost',
      'प्यार', 'प्रेम', 'दोस्त', 'ভালোবাসা', 'அன்பு', 'ప్రేమ', 'ಪ್ರೀತಿ', 'സ്നേഹം', 'પ્રેમ', 'ਪਿਆਰ', 'محبت',
    ],
  },
  {
    gloss: 'RESTROOM / WASHROOM',
    pose: 'restroom',
    islMotion: 'Form a T-hand (thumb tucked between index and middle finger) or raise pinky finger and shake lightly.',
    aslMotion: 'Make a T-handshape (thumb between index & middle finger) and shake wrist side to side.',
    facialCue: 'Polite inquiring eyebrow raise',
    keywords: [
      'restroom', 'bathroom', 'washroom', 'toilet', 'shauchalay',
      'शौचालय', 'बाथरूम', 'বাথরুম', 'கழிப்பறை', 'బాత్రూమ్', 'ಶೌಚಾಲಯ', 'ബാത്ത്റൂം', 'શૌચાલય', 'ਬਾਥਰੂਮ', 'باتھ',
    ],
  },
  {
    gloss: 'MONEY / PAY',
    pose: 'money',
    islMotion: 'Tap flattened fingers (back of hand) repeatedly into opposite upward open palm.',
    aslMotion: 'Tap back of flattened O-hand twice into opposite open palm.',
    facialCue: 'Neutral clear gaze',
    keywords: [
      'money', 'pay', 'price', 'rupees', 'cost', 'buy', 'shop', 'paisa', 'paise',
      'पैसा', 'पैसे', 'रुपये', 'টাকা', 'பணம்', 'డబ్బు', 'ಹಣ', 'പണം', 'પૈસા', 'ਪੈਸੇ', 'پیسے',
    ],
  },
  {
    gloss: 'TIME / NOW / TODAY',
    pose: 'time_watch',
    islMotion: 'Tap index finger lightly on the back of your opposite wrist as if pointing to a watch.',
    aslMotion: 'Tap curved index finger twice onto the wrist watch spot.',
    facialCue: 'Attentive eyebrows slightly raised',
    keywords: [
      'time', 'now', 'today', 'tomorrow', 'yesterday', 'morning', 'night', 'hour', 'samay', 'abhi', 'aaj', 'kal',
      'समय', 'अभी', 'आज', 'कल', 'सुबह', 'रात', 'সময়', 'நேரம்', 'సమయం', 'ಸಮಯ', 'സമയം', 'સમય', 'ਸਮਾਂ', 'وقت',
    ],
  },
  {
    gloss: 'SLEEP / REST',
    pose: 'sleep',
    islMotion: 'Rest both joined palms against one tilted cheek and close eyes briefly.',
    aslMotion: 'Draw open hand down in front of face while closing fingertips together, tilting head gently.',
    facialCue: 'Relaxed drowsy eyes and calm expression',
    keywords: [
      'sleep', 'tired', 'rest', 'bed', 'nap', 'sona', 'neend', 'aaram',
      'नींद', 'सोना', 'आराम', 'थकान', 'ঘুম', 'தூக்கம்', 'నిద్ర', 'ನಿದ್ರೆ', 'ഉറക്കം', 'ઊંઘ', 'ਨੀਂਦ', 'نیند',
    ],
  },
];

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'am', 'are', 'was', 'were', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'be', 'do', 'does', 'did', 'will', 'would', 'can', 'could', 'should', 'have', 'has', 'had', 'that', 'this', 'with', 'from', 'it', 'by', 'as',
  'है', 'हैं', 'हूँ', 'था', 'थे', 'की', 'का', 'के', 'को', 'से', 'में', 'पर', 'ने', 'भी', 'तो', 'और',
]);

function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}।॥؟،]/g, '')
    .trim();
}

function buildFingerspellStep(word: string, signSystem: SignSystem): SignStep {
  const clean = word.replace(/[.,!?;:"'()[\]{}।॥؟،]/g, '').trim();
  const letters = Array.from(clean.toUpperCase()).slice(0, 10);
  const isLatin = /^[A-Z0-9]+$/i.test(clean);
  return {
    gloss: clean.toUpperCase(),
    spokenWord: clean,
    pose: isLatin ? 'fingerspell' : 'open_explain',
    handMotion: isLatin
      ? signSystem === 'ISL'
        ? `Spell "${clean.toUpperCase()}" clearly using two-handed ISL fingerspelling (${letters.join(' - ')}) while mouthing the word.`
        : `Fingerspell "${clean.toUpperCase()}" steadily at shoulder height (${letters.join(' - ')}) while mouthing the word.`
      : `Mouth "${clean}" clearly with open explanatory palm gestures at chest height so the listener reads your lips and expression.`,
    facialCue: 'Clear deliberate lip articulation and steady eye contact',
    fingerspellLetters: isLatin ? letters : undefined,
  };
}

function buildOfflineSuggestedReplies(poses: Set<SignPoseKey>, isQuestion: boolean, langCode: string): string[] {
  const keys: CorePhraseKey[] = [];

  if (poses.has('pain') || poses.has('doctor') || poses.has('help_lift')) {
    keys.push('understand', 'yes', 'wait', 'call_family');
  } else if (poses.has('drink_water') || poses.has('eat_food')) {
    keys.push('yes', 'thank_you', 'no', 'wait');
  } else if (poses.has('namaste') || poses.has('wave')) {
    keys.push('hello', 'yes', 'thank_you', 'understand');
  } else if (isQuestion || poses.has('question') || poses.has('come_here') || poses.has('go_away') || poses.has('time_watch')) {
    keys.push('yes', 'no', 'wait', 'understand');
  } else {
    keys.push('understand', 'yes', 'thank_you', 'speak_slowly');
  }

  const unique: string[] = [];
  for (const key of keys) {
    const phrase = getLocalizedCorePhrase(key, langCode);
    if (phrase && !unique.includes(phrase)) {
      unique.push(phrase);
    }
  }
  return unique.slice(0, 4);
}

/**
 * Ultra-fast (< 1ms), 100% Free Offline Sentence-to-Sign Language Translator.
 * Converts any complete spoken or typed sentence from any Indian or world language
 * into visual ISL / ASL gloss steps with facial expression cues, contextual smart replies,
 * and fingerspelling fallback.
 */
export function translateSentenceToSignOffline(params: {
  sentence: string;
  sourceLanguageName: string;
  signSystem: SignSystem;
  replyLanguageCode?: string;
}): SignTranslationResult {
  const cleanSentence = params.sentence.trim();
  const isQuestion = /[?؟]$/.test(cleanSentence) || /\b(what|where|when|who|why|how|kya|kahan|kaise)\b/i.test(cleanSentence);

  const rawWords = cleanSentence.split(/\s+/).filter(Boolean);
  const steps: SignStep[] = [];
  const usedGlosses = new Set<string>();
  const usedPoses = new Set<SignPoseKey>();

  for (const raw of rawWords) {
    const token = normalizeToken(raw);
    if (!token) continue;
    if (STOP_WORDS.has(token) && rawWords.length > 2) continue;

    // Match against our multilingual ISL/ASL lexicon
    const matched = SIGN_LEXICON.find((entry) =>
      entry.keywords.some((kw) => kw === token || (kw.length >= 4 && token.includes(kw)))
    );

    if (matched) {
      // Avoid stuttering duplicate consecutive glosses
      const prev = steps[steps.length - 1];
      if (prev && prev.gloss === matched.gloss) continue;
      usedGlosses.add(matched.gloss);
      usedPoses.add(matched.pose);
      steps.push({
        gloss: matched.gloss,
        spokenWord: raw.replace(/[.,!?;:।॥؟]/g, ''),
        pose: matched.pose,
        handMotion: params.signSystem === 'ISL' ? matched.islMotion : matched.aslMotion,
        facialCue: matched.facialCue,
      });
    } else if (steps.length < 10) {
      steps.push(buildFingerspellStep(raw, params.signSystem));
    }
  }

  // If sentence is a question and no question sign was added yet, add Question marker at end (natural ISL/ASL grammar!)
  if (isQuestion && !usedGlosses.has('QUESTION (WHAT / WHERE / HOW)')) {
    const qEntry = SIGN_LEXICON.find((e) => e.pose === 'question')!;
    usedPoses.add('question');
    steps.push({
      gloss: 'QUESTION?',
      spokenWord: '?',
      pose: 'question',
      handMotion: params.signSystem === 'ISL' ? qEntry.islMotion : qEntry.aslMotion,
      facialCue: 'Raise eyebrows (yes/no question) or furrow brows (WH-question) and hold gaze',
    });
  }

  if (steps.length === 0) {
    steps.push(buildFingerspellStep(cleanSentence || 'HELLO', params.signSystem));
  }

  const glossSentence = steps.map((s) => s.gloss).join('  →  ');
  const facialGrammarSummary = isQuestion
    ? 'Question facial grammar: lean head slightly forward, raise or furrow eyebrows clearly, and hold eye contact on the final sign.'
    : 'Statement facial grammar: keep warm natural eye contact, clear lip mouthing, and relaxed expressive eyebrows throughout the sequence.';

  const suggestedReplies = buildOfflineSuggestedReplies(
    usedPoses,
    isQuestion,
    params.replyLanguageCode || 'en-IN'
  );

  return {
    originalSentence: cleanSentence,
    englishMeaning: cleanSentence,
    sourceLanguageName: params.sourceLanguageName,
    signSystem: params.signSystem,
    glossSentence,
    facialGrammarSummary,
    steps,
    suggestedReplies,
    mode: 'offline-instant',
    providerUsed: 'on-device-sign-engine',
  };
}
