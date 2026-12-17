import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { InterviewSession } from '../types/interview';
import { formatDuration } from '../utils/audio';

interface ScorecardViewProps {
  session: InterviewSession;
  isAnalyzing: boolean;
  analysisError: string | null;
  onRetryAnalysis: (sessionId: string) => Promise<void>;
  onPracticeAgain: (session: InterviewSession) => void;
  onViewHistory: () => void;
}

function getHireSignalStyle(signal: string): string {
  switch (signal) {
    case 'Strong Hire':
    case 'Hire':
      return 'text-emerald-700';
    case 'Leaning Hire':
      return 'text-blue-700';
    case 'Leaning No':
      return 'text-amber-700';
    default:
      return 'text-red-700';
  }
}

function getSeverityStyle(severity: 'High' | 'Medium' | 'Low'): string {
  switch (severity) {
    case 'High':
      return 'text-red-700';
    case 'Medium':
      return 'text-amber-700';
    default:
      return 'text-slate-600';
  }
}

export const ScorecardView: React.FC<ScorecardViewProps> = ({
  session,
  isAnalyzing,
  analysisError,
  onRetryAnalysis,
  onPracticeAgain,
  onViewHistory,
}) => {
  const [showTranscript, setShowTranscript] = useState(false);

  if (isAnalyzing) {
    return (
      <div className="mx-auto w-full max-w-5xl px-6 py-10">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="flex items-center gap-3">
            <RefreshCw className="h-5 w-5 animate-spin text-blue-700" />
            <div>
              <h1 className="font-display text-xl font-semibold text-slate-900">
                Evaluating your interview performance
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Reviewing {session.transcript.length} transcript turns against {session.companyName}{' '}
                expectations for {session.difficulty} level...
              </p>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-4">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-24 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
          <div className="mt-6 h-36 animate-pulse rounded-lg bg-slate-100" />
        </div>
      </div>
    );
  }

  const scorecard = session.scorecard;

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <button
            type="button"
            onClick={onViewHistory}
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Past Sessions
          </button>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{session.companyName}</span>
            <span aria-hidden="true">·</span>
            <span>{session.interviewType}</span>
            <span aria-hidden="true">·</span>
            <span>{session.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDuration(session.durationSeconds)}</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900">
            {session.roleTitle || `${session.companyName} Mock Interview`} — Debrief Scorecard
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onPracticeAgain(session)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            Practice Again
          </button>
        </div>
      </div>

      {analysisError && (
        <div
          role="alert"
          className="mb-6 flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <span>{analysisError}</span>
          </div>
          <button
            type="button"
            onClick={() => void onRetryAnalysis(session.id)}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Analysis
          </button>
        </div>
      )}

      {!scorecard ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-800">
            Scorecard has not been generated for this session yet.
          </p>
          <button
            type="button"
            onClick={() => void onRetryAnalysis(session.id)}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" />
            Generate Scorecard
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Overall Score & Executive Summary */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[220px_1fr] md:items-center">
              <div className="border-b border-slate-100 pb-5 md:border-b-0 md:border-r md:pb-0 md:pr-6">
                <span className="block text-xs font-medium text-slate-500">Overall Score</span>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="font-mono text-4xl font-semibold text-slate-900 tabular-nums">
                    {scorecard.overallScore}
                  </span>
                  <span className="font-mono text-sm text-slate-400">/ 100</span>
                </div>
                <div className="mt-2 flex items-center gap-2 text-sm font-semibold">
                  <span className="text-slate-500 font-normal">Signal:</span>
                  <span className={getHireSignalStyle(scorecard.hireSignal)}>
                    {scorecard.hireSignal}
                  </span>
                </div>
              </div>

              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Committee Summary
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  {scorecard.executiveSummary}
                </p>
              </div>
            </div>

            {scorecard.dimensionScores.length > 0 && (
              <div className="mt-6 grid grid-cols-1 gap-5 border-t border-slate-100 pt-6 sm:grid-cols-2 lg:grid-cols-4">
                {scorecard.dimensionScores.map((dim) => (
                  <div key={dim.name}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">{dim.name}</span>
                      <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {dim.score}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-blue-700"
                        style={{ width: `${Math.max(4, Math.min(100, dim.score))}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">{dim.rationale}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Strengths & Gaps */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Key Strengths
                </h2>
              </div>

              <div className="mt-4 divide-y divide-slate-100">
                {scorecard.keyStrengths.map((item, idx) => (
                  <div key={idx} className="py-3.5 first:pt-0 last:pb-0">
                    <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">{item.evidence}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3.5">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Gaps & Weak Answers
                </h2>
              </div>

              <div className="mt-4 divide-y divide-slate-100">
                {scorecard.gapsAndWeakAnswers.map((gap, idx) => (
                  <div key={idx} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">{gap.question}</h3>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap shrink-0 ${getSeverityStyle(gap.severity)}`}
                      >
                        {gap.severity} impact
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Your answer: {gap.candidateAnswerSummary}
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{gap.issue}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Suggested Improved Responses */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3.5">
              <Sparkles className="h-4 w-4 text-blue-700" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Suggested Improved Responses for Tough Questions
              </h2>
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {scorecard.improvedResponses.map((item, idx) => (
                <div key={idx} className="py-5 first:pt-0 last:pb-0">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    {item.question}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Why this probed deeply: {item.whyItWasTough}
                  </p>
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                    <span className="mb-1 block text-xs font-semibold text-blue-800">
                      Model Spoken Response
                    </span>
                    <p className="text-sm leading-relaxed text-slate-800">
                      {item.suggestedResponse}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Collapsible Full Transcript */}
          <section className="rounded-xl border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="flex w-full items-center justify-between px-6 py-4 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <MessageSquareText className="h-4 w-4 text-slate-500" />
                <span className="font-display text-sm font-semibold text-slate-900">
                  Full Interview Transcript
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  ({session.transcript.length} turns)
                </span>
              </div>
              {showTranscript ? (
                <ChevronUp className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              )}
            </button>

            {showTranscript && (
              <div className="border-t border-slate-100 px-6 py-5 space-y-4">
                {session.transcript.length === 0 ? (
                  <p className="text-sm text-slate-500">No spoken turns were recorded.</p>
                ) : (
                  session.transcript.map((turn) => (
                    <div key={turn.id} className="text-sm">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-800">
                          {turn.speaker === 'interviewer'
                            ? `${session.companyName} Interviewer`
                            : 'Candidate'}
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
                      <p className="mt-1 leading-relaxed text-slate-700">{turn.text}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
