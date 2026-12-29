const { languages: SPEECH_LANGUAGES } = require('./native-speech.json');

function normalizeLanguages(value) {
  if (!Array.isArray(value) || value.length > SPEECH_LANGUAGES.length || !value.every(code => SPEECH_LANGUAGES.includes(code))) return null;
  const chosen = SPEECH_LANGUAGES.filter(code => value.includes(code));
  return chosen.length === SPEECH_LANGUAGES.length ? [] : chosen;
}

module.exports = { SPEECH_LANGUAGES, normalizeLanguages };
