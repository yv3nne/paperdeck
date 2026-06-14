import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/AppStore';
import { ipc, paperUrl } from '../lib/ipc';
import { Latex } from './Latex';

/**
 * Global audiobook player. Mounted once at the app root so playback keeps
 * going while you move between Reader, Synthesis, etc. Chains the per-segment
 * audio files (switching voices for dialogue), with adjustable speed and an
 * openable transcript.
 */

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

export function AudioPlayerHost() {
  const { audiobook, audiobookIndex, setAudiobookIndex, stopAudiobook, toast } = useStore();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(true);
  const [rate, setRate] = useState(1);
  const [transcript, setTranscript] = useState(false);

  const seg = audiobook?.segments[audiobookIndex];

  // Apply playback rate whenever it changes or a new segment loads.
  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate, audiobookIndex, audiobook]);

  // Auto-play each new segment.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !seg) return;
    el.playbackRate = rate;
    if (playing) void el.play().catch(() => undefined);
  }, [audiobookIndex, audiobook]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!audiobook || !seg) return null;

  const atEnd = audiobookIndex >= audiobook.segments.length - 1;

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play();
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const exportTxt = async () => {
    const body = audiobook.segments
      .map((s) => (s.speaker ? `Host ${s.speaker}: ${s.text}` : s.text))
      .join('\n\n');
    const path = await ipc.dialog.saveFile(`${audiobook.title.slice(0, 40)}.txt`, body);
    if (path) toast(`Transcript saved → ${path}`);
  };

  return (
    <>
      <div className="audiobar">
        <audio
          ref={audioRef}
          src={paperUrl(seg.audioPath)}
          onEnded={() => {
            if (!atEnd) setAudiobookIndex(audiobookIndex + 1);
            else setPlaying(false);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
        <span className="audiotitle">
          🎧 {audiobook.mode === 'dialogue' ? 'Podcast' : 'Audiobook'} ·{' '}
          {audiobook.title.slice(0, 48)}
          {seg.speaker && <span className="speaker"> · Host {seg.speaker}</span>}
        </span>
        <button className="small" onClick={() => setAudiobookIndex(Math.max(0, audiobookIndex - 1))} disabled={audiobookIndex === 0}>
          ⏮
        </button>
        <button className="small" onClick={togglePlay}>
          {playing ? '⏸' : '▶️'}
        </button>
        <button className="small" onClick={() => !atEnd && setAudiobookIndex(audiobookIndex + 1)} disabled={atEnd}>
          ⏭
        </button>
        <span className="small muted">
          {audiobookIndex + 1}/{audiobook.segments.length}
        </span>
        <select
          className="small"
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          title="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button className="small" onClick={() => setTranscript(true)}>
          📄 Transcript
        </button>
        <button className="small" onClick={stopAudiobook}>
          ✕
        </button>
      </div>

      {transcript && (
        <div className="modal-backdrop" onClick={() => setTranscript(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 style={{ flex: 1 }}>Transcript — {audiobook.title}</h2>
              <button className="small" onClick={() => void exportTxt()}>
                ⬇ Export .txt
              </button>
            </div>
            {audiobook.segments.map((s, i) => (
              <div
                key={i}
                className={`card ${i === audiobookIndex ? 'active' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setAudiobookIndex(i)}
              >
                {s.speaker && <strong className="speaker">Host {s.speaker}: </strong>}
                <Latex text={s.text} />
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
