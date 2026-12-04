import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { speak, stopSpeaking, voiceInfo } from "../lib/voice";
import { onLive, useStore } from "../lib/store";
import { bouncy, Icon } from "./ui";

type Phase = "idle" | "listening" | "sending" | "waiting" | "speaking";

type SR = {
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<{ isFinal?: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  continuous: boolean; interimResults: boolean; lang: string;
};

const browserSR = (): (new () => SR) | undefined =>
  (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;

export function useLiveCall({ chatKey, botVoice, onSendText, onStop, busy }: {
  chatKey: string; botVoice?: string; onSendText: (t: string) => void; onStop: () => void; busy: boolean;
}) {
  const [active, setActive] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const sr = useRef<SR | null>(null);
  const restart = useRef(true);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const hangUp = useCallback(() => {
    restart.current = false;
    sr.current?.abort();
    sr.current = null;
    stopSpeaking();
    setActive(false);
    setPhase("idle");
    setLevel(0);
  }, []);

  const listen = useCallback(() => {
    if (!restart.current) return;
    const Ctor = browserSR();
    if (!Ctor) {
      setError("Voice calls need speech recognition in this browser");
      return;
    }
    setError("");
    setPhase("listening");
    const s = new Ctor();
    s.continuous = false;
    s.interimResults = true;
    s.lang = navigator.language;
    s.onresult = (e) => {
      if (!restart.current) return;
      let final = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
      }
      final = final.trim();
      if (!final) return;
      // Barge-in: interrupt the bot if it is still talking or thinking.
      if (busyRef.current) {
        stopSpeaking();
        onStop();
      }
      setPhase("sending");
      onSendText(final);
      setPhase("waiting");
    };
    s.onend = () => {
      sr.current = null;
      if (restart.current && !busyRef.current) {
        // brief pause then listen again
        setTimeout(() => { if (restart.current) listen(); }, 280);
      }
    };
    s.onerror = () => { if (restart.current) setPhase("listening"); };
    try {
      s.start();
      sr.current = s;
    } catch {
      setError("Couldn't start the microphone");
    }
  }, [chatKey, onSendText, onStop]);

  const start = useCallback(() => {
    restart.current = true;
    setActive(true);
    setError("");
    listen();
  }, [listen]);

  // When the bot finishes a reply during a call, speak it then resume listening.
  useEffect(() => {
    if (!active) return;
    return onLive((e) => {
      if (e.type !== "message_done" || e.data.role !== "bot") return;
      const key = e.groupId ? "g:" + e.groupId : e.botId;
      if (key !== chatKey) return;
      const text = e.data.content?.trim();
      if (!text) {
        setPhase("listening");
        return;
      }
      setPhase("speaking");
      sr.current?.abort();
      speak(text, botVoice).then(() => {
        if (!restart.current) return;
        setPhase("listening");
        listen();
      }).catch(() => {
        if (!restart.current) return;
        setPhase("listening");
        listen();
      });
    });
  }, [active, botVoice, chatKey, listen]);

  useEffect(() => {
    if (!active) return;
    if (busy) setPhase((p) => (p === "listening" || p === "sending" ? "waiting" : p));
  }, [active, busy]);

  useEffect(() => () => { restart.current = false; sr.current?.abort(); stopSpeaking(); }, []);

  // Soft level pulse while listening (no analyser required for OS SR).
  useEffect(() => {
    if (phase !== "listening") { setLevel(0); return; }
    const id = setInterval(() => setLevel(0.25 + Math.random() * 0.55), 120);
    return () => clearInterval(id);
  }, [phase]);

  return { active, phase, level, error, start, hangUp, available: !!browserSR() };
}

export type LiveCallApi = ReturnType<typeof useLiveCall>;

export function LiveCallButton({ call }: { call: LiveCallApi }) {
  if (!call.available) return null;
  return (
    <motion.button
      whileTap={{ scale: 0.88 }} transition={bouncy}
      onClick={() => (call.active ? call.hangUp() : call.start())}
      className={`relative size-[34px] rounded-full grid place-items-center cursor-pointer transition-colors duration-[120ms] ${
        call.active ? "bg-[var(--live,#e11)] text-white" : "text-ink-3 hover:text-ink hover:bg-hover"
      }`}
      aria-label={call.active ? "End call" : "Start voice call"}
      title={call.active ? "End call" : "Voice call"}
    >
      {call.active && call.phase === "listening" && (
        <motion.span className="absolute inset-0 rounded-full bg-live/30" animate={{ scale: 1 + call.level * 0.8 }} transition={{ duration: 0.1 }} />
      )}
      <span className="relative [&_svg]:size-4"><Icon.waveform /></span>
    </motion.button>
  );
}

export function LiveCallOverlay({ call }: { call: LiveCallApi }) {
  const label =
    call.phase === "listening" ? "Listening…"
      : call.phase === "waiting" || call.phase === "sending" ? "Thinking…"
        : call.phase === "speaking" ? "Speaking…"
          : "On a call";
  // Prefetch voice capability (server TTS preferred when configured).
  useEffect(() => { voiceInfo(); }, []);
  const bot = useStore((s) => s.bots.find((b) => b.id === s.activeId));

  return (
    <div className="mb-3 max-w-[720px] mx-auto rounded-2xl hairline bg-surface px-4 py-3 flex items-center gap-3">
      <div className="size-10 rounded-full bg-live/15 grid place-items-center text-live [&_svg]:size-5"><Icon.waveform /></div>
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-medium truncate">{bot?.name ?? "Call"}</div>
        <div className="text-[12.5px] text-ink-3">{call.error || label}</div>
      </div>
      <button type="button" onClick={call.hangUp}
        className="h-9 px-3 rounded-full bg-danger text-white text-[13px] cursor-pointer">Hang up</button>
    </div>
  );
}
