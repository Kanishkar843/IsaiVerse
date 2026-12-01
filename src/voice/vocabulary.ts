export const musicVocabulary = {
  'Mayamalavagowla': ['mayamalavagoula', 'mayamalavagowla', 'maya malava gowla', 'maya malava gaula', 'maya mala vagola', 'maya mala vagoula', 'maya malava gola', 'மாயாமாளவகௌளை', 'मायामालवगौला'],
  'Sarali Varisai': ['sarali varisai', 'sarali varisa', 'sarala varisai', 'sarali varise', 'sarali varisi', 'sara lee very sigh', 'sara lee various', 'सरली वरिसै', 'सरली वरिसाई', 'சரளி வரிசை', 'சரளி வரிசைகள்', 'சரளிவரிசை'],
  'Shruti': ['shruti', 'sruti', 'shruthi', 'sruthi', 'shrooti', 'suruti', 'shrew tea', 'श्रुति', 'श्रुती', 'சுருதி', 'ஸ்ருதி'],
  'Swara': ['swara', 'swaram', 'swaras', 'swarangal', 'svara', 'swar', 'svaraṃ', 'स्वर', 'स्वरा', 'ஸ்வரம்', 'ஸ்வரங்கள்', 'சுவரம்'],
  'Gamaka': ['gamaka', 'gamakam', 'gamakas', 'gamak', 'ga maka', 'गमक', 'गमका', 'கமகம்', 'கமகங்கள்'],
} as const;

export const speechHints = [
  ...Object.keys(musicVocabulary),
  'Carnatic music', 'Sa Ri Ga Ma Pa Dha Ni', 'tanpura',
  'Tamil folk', 'repeat it slowly', 'set my Shruti',
];
