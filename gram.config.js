// Everything that may change for the demo is in this file.
export const config = {
  helpline: 'Gram Swar',
  helplineTelugu: 'గ్రామ స్వర్',
  panchayat: 'Demo Gram Panchayat',
  timeZone: 'Asia/Kolkata',
  ticketPrefix: 'GS',
  wards: 20,

  // From section 5 of the BRD.
  categories: {
    water: 'Drinking water',
    sanitation: 'Sanitation and drainage',
    garbage: 'Garbage',
    streetlight: 'Street lighting',
    road: 'Roads',
    health: 'Public health',
    other: 'Other',
  },
  priorities: { high: 'High', medium: 'Medium', low: 'Low' },

  // The helpline number shown on the dashboard. Leave it empty to show the web call link instead.
  phoneNumber: '079 6586 5315',

  // Web calls have no phone number, so the dashboard shows this one. No real Indian number starts with 0.
  demoCaller: '+91 00000 00001',

  // Made-up officials for the demo.
  officials: ['Electrician', 'Water supply operator', 'Sanitation inspector', 'Works assistant'],

  statuses: {
    registered: 'Registered',
    assigned: 'Assigned',
    resolved: 'Resolved, awaiting confirmation',
    closed: 'Closed',
    reopened: 'Reopened',
  },

  // Telugu is the demo language. The others let the team test without knowing Telugu.
  languages: { te: 'Telugu', hi: 'Hindi', en: 'English' },

  call: {
    maxMinutes: 8,
    silenceMs: 1000, // how long the bot waits before treating a pause as finished
    callbackDelaySeconds: 5, // how soon the villager's phone rings after "Mark as fixed"
  },

  // Sentences the bot must say as written. A Telugu speaker should check these.
  lines: {
    greeting: 'నమస్కారం! గ్రామ స్వర్ ఫిర్యాదుల కేంద్రానికి స్వాగతం. నేను AI సహాయకురాలిని. మీ సమస్య ఏమిటో చెప్పండి.',
    // The phone greeting is typed into Sarvam. This copy is for reference.
    phoneGreeting: 'నమస్కారం! గ్రామ స్వర్ ఫిర్యాదుల కేంద్రానికి స్వాగతం. నేను AI సహాయకురాలిని. మీరు తెలుగు, హిందీ లేదా ఇంగ్లీష్‌లో మాట్లాడవచ్చు. మీ సమస్య ఏమిటో చెప్పండి.',
    readBack: 'నేను చెప్పింది సరిగ్గా ఉందా?',
    phoneReadBack: 'వివరాలన్నీ కరెక్టేనా అండి?',
    registered: 'మీ ఫిర్యాదు విజయవంతంగా నమోదు చేయబడింది. మీ ఫిర్యాదు నంబర్ {number}.',
    phoneRegistered: 'మీ ఫిర్యాదు నమోదైంది అండి. మీ ఫిర్యాదు నంబర్ {number}.',
    joined: 'ఈ సమస్యపై ఇప్పటికే ఫిర్యాదు నమోదైంది. మిమ్మల్ని కూడా అదే ఫిర్యాదుకు జోడించాను.',
    // Said when the helpline rings the villager's own phone, in the language of the complaint.
    phoneCallback: {
      te: 'నమస్కారం అండి! నేను గ్రామ స్వర్ నుండి AI అసిస్టెంట్‌ని మాట్లాడుతున్నాను. మీరు ఇచ్చిన ఫిర్యాదు: {problem}. ఆ సమస్య ఇప్పుడు బాగైందా అండి?',
      hi: 'नमस्ते जी! मैं ग्राम स्वर से AI असिस्टेंट बोल रही हूँ। आपकी शिकायत थी: {problem}। क्या वह काम अब ठीक हो गया है?',
      en: 'Hello! This is the AI assistant from Gram Swar. You told us about this problem: {problem}. Is it fixed now?',
    },
    callback: 'నమస్కారం! గ్రామ స్వర్ నుండి AI సహాయకురాలిని మాట్లాడుతున్నాను. మీరు నమోదు చేసిన సమస్య పరిష్కరించబడిందా?',
  },
};
