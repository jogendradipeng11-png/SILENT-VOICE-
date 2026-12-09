import type { SignPoseKey, SignStep, SignSystem, SignTranslationResult } from '../types';
import {
  getLocalizedCorePhrase,
  matchOfflineCorePhraseAcrossLanguages,
  type CorePhraseKey,
} from './languages';

interface SignLexiconEntry {
  gloss: string;
  pose: SignPoseKey;
  islMotion: string;
  aslMotion: string;
  facialCue: string;
  handshapeLabel: string;
  aslHandshapeLabel?: string;
  locationLabel: string;
  palmOrientation: string;
  isWhWord?: boolean;
  /** Multilingual trigger keywords (English, Hindi, Indian scripts, Romanized, World) */
  keywords: string[];
}

/**
 * HandSpeak-trained 5-Parameter (Handshape, Location, Movement, Palm Orientation, NMS)
 * Multilingual Sign Language Lexicon for ISL & ASL.
 */
const SIGN_LEXICON: SignLexiconEntry[] = [
  {
    gloss: 'HELLO',
    pose: 'hello_salute',
    islMotion: 'Join both palms warmly at chest height (Namaste) or salute outward with a flat hand.',
    aslMotion: 'Touch flat B-hand fingertips to forehead/temple and sweep smoothly outward in a crisp salute (HandSpeak ASL).',
    facialCue: 'Warm smile, relaxed eyebrows, direct friendly eye contact',
    handshapeLabel: 'Flat B-Hand / Namaste',
    aslHandshapeLabel: 'Flat B-Hand',
    locationLabel: 'Forehead / Temple',
    palmOrientation: 'Palm outward',
    keywords: [
      'hello', 'hi', 'hey', 'namaste', 'namaskar', 'vanakkam', 'adaab', 'salam', 'pranam', 'hola', 'bonjour', 'konnichiwa', 'hallo', 'ciao', 'merhaba', 'habari', 'halo', 'ola', 'olá', 'johar', 'khurumjari', 'juley', 'khammaghani',
      'नमस्ते', 'नमस्कार', 'प्रणाम', 'वन्दन', 'जोहार', 'खम्मा', 'হ্যালো', 'নমস্কার', 'নমস্কাৰ', 'வணக்கம்', 'నమస్కారం', 'ನಮಸ್ಕಾರ', 'നമസ്കാരം', 'નમસ્તે', 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', 'السلام', 'مرحباً', '你好', 'こんにちは', '안녕하세요', 'здравствуйте', 'ନମସ୍କାର', 'ᱡᱚᱦᱟᱨ',
    ],
  },
  {
    gloss: 'I / ME',
    pose: 'point_self',
    islMotion: 'Point 1-hand index finger gently toward the center of your own chest.',
    aslMotion: 'Point 1-hand index finger cleanly to the center of your chest.',
    facialCue: 'Neutral attentive expression',
    handshapeLabel: '1-Hand (Index Point)',
    locationLabel: 'Center Chest',
    palmOrientation: 'Palm inward',
    keywords: [
      'i', 'me', 'my', 'myself', 'main', 'mera', 'hum', 'humra', 'mhanje', 'mi', 'mu', 'yo', 'je', 'ich', 'eu', 'saya', 'mimi',
      'मैं', 'मुझे', 'मेरा', 'हम', 'हमरा', 'मी', 'म', 'मइ', 'আমি', 'মই', 'எனக்கு', 'நான்', 'నేను', 'ನಾನು', 'ഞാൻ', 'હું', 'ਮੈਂ', 'میں', 'ମୁଁ', '我', '私', '나', 'أنا', 'я',
    ],
  },
  {
    gloss: 'YOU / YOUR',
    pose: 'point_you',
    islMotion: 'Point 1-hand index finger calmly forward toward the listener.',
    aslMotion: 'Point 1-hand index finger directly toward the person you are addressing.',
    facialCue: 'Engaged eye contact toward listener',
    handshapeLabel: '1-Hand (Index Point)',
    locationLabel: 'Neutral Space (Forward)',
    palmOrientation: 'Palm sideways / inward',
    keywords: [
      'you', 'your', 'yours', 'tum', 'aap', 'tumi', 'neenga', 'meeru', 'apuni', 'tu', 'tú', 'vous', 'du', 'você', 'anda', 'wewe',
      'आप', 'तुम', 'तुम्हारा', 'आपका', 'तुम्ही', 'तपाईं', 'तुहार', 'রাউর', 'তুমি', 'আপনি', 'আপুনি', 'நீங்கள்', 'మీరు', 'ನೀವು', 'നിങ്ങൾ', 'તમે', 'ਤੁਸੀਂ', 'آپ', 'ଆପଣ', 'ତୁମେ', '你', 'あなた', '당신', 'أنت', 'вы',
    ],
  },
  {
    gloss: 'WHERE?',
    pose: 'where_wag',
    islMotion: 'Hold 1-hand index finger upright and wag briskly side-to-side with furrowed WH eyebrows.',
    aslMotion: 'Hold upright 1-hand index finger in neutral space and wag side-to-side (HandSpeak WH-Question).',
    facialCue: 'Furrowed eyebrows, slight forward head tilt (HandSpeak WH-question NMS)',
    handshapeLabel: '1-Hand (Index Up)',
    locationLabel: 'Neutral Signing Space',
    palmOrientation: 'Palm outward',
    isWhWord: true,
    keywords: [
      'where', 'kahan', 'kaha', 'kidhar', 'kuthe', 'keunthi', 'kot', 'donde', 'dónde', 'où', 'wo', 'onde', 'nerede', 'dimana', 'wapi',
      'कहाँ', 'कहां', 'किधर', 'कुठे', 'कहाँवा', 'कतय', 'कते', 'কোথায়', 'কত', 'எங்கே', 'ఎక్కడ', 'ಎಲ್ಲಿ', 'എവിടെ', 'ક્યાં', 'ਕਿੱਥੇ', 'کہاں', 'କେଉଁଠି', '哪里', 'どこ', '어디', 'أين', 'где',
    ],
  },
  {
    gloss: 'WHAT?',
    pose: 'what_palms',
    islMotion: 'Hold both open 5-hands palms-up in front of chest and shake gently side to side.',
    aslMotion: 'Hold both slightly curved 5-hands palms-up and shake lightly side to side with furrowed brows (HandSpeak).',
    facialCue: 'Furrowed eyebrows, slight head tilt forward (WH-question NMS)',
    handshapeLabel: 'Open 5-Hands (Both)',
    locationLabel: 'Neutral Space (Chest Level)',
    palmOrientation: 'Palms upward',
    isWhWord: true,
    keywords: [
      'what', 'kya', 'ka', 'kay', 'kana', 'ki', 'que', 'qué', 'quoi', 'was', 'apa', 'ne', 'nini',
      'क्या', 'का', 'काय', 'के', 'की', 'কি', 'என்ன', 'ఏమిటి', 'ಏನು', 'എന്ത്', 'શું', 'ਕੀ', 'کیا', 'କଣ', '什么', '何', '무엇', 'ماذا', 'что',
    ],
  },
  {
    gloss: 'WHO?',
    pose: 'who_chin',
    islMotion: 'Place thumb on chin with L-hand and bend index finger twice near mouth.',
    aslMotion: 'Rest thumb tip on chin and bend index finger twice in front of lips with furrowed brows (HandSpeak).',
    facialCue: 'Furrowed eyebrows, slightly pursed lips (WH-question NMS)',
    handshapeLabel: 'L-Hand → Bent X-Index',
    locationLabel: 'Chin / Mouth',
    palmOrientation: 'Palm sideways',
    isWhWord: true,
    keywords: [
      'who', 'whom', 'whose', 'kaun', 'kon', 'kie', 'quien', 'quién', 'qui', 'wer', 'quem', 'siapa', 'kim', 'nani',
      'कौन', 'कोण', 'को', 'के', 'কে', 'কোন', 'யார்', 'ఎవరు', 'ಯಾರು', 'ആര്', 'કોણ', 'ਕੌਣ', 'کون', 'କିଏ', '谁', '誰', '누구', 'من', 'кто',
    ],
  },
  {
    gloss: 'WHEN?',
    pose: 'when_circle',
    islMotion: 'Circle dominant 1-hand index finger around the stationary non-dominant index fingertip.',
    aslMotion: 'Circle dominant 1-hand index around stationary non-dominant index tip and land cleanly (HandSpeak).',
    facialCue: 'Furrowed eyebrows, leaning slightly forward (WH-question NMS)',
    handshapeLabel: '1-Hands (Both Index)',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palms inward / sideways',
    isWhWord: true,
    keywords: [
      'when', 'kab', 'kevha', 'kebe', 'ketiya', 'cuando', 'cuándo', 'quand', 'wann', 'quando', 'kapan', 'lini',
      'कब', 'केव्हा', 'कहिले', 'কখন', 'কেতিয়া', 'எப்போது', 'ఎప్పుడు', 'ಯಾವಾಗ', 'എപ്പോൾ', 'ક્યારે', 'ਕਦੋਂ', 'کب', 'କେବେ', '什么时候', 'いつ', '언제', 'متى', 'когда',
    ],
  },
  {
    gloss: 'WHY?',
    pose: 'why_forehead',
    islMotion: 'Touch fingertips to forehead and pull outward into a Y-hand with furrowed brows.',
    aslMotion: 'Touch fingertips to forehead and pull smoothly forward-downward into a Y-handshape (HandSpeak).',
    facialCue: 'Furrowed eyebrows, questioning tilt (WH-question NMS)',
    handshapeLabel: 'Flat Hand → Y-Hand',
    locationLabel: 'Forehead → Neutral Space',
    palmOrientation: 'Palm inward → outward',
    isWhWord: true,
    keywords: [
      'why', 'kyon', 'kyu', 'kyun', 'kahe', 'kahinki', 'kiyo', 'porque', 'pourquoi', 'warum', 'mengapa', 'neden', 'kwa nini',
      'क्यों', 'क्यु', 'काहे', 'किन', 'का', 'কেন', 'কিয়', 'ஏன்', 'ఎందుకు', 'ಯಾಕೆ', 'എന്തുകൊണ്ട്', 'કેમ', 'ਕਿਉਂ', 'کیوں', 'କାହିଁକି', '为什么', 'なぜ', '왜', 'لماذا', 'почему',
    ],
  },
  {
    gloss: 'HOW?',
    pose: 'how_roll',
    islMotion: 'Place curved knuckles together at chest and roll hands outward into open upward palms.',
    aslMotion: 'Touch bent-B knuckles together and roll wrists forward/upward into open palms (HandSpeak).',
    facialCue: 'Furrowed eyebrows, attentive forward lean (WH-question NMS)',
    handshapeLabel: 'Curved C → Open 5-Hands',
    locationLabel: 'Chest / Neutral Space',
    palmOrientation: 'Knuckles inward → Palms up',
    isWhWord: true,
    keywords: [
      'how', 'kaise', 'kaisa', 'kaisi', 'kasa', 'kemiti', 'kenekoi', 'como', 'cómo', 'comment', 'wie', 'bagaimana', 'nasıl', 'vipi',
      'कैसे', 'कैसा', 'कैसी', 'कसं', 'कसे', 'कसरी', 'कइसन', 'কেমন', 'কেনেকৈ', 'எப்படி', 'ఎలా', 'ಹೇಗೆ', 'എങ്ങനെ', 'કેવી', 'ਕਿਵੇਂ', 'کیسے', 'କେମିତି', '怎么', 'どう', '어떻게', 'كيف', 'как',
    ],
  },
  {
    gloss: 'NAME',
    pose: 'name_tap',
    islMotion: 'Tap extended index and middle fingers (H-hand) across opposite H-hand fingers twice.',
    aslMotion: 'Tap dominant H-hand (index + middle extended) across non-dominant H-hand twice in an X (HandSpeak).',
    facialCue: 'Clear attentive gaze, mouthing "name"',
    handshapeLabel: 'H-Hands (Both)',
    locationLabel: 'Neutral Signing Space',
    palmOrientation: 'Palms sideways/inward',
    keywords: [
      'name', 'called', 'naam', 'naav', 'nama', 'nombre', 'nom', 'nome', 'isim', 'jina',
      'नाम', 'नाव', 'নাম', 'பெயர்', 'పేరు', 'ಹೆಸರು', 'പേര്', 'નામ', 'ਨਾਮ', 'نام', 'ନାମ', 'ନାଁ', '名字', '名前', '이름', 'اسم', 'имя',
    ],
  },
  {
    gloss: 'YES',
    pose: 'nod_yes',
    islMotion: 'Nod closed S-fist up and down twice like a nodding head while nodding clearly.',
    aslMotion: 'Form S-fist and nod wrist firmly up and down twice like a nodding head (HandSpeak).',
    facialCue: 'Affirmative head nod with calm smile',
    handshapeLabel: 'S-Hand (Closed Fist)',
    locationLabel: 'Neutral Space (Shoulder Height)',
    palmOrientation: 'Palm outward',
    keywords: [
      'yes', 'yeah', 'ok', 'okay', 'sure', 'correct', 'right', 'haan', 'ji', 'si', 'oui',
      'हाँ', 'हां', 'जी', 'ठीक', 'হ্যাঁ', 'ஆம்', 'అవును', 'ಹೌದು', 'അതെ', 'હા', 'ਹਾਂ', 'جی', 'हय', 'आहो',
    ],
  },
  {
    gloss: 'NO / NOT',
    pose: 'shake_no',
    islMotion: 'Shake head side to side while turning open hand outward.',
    aslMotion: 'Snap index and middle fingers closed onto thumb twice while shaking head side to side (HandSpeak).',
    facialCue: 'Clear horizontal head shake, knit brows (Negation NMS)',
    handshapeLabel: 'Index + Middle Snap to Thumb',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palm outward / sideways',
    keywords: [
      'no', 'not', 'never', 'dont', "don't", 'nahi', 'naa', 'non',
      'नहीं', 'ना', 'मत', 'না', 'இல்லை', 'కాదు', 'ಇಲ್ಲ', 'ഇല്ല', 'ના', 'ਨਹੀਂ', 'نہیں', 'नहि',
    ],
  },
  {
    gloss: 'WATER',
    pose: 'drink_water',
    islMotion: 'Cup hand like holding a glass and tilt gently toward mouth.',
    aslMotion: 'Form W-hand (index, middle, ring up) and tap index side gently against chin twice (HandSpeak ASL).',
    facialCue: 'Slightly parted lips, clear mouthing of water',
    handshapeLabel: 'C-Cup (ISL) / W-Hand (ASL)',
    aslHandshapeLabel: 'W-Hand (3 Fingers Up)',
    locationLabel: 'Chin / Mouth',
    palmOrientation: 'Palm sideways / inward',
    keywords: [
      'water', 'drink', 'thirsty', 'paani', 'pani', 'jal', 'neeru', 'tanni', 'agua', 'eau',
      'पानी', 'जल', 'पानि', 'জল', 'পানি', 'தண்ணீர்', 'నీరు', 'ನೀರು', 'വെള്ളം', 'પાણી', 'ਪਾਣੀ', 'پانی', 'पाणी', 'ପାଣି',
    ],
  },
  {
    gloss: 'FOOD / EAT',
    pose: 'eat_food',
    islMotion: 'Bring pinched O-hand fingertips together toward your mouth twice.',
    aslMotion: 'Tap flattened O-hand fingertips cleanly against lips twice (HandSpeak).',
    facialCue: 'Relaxed mouth opening slightly as fingertips approach',
    handshapeLabel: 'Flattened O-Hand (Pinch)',
    locationLabel: 'Mouth / Lips',
    palmOrientation: 'Palm inward',
    keywords: [
      'food', 'eat', 'eating', 'ate', 'hungry', 'meal', 'lunch', 'dinner', 'breakfast', 'khana', 'bhojan', 'roti', 'chai', 'tea',
      'खाना', 'भोजन', 'भूख', 'খাবার', 'உணவு', 'ఆహారం', 'ಆಹಾರ', 'ഭക്ഷണം', 'ખોરાક', 'ਖਾਣਾ', 'کھانا',
    ],
  },
  {
    gloss: 'HELP',
    pose: 'help_lift',
    islMotion: 'Place closed A-fist (thumb up) onto opposite flat palm and lift both upward together.',
    aslMotion: 'Rest thumbs-up A-hand on flat open non-dominant palm and raise both smoothly upward (HandSpeak).',
    facialCue: 'Focused eyebrows, earnest attentive eyes',
    handshapeLabel: 'A-Hand (Thumb Up) on Flat B-Palm',
    locationLabel: 'Neutral Space (Chest Height)',
    palmOrientation: 'Base palm upward',
    keywords: [
      'help', 'assist', 'emergency', 'urgent', 'save', 'madad', 'sahayata', 'ayuda', 'aide',
      'मदद', 'सहायता', 'बचाओ', 'সাহায্য', 'உதவி', 'సహాయం', 'ಸಹಾಯ', 'സഹായം', 'મદદ', 'ਮਦਦ', 'مدد',
    ],
  },
  {
    gloss: 'THANK YOU',
    pose: 'thank_you',
    islMotion: 'Touch flat fingertips to chin and move hand smoothly forward toward listener.',
    aslMotion: 'Touch flat B-hand fingertips to chin/lips and arc smoothly outward toward the person (HandSpeak).',
    facialCue: 'Grateful warm smile with gentle nod',
    handshapeLabel: 'Flat B-Hand',
    locationLabel: 'Chin → Forward',
    palmOrientation: 'Palm inward → upward',
    keywords: [
      'thank', 'thanks', 'thankyou', 'dhanyavaad', 'dhanyawad', 'shukriya', 'nandri', 'gracias', 'merci',
      'धन्यवाद', 'शुक्रिया', 'ধন্যবাদ', 'நன்றி', 'ధన్యవాదాలు', 'ಧನ್ಯವಾದಗಳು', 'നന്ദി', 'આભાર', 'ਧੰਨਵਾਦ', 'شکریہ', 'धन्नवाद',
    ],
  },
  {
    gloss: 'PLEASE',
    pose: 'please_chest',
    islMotion: 'Place flat open hand over center of chest and circle smoothly clockwise.',
    aslMotion: 'Rub flat B-hand in a smooth clockwise circle over center of chest (HandSpeak).',
    facialCue: 'Polite warm smile, relaxed brows',
    handshapeLabel: 'Flat B-Hand',
    locationLabel: 'Center Chest',
    palmOrientation: 'Palm inward against chest',
    keywords: [
      'please', 'kindly', 'kripya', 'kripaya', 'porfavor',
      'कृपया', 'দয়া', 'தயவுசெய்து', 'దయచేసి', 'ದಯವಿಟ್ಟು', 'ദയവായി', 'કૃપા', 'ਕਿਰਪਾ', 'براہ',
    ],
  },
  {
    gloss: 'SORRY',
    pose: 'sorry',
    islMotion: 'Place closed S-fist over center of chest and rub gently in a circle.',
    aslMotion: 'Rub closed A/S-fist gently in a circle over center of chest with empathetic expression (HandSpeak).',
    facialCue: 'Sincere apologetic brows, gentle downward mouth',
    handshapeLabel: 'S-Hand (Closed Fist)',
    locationLabel: 'Center Chest',
    palmOrientation: 'Palm inward against chest',
    keywords: [
      'sorry', 'excuse', 'apologize', 'forgive', 'maaf', 'pardon',
      'माफ़', 'माफ', 'क्षमा', 'মাফ', 'மன்னிக்கவும்', 'క్షమించండి', 'ಕ್ಷಮಿಸಿ', 'ക്ഷമിക്കണം', 'માફ', 'ਮਾਫ਼', 'معاف',
    ],
  },
  {
    gloss: 'WANT',
    pose: 'want_pull',
    islMotion: 'Hold both open claw-5 hands palms-up and pull smoothly inward toward torso.',
    aslMotion: 'Extend both palms-up 5-hands forward, bend fingers into claw-5, and pull inward toward chest (HandSpeak).',
    facialCue: 'Interested eyebrows, clear eye contact',
    handshapeLabel: 'Claw 5-Hands (Both)',
    locationLabel: 'Neutral Space → Chest',
    palmOrientation: 'Palms upward',
    keywords: [
      'want', 'wish', 'desire', 'chahiye', 'chahta', 'chahti',
      'चाहिए', 'चाहता', 'चाहती', 'চাই', 'வேண்டும்', 'కావాలి', 'ಬೇಕು', 'വേണം', 'જોઈએ', 'ਚਾਹੀਦਾ', 'چاہیے',
    ],
  },
  {
    gloss: 'NEED / MUST',
    pose: 'need_bend',
    islMotion: 'Hold hooked X-index hand up and nod wrist firmly downward twice.',
    aslMotion: 'Bend X-hand wrist downward firmly once or twice in neutral space (HandSpeak).',
    facialCue: 'Serious focused eyebrows, firm nod',
    handshapeLabel: 'X-Hand (Hooked Index)',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palm sideways / downward',
    keywords: [
      'need', 'must', 'necessary', 'required', 'zaroorat', 'jarurat',
      'जरूरत', 'ज़रूरत', 'आवश्यक', 'দরকার', 'தேவை', 'అవసరం', 'ಅಗತ್ಯ', 'ആവശ്യം', 'જરૂર', 'ਲੋੜ', 'ضرورت',
    ],
  },
  {
    gloss: 'LIKE',
    pose: 'like_pull',
    islMotion: 'Touch thumb and middle finger near chest and pull smoothly outward into a closed pinch.',
    aslMotion: 'Place open hand at chest and pull thumb + middle finger smoothly forward together (HandSpeak).',
    facialCue: 'Bright warm smile',
    handshapeLabel: 'Open → F/Pinch Hand',
    locationLabel: 'Chest → Forward',
    palmOrientation: 'Palm inward',
    keywords: [
      'like', 'enjoy', 'prefer', 'pasand',
      'पसंद', 'পছন্দ', 'பிடிக்கும்', 'ఇష్టం', 'ಇಷ್ಟ', 'ഇഷ്ടം', 'પસંદ', 'ਪਸੰਦ', 'پسند',
    ],
  },
  {
    gloss: 'MORE',
    pose: 'more_tap',
    islMotion: 'Pinch fingertips of both hands (flattened O-hands) and tap fingertips together twice.',
    aslMotion: 'Bring both flattened O-hands together in front of chest, tapping fingertips twice (HandSpeak).',
    facialCue: 'Inviting raised eyebrows',
    handshapeLabel: 'Flattened O-Hands (Both)',
    locationLabel: 'Neutral Space (Center)',
    palmOrientation: 'Fingertips facing each other',
    keywords: [
      'more', 'extra', 'another', 'aur', 'zyada',
      'और', 'ज्यादा', 'अधिक', 'আরও', 'மேலும்', 'మరింత', 'ಹೆಚ್ಚು', 'കൂടുതൽ', 'વધુ', 'ਹੋਰ', 'مزید',
    ],
  },
  {
    gloss: 'FINISH / DONE',
    pose: 'finish_flip',
    islMotion: 'Hold both open 5-hands at chest and flip wrists briskly outward.',
    aslMotion: 'Hold both 5-hands palms-inward and flick/rotate wrists cleanly outward (HandSpeak).',
    facialCue: 'Confident completion nod, subtle "fish" mouth morpheme',
    handshapeLabel: 'Open 5-Hands (Both)',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palms inward → outward',
    keywords: [
      'finish', 'finished', 'done', 'complete', 'completed', 'over', 'khatam', 'ho gaya',
      'खत्म', 'पूरा', 'শেষ', 'முடிந்தது', 'పూర్తయింది', 'ಮುಗಿಯಿತು', 'കഴിഞ്ഞു', 'પૂર્ણ', 'ਖ਼ਤਮ', 'ختم',
    ],
  },
  {
    gloss: 'MOTHER / MOM',
    pose: 'mother_chin',
    islMotion: 'Spread 5-hand fingers open and tap thumb tip gently against chin twice.',
    aslMotion: 'Tap thumb of open 5-hand against chin twice (HandSpeak).',
    facialCue: 'Warm affectionate smile',
    handshapeLabel: 'Open 5-Hand',
    locationLabel: 'Chin',
    palmOrientation: 'Palm sideways',
    keywords: [
      'mother', 'mom', 'mama', 'mummy', 'maa', 'amma', 'aai',
      'माँ', 'मां', 'मम्मी', 'अम्मा', 'মা', 'அம்மா', 'అమ్మ', 'ಅಮ್ಮ', 'അമ്മ', 'માતા', 'ਮਾਂ', 'ماں',
    ],
  },
  {
    gloss: 'FATHER / DAD',
    pose: 'father_forehead',
    islMotion: 'Spread 5-hand fingers open and tap thumb tip gently against forehead twice.',
    aslMotion: 'Tap thumb of open 5-hand against forehead twice (HandSpeak).',
    facialCue: 'Warm respectful smile',
    handshapeLabel: 'Open 5-Hand',
    locationLabel: 'Forehead',
    palmOrientation: 'Palm sideways',
    keywords: [
      'father', 'dad', 'papa', 'daddy', 'abba', 'baba', 'pita',
      'पापा', 'पिता', 'बाबा', 'বাবা', 'அப்பா', 'నాన్న', 'ಅಪ್ಪ', 'അച്ഛൻ', 'પિતા', 'ਪਿਤਾ', 'والد',
    ],
  },
  {
    gloss: 'FRIEND',
    pose: 'friend_hook',
    islMotion: 'Hook both X-index fingers together, then reverse and interlock a second time.',
    aslMotion: 'Interlock hooked X-index fingers twice, alternating top and bottom hand (HandSpeak).',
    facialCue: 'Friendly warm smile',
    handshapeLabel: 'X-Hands (Hooked Index Both)',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palms inward / opposite',
    keywords: [
      'friend', 'friends', 'buddy', 'dost', 'mitra', 'yaar',
      'दोस्त', 'मित्र', 'বন্ধু', 'நண்பர்', 'స్నేహితుడు', 'ಸ್ನೇಹಿತ', 'സുഹൃത്ത്', 'મિત્ર', 'ਦੋਸਤ', 'دوست',
    ],
  },
  {
    gloss: 'WORK / JOB',
    pose: 'work_tap',
    islMotion: 'Tap dominant S-fist twice onto the wrist/back of non-dominant S-fist.',
    aslMotion: 'Tap dominant S-hand wrist onto back of non-dominant S-hand wrist twice (HandSpeak).',
    facialCue: 'Focused steady expression',
    handshapeLabel: 'S-Hands (Both Fists)',
    locationLabel: 'Neutral Space (Chest Level)',
    palmOrientation: 'Palms downward',
    keywords: [
      'work', 'working', 'job', 'office', 'duty', 'kaam', 'kam',
      'काम', 'नौकरी', 'ऑफिस', 'কাজ', 'வேலை', 'పని', 'ಕೆಲಸ', 'ജോലി', 'કામ', 'ਕੰਮ', 'کام',
    ],
  },
  {
    gloss: 'SCHOOL / STUDY',
    pose: 'school_clap',
    islMotion: 'Clap flat open B-hands together horizontally twice in front of chest.',
    aslMotion: 'Tap flat B-hands together twice in a clean clapping motion (HandSpeak).',
    facialCue: 'Bright attentive expression',
    handshapeLabel: 'Flat B-Hands (Both)',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palms facing each other',
    keywords: [
      'school', 'college', 'class', 'study', 'learn', 'teacher', 'student', 'padhai',
      'स्कूल', 'पढ़ाई', 'কলেজ', 'স্কুল', 'பள்ளி', 'పాఠశాల', 'ಶಾಲೆ', 'സ്കൂൾ', 'શાળા', 'ਸਕੂਲ', 'سکول',
    ],
  },
  {
    gloss: 'HOSPITAL',
    pose: 'hospital_cross',
    islMotion: 'Trace a crisp "+" cross on upper left arm using H-hand (index + middle fingers).',
    aslMotion: 'Draw a "+" cross on upper non-dominant arm using dominant H-hand fingertips (HandSpeak).',
    facialCue: 'Clear serious expression',
    handshapeLabel: 'H-Hand (2 Fingers Together)',
    locationLabel: 'Upper Non-Dominant Arm',
    palmOrientation: 'Palm inward toward arm',
    keywords: [
      'hospital', 'clinic', 'ambulance', 'aspatal',
      'अस्पताल', 'হাসপাতাল', 'மருத்துவமனை', 'ఆసుపత్రి', 'ಆಸ್ಪತ್ರೆ', 'ആശുപത്രി', 'હોસ્પિટલ', 'ਹਸਪਤਾਲ', 'ہسپتال',
    ],
  },
  {
    gloss: 'DOCTOR / MEDICINE',
    pose: 'doctor',
    islMotion: 'Tap dominant fingertips twice on the inner wrist pulse point of opposite hand.',
    aslMotion: 'Tap fingertips of dominant hand onto opposite inner wrist pulse point twice (HandSpeak).',
    facialCue: 'Calm serious expression, clear eye contact',
    handshapeLabel: 'Flat / Bent M-Hand on Wrist',
    locationLabel: 'Opposite Inner Wrist',
    palmOrientation: 'Base palm upward',
    keywords: [
      'doctor', 'medicine', 'nurse', 'health', 'dawai', 'dawa',
      'डॉक्टर', 'दवाई', 'दवा', 'চিকিৎসক', 'மருத்துவர்', 'డాక్టర్', 'ವೈದ್ಯರು', 'ഡോക്ടർ', 'ડૉક્ટર', 'ڈاکٹر',
    ],
  },
  {
    gloss: 'PAIN / HURT',
    pose: 'pain',
    islMotion: 'Point both 1-hand index fingers toward each other and twist slightly near pain area.',
    aslMotion: 'Point both index fingers toward each other and twist alternating back and forth (HandSpeak).',
    facialCue: 'Furrowed eyebrows and subtle grimace matching pain intensity',
    handshapeLabel: '1-Hands (Both Index)',
    locationLabel: 'Near Pain Area / Neutral Space',
    palmOrientation: 'Index tips facing each other',
    keywords: [
      'pain', 'hurt', 'ache', 'sick', 'fever', 'ill', 'dard', 'takleef', 'dukh',
      'दर्द', 'पीड़ा', 'बीमार', 'बुखार', 'ব্যথা', 'வலி', 'నొప్పి', 'ನೋವು', 'വേദന', 'દુખાવો', 'ਦਰਦ', 'درد',
    ],
  },
  {
    gloss: 'CALL / PHONE',
    pose: 'call_phone',
    islMotion: 'Extend thumb and pinky (Y-hand) and hold cleanly beside ear and cheek.',
    aslMotion: 'Hold Y-handshape (thumb & pinky out) beside ear and cheek (HandSpeak).',
    facialCue: 'Alert expression with slight forward head tilt',
    handshapeLabel: 'Y-Hand (Phone Shape)',
    locationLabel: 'Ear / Cheek',
    palmOrientation: 'Palm inward toward cheek',
    keywords: [
      'call', 'phone', 'ring', 'message', 'whatsapp', 'mobile', 'contact', 'fon',
      'फोन', 'कॉल', 'संदेश', 'ফোন', 'அழை', 'ఫోన్', 'ಕರೆ', 'ഫോൺ', 'ફોન', 'ਫੋਨ', 'فون',
    ],
  },
  {
    gloss: 'HOME / HOUSE',
    pose: 'home',
    islMotion: 'Join fingertips overhead like a peaked roof (or touch pinched fingertips cheek-to-ear in ASL).',
    aslMotion: 'Bring flattened O-hand fingertips from cheek toward ear (home) or form peaked roof (house).',
    facialCue: 'Warm comfortable expression',
    handshapeLabel: 'Flat B-Hands Roof / O-Hand',
    locationLabel: 'Neutral Space / Cheek',
    palmOrientation: 'Palms angled inward',
    keywords: [
      'home', 'house', 'room', 'ghar', 'makaan',
      'घर', 'मकान', 'বাড়ি', 'வீடு', 'ఇల్లు', 'ಮನೆ', 'വീട്', 'ઘર', 'ਘਰ', 'گھر',
    ],
  },
  {
    gloss: 'FAMILY',
    pose: 'family',
    islMotion: 'Join both F-hands in front of chest and sweep outward into a welcoming circle.',
    aslMotion: 'Touch thumb+index rings of both F-hands in front and circle outward until pinkies meet (HandSpeak).',
    facialCue: 'Warm reassuring smile',
    handshapeLabel: 'F-Hands (Both)',
    locationLabel: 'Neutral Space (Circle)',
    palmOrientation: 'Palms outward → inward',
    keywords: [
      'family', 'parents', 'brother', 'sister', 'parivar',
      'परिवार', 'পরিবার', 'குடும்பம்', 'కుటుంబం', 'ಕುಟುಂಬ', 'കുടുംബം', 'પરિવાર', 'ਪਰਿਵਾਰ', 'خاندان',
    ],
  },
  {
    gloss: 'WAIT / STOP',
    pose: 'wait_palm',
    islMotion: 'Hold open palm forward at chest level (stop) or wiggle upward fingers (wait).',
    aslMotion: 'Hold both open 5-hands palms-up and wiggle fingers gently (wait), or chop flat hand onto palm (stop).',
    facialCue: 'Calm steady gaze with slight eyebrow raise',
    handshapeLabel: 'Open 5-Hands / Flat B-Hand',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palms upward / outward',
    keywords: [
      'wait', 'stop', 'hold', 'moment', 'minute', 'pause', 'ruko', 'thodi',
      'रुको', 'प्रतीक्षा', 'रुकिए', 'অপেক্ষা', 'காத்திருங்கள்', 'ఆగండి', 'ನಿಲ್ಲಿ', 'കാത്തിരിക്കുക', 'રાહ', 'ਰੁਕੋ', 'انتظار',
    ],
  },
  {
    gloss: 'COME',
    pose: 'come_here',
    islMotion: 'Extend index finger forward and beckon smoothly inward toward yourself.',
    aslMotion: 'Hold both 1-hand index fingers forward and arc smoothly inward toward chest (HandSpeak).',
    facialCue: 'Inviting friendly expression',
    handshapeLabel: '1-Hands (Both Index)',
    locationLabel: 'Forward → Chest',
    palmOrientation: 'Palms inward',
    keywords: [
      'come', 'coming', 'here', 'join', 'enter', 'aao', 'aaiye', 'chalo',
      'आओ', 'आइए', 'यहाँ', 'আসো', 'வாருங்கள்', 'రండి', 'ಬನ್ನಿ', 'വരൂ', 'આવો', 'ਆਓ', 'آؤ',
    ],
  },
  {
    gloss: 'GO',
    pose: 'go_away',
    islMotion: 'Point index fingers upward and arc smoothly forward away from your body.',
    aslMotion: 'Hold both 1-hand index fingers upright and pivot them smoothly forward away from torso (HandSpeak).',
    facialCue: 'Direction-focused gaze',
    handshapeLabel: '1-Hands (Both Index)',
    locationLabel: 'Chest → Forward',
    palmOrientation: 'Palms sideways / forward',
    keywords: [
      'go', 'going', 'leave', 'walk', 'travel', 'bus', 'train', 'station', 'jao', 'jana',
      'जाओ', 'जाना', 'चले', 'যাও', 'போ', 'వెళ్ళు', 'ಹೋಗು', 'പോകൂ', 'જાઓ', 'ਜਾਓ', 'جاؤ',
    ],
  },
  {
    gloss: 'UNDERSTAND',
    pose: 'understand',
    islMotion: 'Hold closed hand near temple and flick index finger straight up like a lightbulb.',
    aslMotion: 'Hold S-fist near temple and snap 1-hand index finger straight upward (HandSpeak).',
    facialCue: 'Brightened eyes with confident nod',
    handshapeLabel: 'S-Hand → 1-Hand Flick',
    locationLabel: 'Temple / Forehead',
    palmOrientation: 'Palm inward',
    keywords: [
      'understand', 'understood', 'know', 'got', 'clear', 'samajh', 'samjha', 'pata',
      'समझ', 'समझा', 'जानता', 'বুঝেছি', 'புரிகிறது', 'అర్థమైంది', 'ಅರ್ಥವಾಯಿತು', 'മനസ്സിലായി', 'સમજી', 'ਸਮਝ', 'سمجھ',
    ],
  },
  {
    gloss: 'SLOW / SPEAK SLOWLY',
    pose: 'speak_slowly',
    islMotion: 'Glide one flat open palm slowly up the back of the opposite hand from fingers to wrist.',
    aslMotion: 'Drag flat B-hand smoothly up the back of non-dominant hand toward wrist (HandSpeak).',
    facialCue: 'Gentle calm expression, clear mouthing',
    handshapeLabel: 'Flat B-Hands (Both)',
    locationLabel: 'Back of Non-Dominant Hand',
    palmOrientation: 'Palms downward',
    keywords: [
      'slow', 'slowly', 'repeat', 'again', 'lip', 'lips', 'dheere', 'dhire',
      'धीरे', 'आहिस्ता', 'धैर्य', 'ধীরে', 'மெதுவாக', 'నెమ్మదిగా', 'ನಿಧಾನವಾಗಿ', 'പതുക്കെ', 'ધીમે', 'ਹੌਲੀ', 'آہستہ',
    ],
  },
  {
    gloss: 'GOOD / FINE / HAPPY',
    pose: 'good_thumb',
    islMotion: 'Move flat hand forward from chin onto opposite palm (good) or show thumbs-up.',
    aslMotion: 'Touch flat B-hand to chin and move smoothly forward into open palm (HandSpeak GOOD).',
    facialCue: 'Bright smile and uplifted eyebrows',
    handshapeLabel: 'Flat B-Hand / Thumb Up',
    locationLabel: 'Chin → Neutral Space',
    palmOrientation: 'Palm inward → upward',
    keywords: [
      'good', 'great', 'fine', 'well', 'happy', 'nice', 'safe', 'better', 'accha', 'achha', 'theek', 'khush',
      'अच्छा', 'ठीक', 'खुश', 'बढ़िया', 'ভালো', 'நல்லது', 'మంచిది', 'ಒಳ್ಳೆಯದು', 'നല്ലത്', 'સારું', 'ਵਧੀਆ', 'اچھا',
    ],
  },
  {
    gloss: 'LOVE / CARE',
    pose: 'love_heart',
    islMotion: 'Cross both arms tightly over your chest like a warm hug.',
    aslMotion: 'Cross both closed S-fists over heart/chest in a warm embrace (HandSpeak LOVE).',
    facialCue: 'Warm soft smile and affectionate eyes',
    handshapeLabel: 'S-Hands Crossed Over Chest',
    locationLabel: 'Chest / Heart',
    palmOrientation: 'Palms inward',
    keywords: [
      'love', 'care', 'miss', 'heart', 'pyaar', 'pyar',
      'प्यार', 'प्रेम', 'ভালোবাসা', 'அன்பு', 'ప్రేమ', 'ಪ್ರೀತಿ', 'സ്നേഹം', 'પ્રેમ', 'ਪਿਆਰ', 'محبت',
    ],
  },
  {
    gloss: 'RESTROOM / WASHROOM',
    pose: 'restroom',
    islMotion: 'Form a T-hand (thumb tucked between index & middle) and shake wrist side to side.',
    aslMotion: 'Make T-handshape and shake wrist crisply side to side in neutral space (HandSpeak).',
    facialCue: 'Polite inquiring eyebrow raise',
    handshapeLabel: 'T-Handshape',
    locationLabel: 'Neutral Space',
    palmOrientation: 'Palm outward',
    keywords: [
      'restroom', 'bathroom', 'washroom', 'toilet', 'shauchalay',
      'शौचालय', 'बाथरूम', 'বাথরুম', 'கழிப்பறை', 'బాత్రూమ్', 'ಶೌಚಾಲಯ', 'ബാത്ത്റൂം', 'શૌચાલય', 'ਬਾਥਰੂਮ', 'باتھ',
    ],
  },
  {
    gloss: 'MONEY / PAY',
    pose: 'money',
    islMotion: 'Tap back of flattened O-hand twice into opposite upward open palm.',
    aslMotion: 'Tap back of flattened O-hand twice onto open upward non-dominant palm (HandSpeak).',
    facialCue: 'Neutral clear gaze',
    handshapeLabel: 'Flat O-Hand on Flat B-Palm',
    locationLabel: 'Opposite Palm',
    palmOrientation: 'Base palm upward',
    keywords: [
      'money', 'pay', 'price', 'rupees', 'cost', 'buy', 'shop', 'much', 'paisa', 'paise',
      'पैसा', 'पैसे', 'रुपये', 'টাকা', 'பணம்', 'డబ్బు', 'ಹಣ', 'പണം', 'પૈસા', 'ਪੈਸੇ', 'پیسے',
    ],
  },
  {
    gloss: 'TIME / NOW / TODAY',
    pose: 'time_watch',
    islMotion: 'Tap curved X-index finger twice onto the back of your opposite wrist (watch spot).',
    aslMotion: 'Tap X-hand index fingertip twice onto opposite wrist like checking a watch (HandSpeak).',
    facialCue: 'Attentive eyebrows slightly raised',
    handshapeLabel: 'X-Hand on Opposite Wrist',
    locationLabel: 'Non-Dominant Wrist',
    palmOrientation: 'Base palm downward',
    keywords: [
      'time', 'now', 'today', 'tomorrow', 'yesterday', 'morning', 'night', 'hour', 'samay', 'abhi', 'aaj', 'kal',
      'समय', 'अभी', 'आज', 'कल', 'सुबह', 'रात', 'সময়', 'நேரம்', 'సమయం', 'ಸಮಯ', 'സമയം', 'સમય', 'ਸਮਾਂ', 'وقت',
    ],
  },
  {
    gloss: 'SLEEP / REST',
    pose: 'sleep',
    islMotion: 'Rest joined palms beside tilted cheek and gently close eyes.',
    aslMotion: 'Draw open 5-hand downward in front of face while closing into flat-O and tilting head (HandSpeak).',
    facialCue: 'Relaxed drowsy eyes and calm expression',
    handshapeLabel: 'Open 5-Hand → Flat O-Hand',
    locationLabel: 'Face / Cheek',
    palmOrientation: 'Palm inward',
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
  const isNumber = /^[0-9]+$/.test(clean);
  return {
    gloss: clean.toUpperCase(),
    spokenWord: clean,
    pose: isLatin ? 'fingerspell' : 'open_explain',
    handMotion: isLatin
      ? isNumber
        ? `Sign number "${clean}" clearly using HandSpeak ASL cardinal number handshapes (${letters.join(' - ')}).`
        : signSystem === 'ISL'
        ? `Fingerspell "${clean.toUpperCase()}" steadily at shoulder height (${letters.join(' - ')}) while mouthing clearly.`
        : `Fingerspell "${clean.toUpperCase()}" using HandSpeak ASL manual alphabet (${letters.join(' - ')}) at shoulder height, palm outward.`
      : `Mouth "${clean}" clearly with open explanatory palm gestures at chest height so the listener reads your lips and expression.`,
    facialCue: 'Clear deliberate lip articulation and steady eye contact',
    fingerspellLetters: isLatin ? letters : undefined,
    handshapeLabel: isNumber
      ? `Number ${clean} Handshape`
      : isLatin
      ? `Manual Alphabet (${letters.join('-')})`
      : 'Open 5-Hands',
    locationLabel: 'Shoulder Height (Neutral Space)',
    palmOrientation: isNumber ? 'Palm inward (1–5) / outward (6–9)' : 'Palm outward',
    questionType: 'statement',
  };
}

function buildOfflineSuggestedReplies(poses: Set<SignPoseKey>, isQuestion: boolean, langCode: string): string[] {
  const keys: CorePhraseKey[] = [];

  if (poses.has('pain') || poses.has('doctor') || poses.has('hospital_cross') || poses.has('help_lift')) {
    keys.push('understand', 'yes', 'wait', 'call_family');
  } else if (poses.has('drink_water') || poses.has('eat_food') || poses.has('more_tap')) {
    keys.push('yes', 'thank_you', 'no', 'wait');
  } else if (poses.has('namaste') || poses.has('hello_salute') || poses.has('wave')) {
    keys.push('hello', 'yes', 'thank_you', 'understand');
  } else if (
    isQuestion ||
    poses.has('question') ||
    poses.has('where_wag') ||
    poses.has('what_palms') ||
    poses.has('who_chin') ||
    poses.has('when_circle') ||
    poses.has('why_forehead') ||
    poses.has('how_roll') ||
    poses.has('come_here') ||
    poses.has('go_away') ||
    poses.has('time_watch')
  ) {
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
 * Ultra-fast (< 1ms), 100% Free Offline HandSpeak-Trained Sentence-to-Sign Translator.
 * Applies HandSpeak 5-parameter phonology (Handshape, Location, Movement, Palm Orientation, NMS),
 * WH-question final placement with furrowed brows, Yes/No raised brows, and A–Z / 0–9 fingerspelling.
 */
export function translateSentenceToSignOffline(params: {
  sentence: string;
  sourceLanguageName: string;
  signSystem: SignSystem;
  replyLanguageCode?: string;
}): SignTranslationResult {
  const cleanSentence = params.sentence.trim();
  const hasWhWord = /\b(what|where|when|who|whom|whose|why|how|kya|kahan|kaha|kaise|kab|kaun|kyon|kyu)\b|क्या|कहाँ|कहां|कैसे|कब|कौन|क्यों/i.test(
    cleanSentence
  );
  const isYesNoQuestion =
    !hasWhWord &&
    (/[?؟]$/.test(cleanSentence) ||
      /^(are|is|am|do|does|did|can|could|will|would|have|has|should|may)\b/i.test(cleanSentence));
  const isQuestion = hasWhWord || isYesNoQuestion;

  const rawWords = cleanSentence.split(/\s+/).filter(Boolean);
  const nonWhSteps: SignStep[] = [];
  const whSteps: SignStep[] = [];
  const usedPoses = new Set<SignPoseKey>();

  for (const raw of rawWords) {
    const token = normalizeToken(raw);
    if (!token) continue;
    if (STOP_WORDS.has(token) && rawWords.length > 2) continue;

    // Match against our HandSpeak multilingual ISL/ASL lexicon
    const matched = SIGN_LEXICON.find((entry) =>
      entry.keywords.some((kw) => kw === token || (kw.length >= 4 && token.includes(kw)))
    );

    if (matched) {
      const targetList = matched.isWhWord ? whSteps : nonWhSteps;
      const prev = targetList[targetList.length - 1];
      if (prev && prev.pose === matched.pose) continue;

      usedPoses.add(matched.pose);
      const effectivePose: SignPoseKey =
        matched.pose === 'hello_salute' && params.signSystem === 'ISL' ? 'namaste' : matched.pose;
      targetList.push({
        gloss: matched.gloss,
        spokenWord: raw.replace(/[.,!?;:।॥؟]/g, ''),
        pose: effectivePose,
        handMotion: params.signSystem === 'ISL' ? matched.islMotion : matched.aslMotion,
        facialCue: matched.facialCue,
        handshapeLabel:
          params.signSystem === 'ASL' && matched.aslHandshapeLabel
            ? matched.aslHandshapeLabel
            : matched.handshapeLabel,
        locationLabel: matched.locationLabel,
        palmOrientation: matched.palmOrientation,
        questionType: matched.isWhWord ? 'wh' : isYesNoQuestion ? 'yes-no' : 'statement',
      });
    } else if (nonWhSteps.length + whSteps.length < 10) {
      const fs = buildFingerspellStep(raw, params.signSystem);
      fs.questionType = isYesNoQuestion ? 'yes-no' : 'statement';
      nonWhSteps.push(fs);
    }
  }

  // 1) Cross-208-Language Offline Phrase Match (instantly resolves all 22 official + 185 regional + world scripts!)
  const matchedCoreKey = matchOfflineCorePhraseAcrossLanguages(cleanSentence);
  const corePoseMap: Record<CorePhraseKey, SignPoseKey[]> = {
    hello: [params.signSystem === 'ISL' ? 'namaste' : 'hello_salute'],
    yes: ['nod_yes'],
    no: ['shake_no'],
    thank_you: ['thank_you'],
    water: ['point_self', 'need_bend', 'drink_water'],
    help: ['please_chest', 'help_lift', 'point_self'],
    pain: ['point_self', 'pain'],
    call_family: ['please_chest', 'call_phone', 'family'],
    speak_slowly: ['please_chest', 'speak_slowly'],
    understand: ['point_self', 'understand'],
    wait: ['please_chest', 'wait_palm'],
    restroom: ['restroom', 'where_wag'],
  };

  if (matchedCoreKey) {
    const corePoses = corePoseMap[matchedCoreKey];
    const mappedSteps: SignStep[] = [];
    for (const p of corePoses) {
      const entry =
        SIGN_LEXICON.find((e) => e.pose === p) ||
        SIGN_LEXICON.find((e) => p === 'namaste' && e.pose === 'hello_salute');
      if (entry) {
        usedPoses.add(p);
        mappedSteps.push({
          gloss: entry.gloss,
          spokenWord: getLocalizedCorePhrase(matchedCoreKey, 'en-IN'),
          pose: p,
          handMotion: params.signSystem === 'ISL' ? entry.islMotion : entry.aslMotion,
          facialCue: entry.facialCue,
          handshapeLabel:
            params.signSystem === 'ASL' && entry.aslHandshapeLabel
              ? entry.aslHandshapeLabel
              : entry.handshapeLabel,
          locationLabel: entry.locationLabel,
          palmOrientation: entry.palmOrientation,
          questionType: entry.isWhWord ? 'wh' : 'statement',
        });
      }
    }
    if (mappedSteps.length > 0) {
      const englishMeaning = getLocalizedCorePhrase(matchedCoreKey, 'en-IN');
      const userTranslation = getLocalizedCorePhrase(
        matchedCoreKey,
        params.replyLanguageCode || 'en-IN'
      );
      return {
        originalSentence: cleanSentence,
        englishMeaning,
        userLanguageTranslation: userTranslation,
        sourceLanguageName: params.sourceLanguageName,
        signSystem: params.signSystem,
        glossSentence: mappedSteps.map((s) => s.gloss).join('  →  '),
        facialGrammarSummary:
          matchedCoreKey === 'restroom'
            ? 'HandSpeak WH-Question NMS: Furrow eyebrows and lean forward on WHERE.'
            : 'HandSpeak Statement NMS: Maintain warm eye contact, clear lip mouthing, and natural facial expression.',
        steps: mappedSteps,
        suggestedReplies: buildOfflineSuggestedReplies(
          usedPoses,
          matchedCoreKey === 'restroom',
          params.replyLanguageCode || 'en-IN'
        ),
        mode: 'offline-instant',
        providerUsed: 'handspeak-208-language-offline-engine',
      };
    }
  }

  // HandSpeak ASL/ISL Question Syntax: place WH-question signs cleanly at the end of the clause!
  const steps: SignStep[] = [...nonWhSteps, ...whSteps];

  // If Yes/No question and no explicit question sign, keep raised eyebrows on final signs
  if (isYesNoQuestion && steps.length > 0) {
    steps[steps.length - 1] = {
      ...steps[steps.length - 1],
      questionType: 'yes-no',
      facialCue: 'Raised eyebrows + slight forward head lean (HandSpeak Yes/No Question NMS)',
    };
  }

  if (steps.length === 0) {
    steps.push(buildFingerspellStep(cleanSentence || 'HELLO', params.signSystem));
  }

  const glossSentence = steps.map((s) => s.gloss).join('  →  ');
  const facialGrammarSummary = hasWhWord
    ? 'HandSpeak WH-Question NMS: Furrow eyebrows, lean head slightly forward, and place the WH-sign clearly at the end.'
    : isYesNoQuestion
    ? 'HandSpeak Yes/No Question NMS: Raise eyebrows clearly, lean slightly forward, and hold eye contact on the final sign.'
    : 'HandSpeak Statement NMS: Maintain warm natural eye contact, clear lip mouthing, and relaxed expressive eyebrows throughout.';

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
    providerUsed: 'handspeak-offline-sign-engine',
  };
}
