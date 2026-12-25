import { browserUtterance, cleanForSpeech, extractSentences, fetchSpeech } from './voice.js';

const CHUNK_CHARS = 300;

let stopCurrent = null;

export function speechChunks(text) {
  const out = [];
  for (const line of cleanForSpeech(text).split('\n')) {
    const { sentences, rest } = extractSentences(line);
    for (const sentence of [...sentences, rest.trim()]) {
      if (!sentence) continue;
      const last = out.length - 1;
      if (last >= 0 && out[last].length + sentence.length < CHUNK_CHARS) out[last] += ' ' + sentence;
      else out.push(sentence);
    }
  }
  return out;
}

function speakChunk(text, voice) {
  return new Promise((resolve) => {
    const utterance = browserUtterance(text, voice);
    utterance.onend = resolve;
    utterance.onerror = resolve;
    window.speechSynthesis.speak(utterance);
  });
}

function playBlob(audio, blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const finish = (settle) => (e) => { URL.revokeObjectURL(url); settle(e); };
    audio.onended = finish(resolve);
    audio.onpause = finish(resolve);
    audio.onerror = finish(() => reject(new Error()));
    audio.src = url;
    audio.play().catch(finish(reject));
  });
}

export function readAloud(text, voice, onEnd) {
  stopCurrent?.();
  const chunks = speechChunks(text);
  const audio = voice.server ? new Audio() : null;
  let stopped = false;

  const stop = (error) => {
    if (stopped) return;
    stopped = true;
    if (stopCurrent === stop) stopCurrent = null;
    if (audio) audio.pause();
    else window.speechSynthesis.cancel();
    onEnd(error);
  };
  stopCurrent = stop;

  const fetchChunk = (i) => {
    const pending = chunks[i] ? fetchSpeech(chunks[i]) : null;
    pending?.catch(() => {});
    return pending;
  };

  async function run() {
    let pending = audio ? fetchChunk(0) : null;
    for (let i = 0; i < chunks.length; i++) {
      if (stopped) return;
      if (!audio) {
        await speakChunk(chunks[i], voice);
        continue;
      }
      const blob = await pending;
      if (stopped) return;
      pending = fetchChunk(i + 1);
      await playBlob(audio, blob);
    }
  }
  run().then(() => stop(), stop);
  return () => stop();
}