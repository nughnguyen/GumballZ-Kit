import { useEffect, useMemo, useRef, useState } from 'react';
import { choiceInput, numberInput, textInput, useWorkspaceWebMcp } from './webmcp.js';
import { INSTRUMENT_TUNINGS, detectPitchAutocorrelation, frequencyToNote, midiToFrequency } from './engines/tuner-dsp.js';

export function InstrumentTuner({ tool }) {
  const [a4, setA4] = useState(440);
  const [tuning, setTuning] = useState(Object.keys(INSTRUMENT_TUNINGS)[0]);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState('');
  const [reading, setReading] = useState(() => frequencyToNote(440, 440));
  const [playingNote, setPlayingNote] = useState('');

  const audioCtxRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);

  const strings = useMemo(() => (INSTRUMENT_TUNINGS[tuning] || []).map((s) => ({
    ...s,
    hz: Number(midiToFrequency(s.midi, a4).toFixed(2)),
  })), [tuning, a4]);

  function stopMic() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setListening(false);
  }

  useEffect(() => () => {
    stopMic();
    audioCtxRef.current?.close?.().catch(() => {});
  }, []);

  async function startMic() {
    setMicError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = audioCtxRef.current || new Ctx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(analyser);
      streamRef.current = stream;
      setListening(true);

      const buf = new Float32Array(analyser.fftSize);
      const loop = () => {
        analyser.getFloatTimeDomainData(buf);
        const hz = detectPitchAutocorrelation(buf, ctx.sampleRate);
        if (hz) setReading(frequencyToNote(hz, a4));
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setMicError(e?.message || 'Microphone access was denied.');
    }
  }

  function playTone(hz, label) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = audioCtxRef.current || new Ctx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.45);
      setPlayingNote(label);
      setReading(frequencyToNote(hz, a4));
      setTimeout(() => setPlayingNote(''), 1400);
    } catch { /* AudioContext optional */ }
  }

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Action to run', ['analyze_frequency', 'get_tuning']),
      frequencyHz: numberInput('Frequency in Hz (for analyze_frequency)', 20, 4000, false),
      a4Reference: numberInput('A4 reference pitch in Hz', 415, 466, false),
      tuningPreset: choiceInput('Instrument tuning preset', Object.keys(INSTRUMENT_TUNINGS)),
    },
    { required: ['action'], readOnly: true },
    ({ action, frequencyHz = 440, a4Reference = 440, tuningPreset }) => {
      const refHz = Number(a4Reference) || 440;
      setA4(refHz);
      if (tuningPreset && INSTRUMENT_TUNINGS[tuningPreset]) setTuning(tuningPreset);
      if (action === 'get_tuning') {
        const key = tuningPreset || tuning;
        const list = (INSTRUMENT_TUNINGS[key] || []).map((s) => ({
          ...s,
          hz: Number(midiToFrequency(s.midi, refHz).toFixed(2)),
        }));
        return { status: 'ok', tuning: key, a4Reference: refHz, strings: list };
      }
      const note = frequencyToNote(Number(frequencyHz) || 440, refHz);
      setReading(note);
      return { status: 'ok', ...note };
    },
  );

  const centsPos = Math.max(-50, Math.min(50, reading?.cents ?? 0));
  const meterLeft = `${50 + centsPos}%`;

  return (
    <div className="workspace-grid">
      <div className="panel stack">
        <div className="section-title">
          <h2>Chromatic Tuner</h2>
          <button type="button" className={listening ? 'btn' : 'btn accent'} onClick={listening ? stopMic : startMic}>
            {listening ? 'Stop Microphone' : 'Start Microphone'}
          </button>
        </div>
        {micError && <p style={{ color: 'var(--danger, #ef4444)' }}>{micError}</p>}

        <div style={{ textAlign: 'center', padding: '20px 12px', border: '1px solid var(--rule)', borderRadius: 12, background: 'var(--input)' }}>
          <div style={{ fontSize: 56, fontWeight: 700, lineHeight: 1.1, color: reading?.inTune ? '#22c55e' : 'var(--ink)' }}>
            {reading ? reading.note : '—'}
          </div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 15, marginTop: 6 }}>
            {reading ? `${reading.frequencyHz} Hz (target ${reading.targetHz} Hz · ${reading.cents > 0 ? '+' : ''}${reading.cents}¢)` : 'Play a note or pick a reference string'}
          </div>
          <div style={{ position: 'relative', height: 14, margin: '18px auto 6px', maxWidth: 360, background: 'var(--surface)', border: '1px solid var(--rule)', borderRadius: 999 }}>
            <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, background: '#22c55e', transform: 'translateX(-1px)' }} />
            <div style={{ position: 'absolute', left: meterLeft, top: -3, width: 12, height: 18, borderRadius: 4, background: reading?.inTune ? '#22c55e' : 'var(--accent)', transform: 'translateX(-6px)' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', maxWidth: 360, margin: '0 auto', fontSize: 11, opacity: 0.7 }}>
            <span>-50¢ Flat</span>
            <span>In Tune</span>
            <span>+50¢ Sharp</span>
          </div>
        </div>

        <label className="field">
          <span>A4 Reference Pitch ({a4} Hz)</span>
          <input type="range" min="415" max="466" step="1" value={a4} onChange={(e) => setA4(Number(e.target.value))} />
        </label>
      </div>

      <div className="panel stack">
        <div className="section-title"><h2>Reference Tones & Presets</h2></div>
        <label className="field">
          <span>Instrument Tuning</span>
          <select value={tuning} onChange={(e) => setTuning(e.target.value)}>
            {Object.keys(INSTRUMENT_TUNINGS).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <div className="stack" style={{ gap: 8 }}>
          {strings.map((s) => (
            <button key={s.string} type="button" className="btn" style={{ justifyContent: 'space-between' }} onClick={() => playTone(s.hz, s.note)}>
              <span><strong>{s.string}</strong> · {s.note}</span>
              <span style={{ fontFamily: 'var(--mono)' }}>{playingNote === s.note ? 'Playing…' : `${s.hz} Hz`}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TextToSpeechStudio({ tool }) {
  const [textVal, setTextVal] = useState('GumballZ runs completely locally in your browser. Your words stay on your device.');
  const [voices, setVoices] = useState([]);
  const [voiceUri, setVoiceUri] = useState('');
  const [rate, setRate] = useState(1);
  const [pitch, setPitch] = useState(1);
  const [volume, setVolume] = useState(1);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    if (!synth) return;
    const refresh = () => {
      const localList = (synth.getVoices() || []).filter((v) => v.localService === true);
      setVoices(localList);
      setVoiceUri((prev) => {
        if (prev && localList.some((v) => v.voiceURI === prev)) return prev;
        const preferred = localList.find((v) => v.default) || localList[0];
        return preferred ? preferred.voiceURI : '';
      });
    };
    refresh();
    synth.onvoiceschanged = refresh;
    return () => {
      synth.cancel();
      synth.onvoiceschanged = null;
    };
  }, []);

  function speak(overrideText) {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    if (!synth) {
      setStatusMsg('SpeechSynthesis API is not available in this browser.');
      return;
    }
    const picked = voices.find((v) => v.voiceURI === voiceUri && v.localService === true);
    if (!picked) {
      setStatusMsg('No offline local OS voice is available in this browser. Cloud voices are blocked to keep your text on this device.');
      return;
    }
    const content = String(overrideText ?? textVal).trim();
    if (!content) return;
    synth.cancel();
    const utt = new SpeechSynthesisUtterance(content);
    utt.voice = picked;
    utt.rate = rate;
    utt.pitch = pitch;
    utt.volume = volume;
    utt.onstart = () => { setSpeaking(true); setPaused(false); setStatusMsg('Speaking locally…'); };
    utt.onend = () => { setSpeaking(false); setPaused(false); setStatusMsg('Finished.'); };
    utt.onerror = (e) => { setSpeaking(false); setPaused(false); setStatusMsg(`Speech stopped: ${e.error || 'error'}`); };
    synth.speak(utt);
  }

  function togglePause() {
    const synth = window.speechSynthesis;
    if (!synth) return;
    if (paused) { synth.resume(); setPaused(false); }
    else { synth.pause(); setPaused(true); }
  }

  function stop() {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    setPaused(false);
    setStatusMsg('Stopped.');
  }

  const wordCount = useMemo(() => (textVal.trim() ? textVal.trim().split(/\s+/).length : 0), [textVal]);
  const estSeconds = Math.round((wordCount / (155 * rate)) * 60);

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Action', ['stage_text', 'list_voices', 'stop']),
      text: textInput('Text to stage for local speech synthesis'),
      rate: numberInput('Speech rate (0.5 to 2.0)', 0.5, 2, false),
      pitch: numberInput('Voice pitch (0.5 to 2.0)', 0.5, 2, false),
    },
    { required: ['action'], readOnly: false },
    ({ action, text: nextText, rate: nextRate, pitch: nextPitch }) => {
      if (action === 'stop') {
        stop();
        return { status: 'ok', message: 'Speech stopped.' };
      }
      if (action === 'list_voices') {
        return {
          status: 'ok',
          voiceCount: voices.length,
          voices: voices.slice(0, 25).map((v) => ({ name: v.name, lang: v.lang, localService: v.localService })),
        };
      }
      if (typeof nextText === 'string') setTextVal(nextText);
      if (nextRate != null) setRate(Number(nextRate));
      if (nextPitch != null) setPitch(Number(nextPitch));
      const wc = (nextText ?? textVal).trim().split(/\s+/).filter(Boolean).length;
      const r = nextRate != null ? Number(nextRate) : rate;
      return {
        status: 'ok',
        stagedWords: wc,
        estimatedSeconds: Math.round((wc / (155 * r)) * 60),
        availableVoices: voices.length,
        message: 'Text staged in Text-to-Speech Studio. Click Speak to play audio locally.',
      };
    },
  );

  return (
    <div className="workspace-grid">
      <div className="panel stack">
        <div className="section-title">
          <h2>Script Input</h2>
          <span style={{ fontSize: 12, opacity: 0.75 }}>{wordCount} words · ~{estSeconds}s</span>
        </div>
        <textarea rows={8} value={textVal} onChange={(e) => setTextVal(e.target.value)} placeholder="Type or paste text to read aloud locally..." />
        <div className="form-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn accent" disabled={voices.length === 0} onClick={() => speak()}>Speak</button>
          <button type="button" className="btn" disabled={!speaking} onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
          <button type="button" className="btn" disabled={!speaking && !paused} onClick={stop}>Stop</button>
        </div>
        {voices.length === 0 && (
          <p style={{ fontSize: 13, opacity: 0.85 }}>
            No offline local OS voices are installed in this browser. Cloud-backed voices are disabled so your text never leaves this device.
          </p>
        )}
        {statusMsg && <p style={{ fontSize: 13, opacity: 0.85 }}>{statusMsg}</p>}
      </div>

      <div className="panel stack">
        <div className="section-title"><h2>Voice & Delivery Controls</h2></div>
        <label className="field">
          <span>Local Offline OS Voice ({voices.length} available)</span>
          <select value={voiceUri} disabled={voices.length === 0} onChange={(e) => setVoiceUri(e.target.value)}>
            {voices.length === 0 && <option value="">No local offline voice installed</option>}
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang}) · Offline
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Speed / Rate ({rate.toFixed(2)}×)</span>
          <input type="range" min="0.5" max="2" step="0.05" value={rate} onChange={(e) => setRate(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Pitch ({pitch.toFixed(2)})</span>
          <input type="range" min="0.5" max="2" step="0.05" value={pitch} onChange={(e) => setPitch(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Volume ({Math.round(volume * 100)}%)</span>
          <input type="range" min="0" max="1" step="0.05" value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
        </label>
      </div>
    </div>
  );
}
