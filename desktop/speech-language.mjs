export function speechLanguage(language = 'auto', languages) {
  if (language !== 'auto') return language;
  if (languages === undefined) return 'auto';
  if (!Array.isArray(languages) || !languages.length || languages.length > 100 || languages.some(code => typeof code !== 'string' || !/^[a-z]{2,3}$/.test(code))) {
    throw new Error('Invalid speech language candidates.');
  }
  return languages.length === 1 ? languages[0] : 'auto';
}

export async function detectSpeechLanguage(pipeline, audio, languages, LogitsProcessorList) {
  const config = pipeline.model.generation_config;
  const codes = languages ?? Object.keys(config.lang_to_id || {}).map(token => token.slice(2, -2));
  const candidates = [...new Set(codes)].map(code => [code, config.lang_to_id?.[`<|${code}|>`]]);
  if (!candidates.length || candidates.some(([, id]) => !Number.isInteger(id))) throw new Error('A selected language is not supported by the speech model.');
  const processors = new LogitsProcessorList();
  processors.push((_ids, logits) => {
    const data = logits.data;
    const scores = candidates.map(([, id]) => data[id]);
    if (!scores.some(Number.isFinite)) throw new Error('Could not determine the spoken language. Please try again.');
    data.fill(-Infinity);
    candidates.forEach(([, id], index) => { data[id] = scores[index]; });
    return logits;
  });
  const features = await pipeline.processor(audio.subarray(0, 30 * 16000));
  let tokens;
  try {
    tokens = await pipeline.model.generate({
      inputs: features.input_features,
      decoder_input_ids: [config.decoder_start_token_id],
      max_new_tokens: 1,
      do_sample: false,
      return_timestamps: false,
      return_dict_in_generate: false,
      suppress_tokens: [],
      begin_suppress_tokens: [],
      logits_processor: processors,
    });
    const id = Number(tokens.data[tokens.data.length - 1]);
    const detected = candidates.find(([, token]) => token === id)?.[0];
    if (!detected) throw new Error('Could not determine the spoken language. Please try again.');
    return detected;
  } finally {
    tokens?.dispose();
    features.input_features.dispose();
  }
}
