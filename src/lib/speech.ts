/**
 * Hebrew dictation. Where the browser's own speech recognition works (Chrome, Android) it is used, live. On the
 * iPhone and iPad it is not: in an app added to the home screen Safari refuses it, and elsewhere it stops by itself,
 * so there (and wherever the browser's one fails) the phone records instead and the server writes the recording out
 * (Gemini, `POST /api/ai/transcribe`) when Yaal taps to finish.
 */
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api.ts';
import { blobToBase64 } from './image.ts';
import { useFeatures } from './features.ts';
import { SPEECH_RATE, downsample, encodeWav, peakLevel } from '../core/wav.ts';
import { toast } from '../components/Toast.tsx';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function speechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}

/** iPhone and iPad (an iPad says it is a Mac, but has a touch screen) */
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
const canRecord = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** The browser's recognition failed in a way that will repeat (refused, no service): record from now on */
let nativeBroken = false;
const BROKEN = new Set(['not-allowed', 'service-not-allowed', 'network', 'language-not-supported', 'audio-capture']);

/** Longest recording sent at once (seconds): about 4 MB */
const MAX_SECONDS = 120;

interface Recorder {
  stop: () => Float32Array;
  rate: number;
  cancel: () => void;
}

/** Starts recording from the microphone; samples are kept until `stop` */
async function startRecording(context: AudioContext): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const source = context.createMediaStreamSource(stream);
  // ScriptProcessor is old but works everywhere, the iPhone included; its output stays silent
  const node = context.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  source.connect(node);
  node.connect(context.destination);
  const close = () => {
    node.onaudioprocess = null;
    source.disconnect();
    node.disconnect();
    for (const t of stream.getTracks()) t.stop();
    void context.close().catch(() => undefined);
  };
  return {
    rate: context.sampleRate,
    stop: () => {
      close();
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      return all;
    },
    cancel: close,
  };
}

/**
 * Dictation into a text field. `onText` gets each finished phrase (live) or the whole recording (once written
 * out). `busy` is true while a recording is being written out.
 */
export function useDictation(onText: (said: string) => void) {
  const ai = useFeatures().ai;
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const recorder = useRef<Recorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handler = useRef(onText);
  handler.current = onText;
  const Speech = speechRecognition();
  const record = ai && canRecord();
  const live = Boolean(Speech) && !isApple() && !nativeBroken;

  useEffect(
    () => () => {
      rec.current?.stop();
      recorder.current?.cancel();
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const finishRecording = async () => {
    const r = recorder.current;
    recorder.current = null;
    if (timer.current) clearTimeout(timer.current);
    setListening(false);
    if (!r) return;
    const samples = downsample(r.stop(), r.rate, SPEECH_RATE);
    if (samples.length < SPEECH_RATE / 2 || peakLevel(samples) < 0.02) return toast('לא נשמע דיבור. מחזיקים את הטלפון קרוב ומדברים.');
    setBusy(true);
    try {
      const wav = encodeWav(samples, SPEECH_RATE);
      const { text } = await api.transcribe(await blobToBase64(new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' })));
      if (text) handler.current(text);
      else toast('לא נשמע דיבור. נסה שוב.');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const startRecorder = async () => {
    // Made in the tap itself: Safari only lets sound start from a tap
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const context = new Context();
    setListening(true);
    try {
      recorder.current = await startRecording(context);
      timer.current = setTimeout(() => void finishRecording(), MAX_SECONDS * 1000);
    } catch {
      setListening(false);
      void context.close().catch(() => undefined);
      toast('אין גישה למיקרופון. מאשרים מיקרופון לאתר בהגדרות הטלפון (Safari, מיקרופון).');
    }
  };

  const startLive = () => {
    if (!Speech) return;
    const r = new Speech();
    r.lang = 'he-IL';
    r.interimResults = false;
    r.continuous = true;
    let done = 0;
    let failed = false;
    r.onresult = (e) => {
      const results = Array.from(e.results);
      const said = results
        .slice(done)
        .map((res) => res[0]?.transcript ?? '')
        .join(' ')
        .trim();
      done = results.length;
      if (said) handler.current(said);
    };
    r.onerror = (e) => {
      if (!e.error || !BROKEN.has(e.error)) return;
      failed = true;
      nativeBroken = true;
    };
    r.onend = () => {
      setListening(false);
      rec.current = null;
      if (failed) toast(record ? 'ההכתבה של הדפדפן לא זמינה כאן. לוחצים שוב: הטלפון יקליט, והטקסט ייכתב בסיום.' : 'ההכתבה לא זמינה בדפדפן הזה.');
    };
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      setListening(false);
      rec.current = null;
      nativeBroken = true;
    }
  };

  const toggle = () => {
    if (busy) return;
    if (listening) {
      if (recorder.current) void finishRecording();
      else rec.current?.stop();
      return;
    }
    if (live) startLive();
    else if (record) void startRecorder();
  };

  return { supported: live || record, listening, busy, toggle };
}

/** What a dictation button says */
export const dictationLabel = (mic: { listening: boolean; busy: boolean }, short = false) =>
  mic.busy ? 'כותב...' : mic.listening ? (short ? 'מקשיב... לסיום' : 'מקשיב... לחץ לסיום') : 'הכתבה';

/** Appends dictated text to what is already typed */
export const appendText = (text: string, said: string) => `${text}${text && !text.endsWith(' ') ? ' ' : ''}${said}`.trim();
