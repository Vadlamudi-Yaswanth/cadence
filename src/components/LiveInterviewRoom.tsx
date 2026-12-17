import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Volume2,
  WifiOff,
} from 'lucide-react';
import type { InterviewSession, TranscriptTurn } from '../types/interview';
import {
  base64PcmToFloat32,
  computeRmsLevel,
  downsampleBuffer,
  float32ToInt16Base64,
  formatDuration,
} from '../utils/audio';

type RoomStatus =
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'disconnected'
  | 'error';

interface LiveInterviewRoomProps {
  session: InterviewSession;
  initialWsToken: string;
  authToken: string;
  onEndInterview: (
    sessionId: string,
    durationSeconds: number,
    transcript: TranscriptTurn[],
  ) => Promise<void>;
  onExitToSetup: () => void;
}

function mergeTurnChunk(
  prev: TranscriptTurn[],
  speaker: 'interviewer' | 'candidate',
  chunk: string,
): TranscriptTurn[] {
  if (!chunk) return prev;
  const next = [...prev];
  const last = next[next.length - 1];
  if (last && last.speaker === speaker) {
    const needsSpace =
      last.text.length > 0 &&
      !/\s$/.test(last.text) &&
      !/^[\s.,!?;:'")\]}]/.test(chunk);
    next[next.length - 1] = {
      ...last,
      text: `${last.text}${needsSpace ? ' ' : ''}${chunk}`,
    };
    return next;
  }
  return [
    ...next,
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      speaker,
      text: chunk.trimStart(),
      timestampMs: Date.now(),
    },
  ];
}

