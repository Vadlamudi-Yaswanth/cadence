import React, { useMemo, useState } from 'react';
import { ArrowRight, Mic, Search, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import type { InterviewSession, InterviewType, QuestionLibraryItem } from '../types/interview';
import { formatDuration } from '../utils/audio';

interface HistoryDashboardProps {
  sessions: InterviewSession[];
  questions: QuestionLibraryItem[];
  isLoading: boolean;
  onSelectSession: (session: InterviewSession) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onStartNew: () => void;
  onOpenLibrary: () => void;
}

const FILTER_TYPES: ReadonlyArray<'All' | InterviewType> = [
  'All',
  'Technical',
  'Behavioral',
  'Mixed',
];

export const HistoryDashboard: React.FC<HistoryDashboardProps> = ({
  sessions,
  questions,
  isLoading,
  onSelectSession,
  onDeleteSession,
  onStartNew,
  onOpenLibrary,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'All' | InterviewType>('All');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const scoredSessionsChronological = useMemo(() => {
    return [...sessions]
      .filter((s) => s.scorecard !== null)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [sessions]);

  const metrics = useMemo(() => {
    const count = scoredSessionsChronological.length;
    if (count === 0) {
      return {
        avgScore: null as number | null,
        delta: null as number | null,
        bestScore: null as number | null,
      };
    }
    const scores = scoredSessionsChronological.map((s) => s.scorecard!.overallScore);
    const avgScore = Math.round(scores.reduce((a, b) => a + b, 0) / count);
    const bestScore = Math.max(...scores);
    const delta = count >= 2 ? scores[count - 1] - scores[0] : null;
    return { avgScore, delta, bestScore };
  }, [scoredSessionsChronological]);

  const dimensionAverages = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>();
    for (const s of scoredSessionsChronological) {
      for (const dim of s.scorecard?.dimensionScores || []) {
        const prev = map.get(dim.name) || { total: 0, count: 0 };
        map.set(dim.name, { total: prev.total + dim.score, count: prev.count + 1 });
      }
    }
    return Array.from(map.entries())
      .map(([name, agg]) => ({ name, avg: Math.round(agg.total / agg.count) }))
      .slice(0, 4);
  }, [scoredSessionsChronological]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (typeFilter !== 'All' && s.interviewType !== typeFilter) return false;
      if (!q) return true;
      return (
        s.companyName.toLowerCase().includes(q) ||
        s.roleTitle.toLowerCase().includes(q) ||
        s.difficulty.toLowerCase().includes(q)
      );
    });
  }, [sessions, searchQuery, typeFilter]);

  // SVG chart geometry
  const chartW = 640;
  const chartH = 210;
  const padL = 36;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const chartPoints = scoredSessionsChronological.map((s, idx) => {
    const total = scoredSessionsChronological.length;
    const x = total === 1 ? padL + innerW / 2 : padL + (idx / (total - 1)) * innerW;
    const score = s.scorecard!.overallScore;
    const y = padT + ((100 - score) / 100) * innerH;
    return { x, y, score, session: s };
  });

  const linePath =
    chartPoints.length > 0
      ? chartPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';

  const areaPath =
    chartPoints.length > 1
      ? `${linePath} L ${chartPoints[chartPoints.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${chartPoints[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <div className="mb-6 flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Interview History & Progress
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Review past transcripts, inspect scorecards, and track competency progression over time.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenLibrary}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Question Library ({questions.length})
          </button>
          <button
            type="button"
            onClick={onStartNew}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Mic className="h-4 w-4" />
            New Interview
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="mb-8 grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <span className="block text-xs font-medium text-slate-500">Total Sessions</span>
          <span className="mt-1 block font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {sessions.length}
          </span>
        </div>
        <div className="p-5">
          <span className="block text-xs font-medium text-slate-500">Average Score</span>
          <span className="mt-1 block font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.avgScore !== null ? `${metrics.avgScore} / 100` : '—'}
          </span>
        </div>
        <div className="p-5">
          <span className="block text-xs font-medium text-slate-500">Progress Trend</span>
          <div className="mt-1 flex items-center gap-1.5">
            {metrics.delta === null ? (
              <span className="font-mono text-2xl font-semibold text-slate-400 tabular-nums">—</span>
            ) : (
              <>
                {metrics.delta >= 0 ? (
                  <TrendingUp className="h-5 w-5 text-emerald-600" />
                ) : (
                  <TrendingDown className="h-5 w-5 text-amber-600" />
                )}
                <span
                  className={`font-mono text-2xl font-semibold tabular-nums ${
                    metrics.delta >= 0 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {metrics.delta >= 0 ? `+${metrics.delta}` : metrics.delta} pts
                </span>
              </>
            )}
          </div>
        </div>
        <div className="p-5">
          <span className="block text-xs font-medium text-slate-500">Saved Q&A Items</span>
          <span className="mt-1 block font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {questions.length}
          </span>
        </div>
      </div>

      {/* Progression Chart + Competency Breakdown */}
      {scoredSessionsChronological.length > 0 && (
        <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-[1.45fr_0.95fr]">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Score Progression Over Time
                </h2>
                <p className="text-xs text-slate-500">
                  Chronological overall scores across completed interviews
                </p>
              </div>
              {hoveredIdx !== null && chartPoints[hoveredIdx] && (
                <div className="text-right text-xs">
                  <div className="font-semibold text-slate-900">
                    {chartPoints[hoveredIdx].session.companyName} ·{' '}
                    <span className="font-mono text-blue-700 tabular-nums">
                      {chartPoints[hoveredIdx].score}/100
                    </span>
                  </div>
                  <div className="text-slate-500 font-mono tabular-nums">
                    {new Date(chartPoints[hoveredIdx].session.createdAt).toLocaleDateString()}
                  </div>
                </div>
              )}
            </div>

            <div className="w-full overflow-hidden">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="h-52 w-full"
                role="img"
                aria-label="Interview score progression chart"
              >
                <defs>
                  <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1d4ed8" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {[0, 25, 50, 75, 100].map((tick) => {
                  const y = padT + ((100 - tick) / 100) * innerH;
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        x2={chartW - padR}
                        y1={y}
                        y2={y}
                        stroke="#e2e8f0"
                        strokeDasharray={tick === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-400 text-[10px] font-mono"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {areaPath && <path d={areaPath} fill="url(#scoreAreaGrad)" />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#1d4ed8"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {chartPoints.map((pt, idx) => {
                  const active = hoveredIdx === idx;
                  return (
                    <g
                      key={pt.session.id}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onMouseLeave={() => setHoveredIdx(null)}
                      onClick={() => onSelectSession(pt.session)}
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={active ? 6 : 4.5}
                        fill="#ffffff"
                        stroke="#1d4ed8"
                        strokeWidth={active ? 3 : 2.5}
                      />
                      <text
                        x={pt.x}
                        y={chartH - 8}
                        textAnchor="middle"
                        className="fill-slate-500 text-[10px]"
                      >
                        {pt.session.companyName.slice(0, 10)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Average Competency Profile
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Mean ratings aggregated across your scorecards
            </p>

            <div className="mt-5 space-y-4">
              {dimensionAverages.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Complete an interview to populate dimension averages.
                </p>
              ) : (
                dimensionAverages.map((dim) => (
                  <div key={dim.name}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="font-medium text-slate-800">{dim.name}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {dim.avg}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-blue-700"
                        style={{ width: `${Math.max(4, Math.min(100, dim.avg))}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* Search & Filter Controls */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by company or role..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {FILTER_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                typeFilter === t
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Sessions Table */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="h-16 animate-pulse rounded-lg border border-slate-200 bg-white" />
          ))}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <h2 className="font-display text-base font-semibold text-slate-900">
            No completed interviews yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
            Start a live voice interview to save transcripts, debrief scorecards, and track your
            score trend here.
          </p>
          <button
            type="button"
            onClick={onStartNew}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
          >
            <Mic className="h-4 w-4" />
            Start First Interview
          </button>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-600">
          No sessions match your current filter.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="px-5 py-3">Role & Company</th>
                  <th className="px-5 py-3">Format</th>
                  <th className="px-5 py-3">Signal</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3 text-right">Duration</th>
                  <th className="px-5 py-3 text-right">Score</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSessions.map((session) => (
                  <tr key={session.id} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => onSelectSession(session)}
                        className="text-left group cursor-pointer"
                      >
                        <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                          {session.roleTitle || `${session.companyName} Interview`}
                        </div>
                        <div className="text-xs text-slate-500">{session.companyName}</div>
                      </button>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                      {session.interviewType} · {session.difficulty}
                    </td>
                    <td className="px-5 py-3.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {session.scorecard ? session.scorecard.hireSignal : 'Incomplete'}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {new Date(session.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDuration(session.durationSeconds || 0)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {session.scorecard ? `${session.scorecard.overallScore} / 100` : 'Pending'}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onSelectSession(session)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                        >
                          {session.scorecard ? 'Scorecard' : 'Review'}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${session.companyName} interview`}
                          onClick={() => void onDeleteSession(session.id)}
                          className="rounded p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
