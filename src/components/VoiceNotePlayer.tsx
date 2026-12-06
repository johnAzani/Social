"use client";

import React, { useEffect, useRef, useState } from "react";
import { Play, Pause } from "lucide-react";

const BAR_COUNT = 44;

/**
 * Playback preview for a recorded voice note (before it is uploaded).
 * Decodes the blob client-side to draw real waveform peaks, seekable by tap.
 * Falls back to synthetic bars if decoding fails (some containers are opaque until played).
 */
export default function VoiceNotePlayer({
  url,
  durationSec,
  dark,
}: {
  url: string;
  durationSec: number;
  dark?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [curSec, setCurSec] = useState(0);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  // Decode real loudness peaks for the waveform
  useEffect(() => {
    let cancelled = false;
    const synthetic = () =>
      Array.from({ length: BAR_COUNT }, (_, i) => 0.3 + 0.6 * Math.abs(Math.sin(i * 1.9 + 2.1) * Math.cos(i * 0.55 + 0.4)));
    (async () => {
      try {
        const res = await fetch(url);
        const buf = await res.arrayBuffer();
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) {
          if (!cancelled) setPeaks(synthetic());
          return;
        }
        const ctx = new Ctor();
        try {
          const audio = await ctx.decodeAudioData(buf);
          const channel = audio.getChannelData(0);
          const block = Math.max(1, Math.floor(channel.length / BAR_COUNT));
          const raw: number[] = [];
          for (let i = 0; i < BAR_COUNT; i++) {
            let sum = 0;
            let count = 0;
            for (let j = i * block; j < Math.min((i + 1) * block, channel.length); j += 16) {
              sum += Math.abs(channel[j]);
              count++;
            }
            raw.push(count ? sum / count : 0);
          }
          const max = Math.max(...raw, 0.0001);
          if (!cancelled) setPeaks(raw.map((v) => 0.16 + 0.84 * (v / max)));
        } finally {
          void ctx.close();
        }
      } catch {
        if (!cancelled) setPeaks(synthetic());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause();
      setPlaying(false);
      return;
    }
    try {
      await a.play();
      setPlaying(true);
    } catch {
      // playback blocked — nothing to do
    }
  };

  const handleTime = () => {
    const a = audioRef.current;
    if (!a) return;
    setCurSec(a.currentTime);
    const total = durationSec > 0 ? durationSec : a.duration || 0;
    setProgress(total > 0 ? Math.min(1, a.currentTime / total) : 0);
  };

  const seek = (fraction: number) => {
    const a = audioRef.current;
    const f = Math.min(1, Math.max(0, fraction));
    if (a && durationSec > 0) a.currentTime = f * durationSec;
    setProgress(f);
    setCurSec(f * durationSec);
  };

  const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
  const bars = peaks || Array(BAR_COUNT).fill(0.42) as number[];

  return (
    <div className="flex items-center gap-2.5">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onTimeUpdate={handleTime}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
          setCurSec(0);
          if (audioRef.current) audioRef.current.currentTime = 0;
        }}
      />
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
        className="w-10 h-10 shrink-0 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center active:scale-95 transition"
      >
        {playing ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 ml-0.5" fill="currentColor" />}
      </button>
      <div className="flex-1 min-w-0">
        <div
          role="slider"
          aria-label="Seek voice note"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
          className="flex h-8 items-center gap-[2px] cursor-pointer select-none touch-none"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            seek((e.clientX - rect.left) / rect.width);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seek(progress + 0.08);
            if (e.key === "ArrowLeft") seek(progress - 0.08);
          }}
        >
          {bars.map((p, i) => {
            const active = i / BAR_COUNT < progress;
            return (
              <span
                key={i}
                className={`flex-1 rounded-full transition-colors duration-75 ${
                  active ? "bg-emerald-400" : dark ? "bg-zinc-700" : "bg-zinc-300"
                }`}
                style={{ height: `${Math.max(14, p * 100)}%` }}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[9px] tabular-nums text-emerald-200/70 mt-0.5">
          <span>{fmt(curSec)}</span>
          <span>{fmt(durationSec)}</span>
        </div>
      </div>
    </div>
  );
}
