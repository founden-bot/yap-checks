const ENGLISH_ONLY = new Set(['the', 'and', 'you', 'that', 'this', 'with', 'have', 'are', 'what', 'they', 'there', 'would',
  'could', 'should', 'about', 'which', 'their', 'from', 'your', 'it', 'but', 'been', 'not', 'if', 'she', 'can', 'be', "it's",
  "i'm", "don't", "i've", "i'll", "we're", "they're", "isn't", "didn't", "doesn't", "can't", "won't", "that's", "there's"]);
function soundsEnglish(text) {
  const words = String(text || '').toLowerCase().replace(/’/g, "'").match(/[\p{L}']+/gu) || [];
  if (!words.length || words.some(word => /[^a-z']/.test(word))) return false;
  const english = words.filter(word => ENGLISH_ONLY.has(word)).length;
  return english >= 2 || (english === 1 && words.length <= 4);
}
export function writtenLanguage(text, languages = []) {
  const chosen = Array.isArray(languages) ? languages : [];
  if (chosen.length === 1) return chosen[0];
  if ((!chosen.length || chosen.includes('en')) && soundsEnglish(text)) return 'en';
  const others = chosen.filter(code => code !== 'en');
  return others.length === 1 ? others[0] : 'auto';
}