export const LiveInterviewRoom: React.FC<LiveInterviewRoomProps> = ({
  session,
  initialWsToken,
  authToken,
  onEndInterview,
  onExitToSetup,
}) => {
  const [status, setStatus] = useState<RoomStatus>('connecting');
  const [isMuted, setIsMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(session.durationSeconds || 0);
  const [transcript, setTranscript] = useState<TranscriptTurn[]>(session.transcript || []);
  const [micError, setMicError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isEnding, setIsEnding] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [noteInput, setNoteInput] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const wsTokenRef = useRef<string>(initialWsToken);
  const isMutedRef = useRef<boolean>(false);
  const isIntentionalCloseRef = useRef<boolean>(false);
  const elapsedRef = useRef<number>(session.durationSeconds || 0);
  const transcriptRef = useRef<TranscriptTurn[]>(session.transcript || []);

  const micStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const inputLevelRef = useRef<number>(0);
  const outputLevelRef = useRef<number>(0);
  const lastUserSpeechAtRef = useRef<number>(0);
  const statusRef = useRef<RoomStatus>('connecting');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const updateStatus = useCallback((next: RoomStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  useEffect(() => {
    transcriptRef.current = transcript;
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcript]);

  const stopAllPlayback = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    outputLevelRef.current = 0;
  }, []);

  const playAudioChunk = useCallback(
    (base64Pcm: string) => {
      try {
        if (!outputAudioCtxRef.current || outputAudioCtxRef.current.state === 'closed') {
          outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
        }
        const ctx = outputAudioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }

        const samples = base64PcmToFloat32(base64Pcm);
        if (samples.length === 0) return;

        outputLevelRef.current = Math.max(outputLevelRef.current, computeRmsLevel(samples));

        const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
        audioBuffer.copyToChannel(new Float32Array(samples), 0);

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);

        const now = ctx.currentTime;
        const startTime = Math.max(now, nextStartTimeRef.current);
        nextStartTimeRef.current = startTime + audioBuffer.duration;

        activeSourcesRef.current.add(source);
        updateStatus('speaking');

        source.onended = () => {
          activeSourcesRef.current.delete(source);
          if (activeSourcesRef.current.size === 0) {
            outputLevelRef.current = 0;
            if (!isIntentionalCloseRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
              updateStatus(isMutedRef.current ? 'muted' : 'listening');
            }
          }
        };

        source.start(startTime);
      } catch (err) {
        console.error('Audio playback error:', err);
      }
    },
    [updateStatus],
  );

  const teardownAudioInput = useCallback(() => {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }

    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close().catch(() => undefined);
    }
    inputAudioCtxRef.current = null;
    inputLevelRef.current = 0;
  }, []);

  const setupMicrophone = useCallback(async () => {
    setMicError(null);
    teardownAudioInput();

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError(
        'Your browser does not support live microphone capture. You can still type responses below.',
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      micStreamRef.current = stream;

      const audioCtx = new AudioContext({ sampleRate: 16000 });
      inputAudioCtxRef.current = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      // Route through a zero-gain node so onaudioprocess runs without playing mic echo locally
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      processor.onaudioprocess = (event) => {
        const raw = event.inputBuffer.getChannelData(0);
        const level = isMutedRef.current ? 0 : computeRmsLevel(raw);
        inputLevelRef.current = level;

        if (isMutedRef.current) return;

        if (level > 0.08 && statusRef.current === 'listening') {
          lastUserSpeechAtRef.current = Date.now();
        }

        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;

        const resampled = downsampleBuffer(raw, audioCtx.sampleRate, 16000);
        const base64 = float32ToInt16Base64(resampled);
        ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      };

      return true;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setMicError(
          'Microphone permission was denied. Enable microphone access in your browser site settings and click Retry Microphone.',
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setMicError(
          'No microphone device was detected. Connect a microphone and click Retry Microphone, or type responses below.',
        );
      } else {
        setMicError(
          err instanceof Error
            ? `Microphone initialization failed: ${err.message}`
            : 'Unable to access microphone.',
        );
      }
      return false;
    }
  }, [teardownAudioInput]);

  const connectLiveSocket = useCallback(
    async (isReconnect: boolean) => {
      setConnectionError(null);
      updateStatus('connecting');

      if (wsRef.current) {
        isIntentionalCloseRef.current = true;
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
      isIntentionalCloseRef.current = false;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        sessionId: session.id,
        token: wsTokenRef.current,
      });
      if (isReconnect) {
        params.set('reconnect', '1');
      }
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/interview?${params.toString()}`);
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            data?: string;
            text?: string;
            message?: string;
            reason?: string;
          };

          if (msg.type === 'ready') {
            setIsReconnecting(false);
            updateStatus(isMutedRef.current ? 'muted' : 'listening');
          } else if (msg.type === 'audio' && msg.data) {
            playAudioChunk(msg.data);
          } else if (msg.type === 'interrupted') {
            stopAllPlayback();
            updateStatus(isMutedRef.current ? 'muted' : 'listening');
          } else if (msg.type === 'turn_complete') {
            if (activeSourcesRef.current.size === 0) {
              updateStatus(isMutedRef.current ? 'muted' : 'listening');
            }
          } else if (msg.type === 'input_transcript' && msg.text) {
            const text = msg.text;
            setTranscript((prev) => mergeTurnChunk(prev, 'candidate', text));
            if (activeSourcesRef.current.size === 0 && !isMutedRef.current) {
              updateStatus('thinking');
            }
          } else if (msg.type === 'output_transcript' && msg.text) {
            const text = msg.text;
            setTranscript((prev) => mergeTurnChunk(prev, 'interviewer', text));
          } else if (msg.type === 'error') {
            setConnectionError(msg.message || 'An error occurred in the live voice session.');
            updateStatus('error');
          } else if (msg.type === 'session_closed' && !isIntentionalCloseRef.current) {
            setConnectionError(msg.reason || 'Live session disconnected.');
            updateStatus('disconnected');
          }
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onerror = () => {
        if (!isIntentionalCloseRef.current) {
          setConnectionError('WebSocket connection encountered a network error.');
          updateStatus('disconnected');
        }
      };

      ws.onclose = () => {
        if (!isIntentionalCloseRef.current && statusRef.current !== 'error') {
          setConnectionError(
            'The live audio stream disconnected. Your transcript is preserved—reconnect to resume or end to view your scorecard.',
          );
          updateStatus('disconnected');
        }
      };
    },
    [playAudioChunk, session.id, stopAllPlayback, updateStatus],
  );

  // Initialize mic + WebSocket on mount
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      await setupMicrophone();
      if (!cancelled) {
        await connectLiveSocket(false);
      }
    };
    void init();

    return () => {
      cancelled = true;
      isIntentionalCloseRef.current = true;
      stopAllPlayback();
      teardownAudioInput();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
      if (outputAudioCtxRef.current && outputAudioCtxRef.current.state !== 'closed') {
        void outputAudioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [connectLiveSocket, setupMicrophone, stopAllPlayback, teardownAudioInput]);

  // Elapsed timer + periodic duration sync + gentle thinking indicator
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        statusRef.current === 'listening' ||
        statusRef.current === 'speaking' ||
        statusRef.current === 'thinking' ||
        statusRef.current === 'muted'
      ) {
        elapsedRef.current += 1;
        setElapsedSeconds(elapsedRef.current);

        if (elapsedRef.current % 5 === 0 && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'duration', durationSeconds: elapsedRef.current }),
          );
        }

        // If candidate stopped speaking > 1.2s ago and interviewer isn't speaking yet, show Thinking
        if (
          statusRef.current === 'listening' &&
          !isMutedRef.current &&
          lastUserSpeechAtRef.current > 0 &&
          Date.now() - lastUserSpeechAtRef.current > 1200 &&
          activeSourcesRef.current.size === 0
        ) {
          lastUserSpeechAtRef.current = 0;
          updateStatus('thinking');
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [updateStatus]);

  // 60fps acoustic bar visualizer
  useEffect(() => {
    let rafId = 0;
    const bars = 32;
    const smoothed = new Float32Array(bars);

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const width = canvas.clientWidth;
          const height = canvas.clientHeight;
          if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
            canvas.width = width * dpr;
            canvas.height = height * dpr;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, height);

          const currentStatus = statusRef.current;
          const energy =
            currentStatus === 'speaking'
              ? Math.max(0.25, outputLevelRef.current)
              : currentStatus === 'listening'
                ? Math.max(0.06, inputLevelRef.current)
                : currentStatus === 'thinking'
                  ? 0.14
                  : 0.03;

          // Decay output level smoothly between chunks
          outputLevelRef.current *= 0.92;

          const now = performance.now() * 0.004;
          const gap = 4;
          const barWidth = Math.max(2, (width - gap * (bars - 1)) / bars);

          for (let i = 0; i < bars; i++) {
            const centerWeight = 1 - Math.abs(i - (bars - 1) / 2) / (bars / 1.7);
            const wave =
              currentStatus === 'muted' || currentStatus === 'disconnected' || currentStatus === 'error'
                ? 0.06
                : 0.35 + 0.65 * Math.abs(Math.sin(now + i * 0.42));
            const target = Math.max(0.08, Math.min(1, energy * wave * (0.45 + centerWeight * 0.75)));
            smoothed[i] = smoothed[i] * 0.75 + target * 0.25;

            const barH = Math.max(4, smoothed[i] * (height - 8));
            const x = i * (barWidth + gap);
            const y = (height - barH) / 2;

            ctx.fillStyle =
              currentStatus === 'speaking'
                ? '#1d4ed8'
                : currentStatus === 'listening'
                  ? '#0f172a'
                  : currentStatus === 'thinking'
                    ? '#d97706'
                    : '#cbd5e1';

            ctx.beginPath();
            ctx.roundRect(x, y, barWidth, barH, 2);
            ctx.fill();
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);

    if (activeSourcesRef.current.size === 0 && statusRef.current !== 'disconnected' && statusRef.current !== 'error') {
      updateStatus(nextMuted ? 'muted' : 'listening');
    }
  }, [updateStatus]);

  // Keyboard shortcut: M to mute/unmute when not typing in input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key.toLowerCase() === 'm') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleMute]);

  const handleReconnect = async () => {
    setIsReconnecting(true);
    setConnectionError(null);
    try {
      const res = await fetch(`/api/interviews/${session.id}/token`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json()) as { wsToken?: string; error?: string };
      if (!res.ok || !data.wsToken) {
        throw new Error(data.error || 'Could not obtain reconnection token.');
      }
      wsTokenRef.current = data.wsToken;
      if (!micStreamRef.current) {
        await setupMicrophone();
      }
      await connectLiveSocket(true);
    } catch (err) {
      setIsReconnecting(false);
      setConnectionError(err instanceof Error ? err.message : 'Reconnection failed.');
    }
  };

  const handleResetSession = async () => {
    stopAllPlayback();
    setTranscript([]);
    transcriptRef.current = [];
    elapsedRef.current = 0;
    setElapsedSeconds(0);
    await handleReconnect();
  };

  const handleEndClick = async () => {
    if (isEnding) return;
    setIsEnding(true);
    isIntentionalCloseRef.current = true;
    stopAllPlayback();
    teardownAudioInput();

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'end' }));
        wsRef.current.close(1000, 'Interview ended');
      } catch {
        // ignore
      }
    }

    await onEndInterview(session.id, elapsedRef.current, transcriptRef.current);
  };

  const handleSendTextNote = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = noteInput.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setTranscript((prev) => mergeTurnChunk(prev, 'candidate', clean));
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
    setNoteInput('');
    if (activeSourcesRef.current.size === 0) {
      updateStatus('thinking');
    }
  };

  const statusPresentation: Record<
    RoomStatus,
    { label: string; colorClass: string; icon: React.ReactNode }
  > = {
    connecting: {
      label: 'Connecting to studio',
      colorClass: 'text-slate-600 bg-slate-100 border-slate-200',
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-600" />,
    },
    speaking: {
      label: 'Interviewer speaking',
      colorClass: 'text-blue-800 bg-blue-50 border-blue-200',
      icon: <Volume2 className="h-3.5 w-3.5 text-blue-700" />,
    },
    listening: {
      label: 'Listening to you',
      colorClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      icon: <Mic className="h-3.5 w-3.5 text-emerald-700" />,
    },
    thinking: {
      label: 'Interviewer thinking',
      colorClass: 'text-amber-800 bg-amber-50 border-amber-200',
      icon: <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />,
    },
    muted: {
      label: 'Microphone muted',
      colorClass: 'text-slate-700 bg-slate-100 border-slate-200',
      icon: <MicOff className="h-3.5 w-3.5 text-slate-600" />,
    },
    disconnected: {
      label: 'Connection dropped',
      colorClass: 'text-red-800 bg-red-50 border-red-200',
      icon: <WifiOff className="h-3.5 w-3.5 text-red-700" />,
    },
    error: {
      label: 'Session error',
      colorClass: 'text-red-800 bg-red-50 border-red-200',
      icon: <AlertTriangle className="h-3.5 w-3.5 text-red-700" />,
    },
  };

  const currentBadge = statusPresentation[status];

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      {/* Context Header */}
      <div className="mb-6 flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
            <span>{session.companyName}</span>
            <span aria-hidden="true">·</span>
            <span>{session.interviewType}</span>
            <span aria-hidden="true">·</span>
            <span>{session.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>Voice: {session.voiceName}</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900">
            {session.roleTitle || `${session.companyName} Live Interview`}
          </h1>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="text-right">
            <span className="block text-[11px] font-medium text-slate-500">Elapsed</span>
            <span className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {formatDuration(elapsedSeconds)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleEndClick}
            disabled={isEnding}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isEnding ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Generating Scorecard...
              </>
            ) : (
              <>
                <PhoneOff className="h-4 w-4" />
                End Interview
              </>
            )}
          </button>
        </div>
      </div>

      {/* Error & Permission Recovery Banners */}
      {micError && (
        <div
          role="alert"
          className="mb-5 flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{micError}</span>
          </div>
          <button
            type="button"
            onClick={() => void setupMicrophone()}
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Microphone
          </button>
        </div>
      )}

      {connectionError && (
        <div
          role="alert"
          className="mb-5 flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <span>{connectionError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleReconnect()}
              disabled={isReconnecting}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {isReconnecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Reconnect Stream
            </button>
            <button
              type="button"
              onClick={onExitToSetup}
              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-red-800 hover:underline whitespace-nowrap cursor-pointer"
            >
              Back to Setup
            </button>
          </div>
        </div>
      )}

      {/* Main Split Studio */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.15fr] items-stretch">
        {/* Left Stage: Voice Presence & Controls */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div
                className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-semibold ${currentBadge.colorClass}`}
              >
                {currentBadge.icon}
                <span>{currentBadge.label}</span>
              </div>

              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <Headphones className="h-3.5 w-3.5 text-slate-400" />
                Headphones recommended
              </span>
            </div>

            <div className="my-8 flex flex-col items-center justify-center rounded-xl border border-slate-100 bg-slate-50/70 px-6 py-10">
              <canvas
                ref={canvasRef}
                aria-label="Live voice waveform"
                className="h-24 w-full max-w-sm"
              />
              <p className="mt-4 text-center text-xs text-slate-500">
                {status === 'speaking'
                  ? 'Speak naturally at any time to interrupt or clarify.'
                  : status === 'listening'
                    ? 'Speak clearly — the interviewer responds automatically when you pause.'
                    : status === 'thinking'
                      ? 'Formulating next follow-up question...'
                      : status === 'muted'
                        ? 'Your microphone is muted. Press M or click Unmute to speak.'
                        : 'Establishing low-latency audio channel...'}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={toggleMute}
                disabled={isEnding}
                className={`flex min-h-[46px] items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  isMuted
                    ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                {isMuted ? (
                  <>
                    <MicOff className="h-4 w-4" />
                    Unmute Mic (M)
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    Mute Mic (M)
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleResetSession()}
                disabled={isEnding || isReconnecting}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                Reset Session
              </button>
            </div>

            <form onSubmit={handleSendTextNote} className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Send a typed answer or code snippet (optional)..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!noteInput.trim() || status === 'disconnected' || status === 'error'}
                aria-label="Send text note"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white transition-colors hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>

        {/* Right Stage: Live Transcript */}
        <div className="flex h-[520px] flex-col rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-slate-900">Live Transcript</h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {transcript.length} {transcript.length === 1 ? 'turn' : 'turns'}
            </span>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {transcript.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <p className="text-sm font-medium text-slate-700">
                  Waiting for opening question...
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-500">
                  Spoken turns from both the interviewer and your microphone appear here in real
                  time.
                </p>
              </div>
            ) : (
              transcript.map((turn) => {
                const isInterviewer = turn.speaker === 'interviewer';
                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${isInterviewer ? 'items-start' : 'items-end'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {isInterviewer ? `${session.companyName} Interviewer` : 'You'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(turn.timestampMs).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div
                      className={`max-w-[88%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        isInterviewer
                          ? 'border border-slate-200 bg-slate-50 text-slate-900'
                          : 'bg-blue-700 text-white'
                      }`}
                    >
                      {turn.text}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={transcriptEndRef} />
          </div>
        </div>
      </div>
    </div>
  );
};
