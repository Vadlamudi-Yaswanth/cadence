import { useCallback, useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { HistoryDashboard } from './components/HistoryDashboard';
import { InterviewSetup } from './components/InterviewSetup';
import { LiveInterviewRoom } from './components/LiveInterviewRoom';
import { ProfileView } from './components/ProfileView';
import { QuestionLibrary } from './components/QuestionLibrary';
import { ScorecardView } from './components/ScorecardView';
import type {
  CreateInterviewInput,
  InterviewSession,
  PublicUser,
  QuestionLibraryItem,
  TranscriptTurn,
  VoiceOption,
} from './types/interview';

type AppView = 'setup' | 'live' | 'scorecard' | 'history' | 'library' | 'profile';

const DEFAULT_VOICES: VoiceOption[] = [
  {
    id: 'Zephyr',
    displayName: 'Zephyr',
    description: 'Bright, articulate, and measured conversational cadence',
    gender: 'Neutral',
    accent: 'American',
  },
  {
    id: 'Charon',
    displayName: 'Charon',
    description: 'Grounded, calm, and authoritative senior interviewer tone',
    gender: 'Male',
    accent: 'American',
  },
  {
    id: 'Kore',
    displayName: 'Kore',
    description: 'Crisp, composed, and attentive professional delivery',
    gender: 'Female',
    accent: 'American',
  },
];

export default function App() {
  // Keep JWT strictly in React state (in-memory only, never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);

  const [view, setView] = useState<AppView>('setup');
  const [voices, setVoices] = useState<VoiceOption[]>(DEFAULT_VOICES);
  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [wsToken, setWsToken] = useState<string>('');
  const [setupPrefill, setSetupPrefill] = useState<Partial<CreateInterviewInput> | null>(null);

  const [isCreating, setIsCreating] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<InterviewSession[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const [questions, setQuestions] = useState<QuestionLibraryItem[]>([]);
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);

  useEffect(() => {
    const loadVoices = async () => {
      try {
        const res = await fetch('/api/voices');
        if (res.ok) {
          const data = (await res.json()) as { voices?: VoiceOption[] };
          if (Array.isArray(data.voices) && data.voices.length > 0) {
            setVoices(data.voices);
          }
        }
      } catch {
        // Use fallback voices
      }
    };
    void loadVoices();
  }, []);

  const fetchUserData = useCallback(async (token: string) => {
    setIsLoadingHistory(true);
    setIsLoadingQuestions(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [sessionsRes, questionsRes] = await Promise.all([
        fetch('/api/interviews', { headers }),
        fetch('/api/questions', { headers }),
      ]);

      if (sessionsRes.ok) {
        const data = (await sessionsRes.json()) as { sessions?: InterviewSession[] };
        if (Array.isArray(data.sessions)) {
          setSessions(data.sessions);
        }
      }
      if (questionsRes.ok) {
        const data = (await questionsRes.json()) as { questions?: QuestionLibraryItem[] };
        if (Array.isArray(data.questions)) {
          setQuestions(data.questions);
        }
      }
    } catch {
      // Retain existing state on transient error
    } finally {
      setIsLoadingHistory(false);
      setIsLoadingQuestions(false);
    }
  }, []);

  const handleAuthenticated = (token: string, user: PublicUser) => {
    setAuthToken(token);
    setCurrentUser(user);
    setView('setup');
    void fetchUserData(token);
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setCurrentUser(null);
    setActiveSession(null);
    setWsToken('');
    setSessions([]);
    setQuestions([]);
    setSetupPrefill(null);
    setView('setup');
  };

  const handleStartInterview = async (input: CreateInterviewInput) => {
    if (!authToken) return;
    setIsCreating(true);
    setSetupError(null);
    try {
      const res = await fetch('/api/interviews', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as {
        session?: InterviewSession;
        wsToken?: string;
        error?: string;
      };
      if (!res.ok || !data.session || !data.wsToken) {
        throw new Error(data.error || 'Could not initialize interview session.');
      }
      setActiveSession(data.session);
      setWsToken(data.wsToken);
      setView('live');
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'Failed to start interview.');
    } finally {
      setIsCreating(false);
    }
  };

  const runScorecardAnalysis = async (
    sessionId: string,
    durationSeconds?: number,
    transcript?: TranscriptTurn[],
  ) => {
    if (!authToken) return;
    setIsAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch(`/api/interviews/${sessionId}/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ durationSeconds, transcript }),
      });
      const data = (await res.json()) as { session?: InterviewSession; error?: string };
      if (!res.ok || !data.session) {
        throw new Error(data.error || 'Failed to generate post-interview scorecard.');
      }
      setActiveSession(data.session);
      await fetchUserData(authToken);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Scorecard generation failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleEndInterview = async (
    sessionId: string,
    durationSeconds: number,
    transcript: TranscriptTurn[],
  ) => {
    if (activeSession) {
      setActiveSession({
        ...activeSession,
        durationSeconds,
        transcript,
        status: 'completed',
      });
    }
    setView('scorecard');
    await runScorecardAnalysis(sessionId, durationSeconds, transcript);
  };

  const handleSelectSession = (session: InterviewSession) => {
    setActiveSession(session);
    setAnalysisError(null);
    setView('scorecard');
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (!authToken) return;
    try {
      const res = await fetch(`/api/interviews/${sessionId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (activeSession?.id === sessionId) {
          setActiveSession(null);
          setView('history');
        }
      }
    } catch {
      // ignore
    }
  };

  const handlePracticeAgain = (session: InterviewSession) => {
    setSetupPrefill({
      companyName: session.companyName,
      roleTitle: session.roleTitle,
      jobDescription: session.jobDescription,
      resumeText: session.resumeText,
      interviewType: session.interviewType,
      difficulty: session.difficulty,
      voiceName: session.voiceName,
    });
    setSetupError(null);
    setView('setup');
  };

  const handleGoToSetup = () => {
    setSetupError(null);
    setView('setup');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              if (currentUser && view !== 'live') handleGoToSetup();
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Cadence
          </a>

          {currentUser && authToken ? (
            <>
              <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 overflow-x-auto">
                <button
                  type="button"
                  disabled={view === 'live'}
                  onClick={handleGoToSetup}
                  className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    view === 'setup'
                      ? 'text-slate-900 underline underline-offset-8 decoration-blue-700 decoration-2'
                      : 'hover:text-slate-900'
                  }`}
                >
                  Interview Setup
                </button>
                <button
                  type="button"
                  disabled={view === 'live'}
                  onClick={() => {
                    void fetchUserData(authToken);
                    setView('history');
                  }}
                  className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    view === 'history' || view === 'scorecard'
                      ? 'text-slate-900 underline underline-offset-8 decoration-blue-700 decoration-2'
                      : 'hover:text-slate-900'
                  }`}
                >
                  History
                </button>
                <button
                  type="button"
                  disabled={view === 'live'}
                  onClick={() => {
                    void fetchUserData(authToken);
                    setView('library');
                  }}
                  className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    view === 'library'
                      ? 'text-slate-900 underline underline-offset-8 decoration-blue-700 decoration-2'
                      : 'hover:text-slate-900'
                  }`}
                >
                  Question Library
                </button>
                <button
                  type="button"
                  disabled={view === 'live'}
                  onClick={() => setView('profile')}
                  className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    view === 'profile'
                      ? 'text-slate-900 underline underline-offset-8 decoration-blue-700 decoration-2'
                      : 'hover:text-slate-900'
                  }`}
                >
                  Profile
                </button>
              </nav>

              <div className="shrink-0">
                <button
                  type="button"
                  disabled={view === 'live'}
                  onClick={() => {
                    setSetupPrefill(null);
                    handleGoToSetup();
                  }}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  New Interview
                </button>
              </div>
            </>
          ) : (
            <>
              <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
                <span className="whitespace-nowrap shrink-0">Voice Practice</span>
                <span className="whitespace-nowrap shrink-0">Scorecards</span>
                <span className="whitespace-nowrap shrink-0">Question Library</span>
              </nav>
              <div className="shrink-0">
                <span className="text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0">
                  Account Access
                </span>
              </div>
            </>
          )}
        </div>
      </header>

      <main className="flex-1">
        {!currentUser || !authToken ? (
          <AuthScreen onAuthenticated={handleAuthenticated} />
        ) : (
          <>
            {view === 'setup' && (
              <InterviewSetup
                key={
                  setupPrefill
                    ? `${setupPrefill.companyName}-${setupPrefill.roleTitle}`
                    : `user-${currentUser.id}`
                }
                voices={voices}
                user={currentUser}
                authToken={authToken}
                initialValues={setupPrefill}
                isSubmitting={isCreating}
                error={setupError}
                onStartInterview={handleStartInterview}
                onProfileUpdated={setCurrentUser}
              />
            )}

            {view === 'live' && activeSession && (
              <LiveInterviewRoom
                session={activeSession}
                initialWsToken={wsToken}
                authToken={authToken}
                onEndInterview={handleEndInterview}
                onExitToSetup={handleGoToSetup}
              />
            )}

            {view === 'scorecard' && activeSession && (
              <ScorecardView
                session={activeSession}
                isAnalyzing={isAnalyzing}
                analysisError={analysisError}
                onRetryAnalysis={(id) =>
                  runScorecardAnalysis(id, activeSession.durationSeconds, activeSession.transcript)
                }
                onPracticeAgain={handlePracticeAgain}
                onViewHistory={() => {
                  void fetchUserData(authToken);
                  setView('history');
                }}
              />
            )}

            {view === 'history' && (
              <HistoryDashboard
                sessions={sessions}
                questions={questions}
                isLoading={isLoadingHistory}
                onSelectSession={handleSelectSession}
                onDeleteSession={handleDeleteSession}
                onStartNew={handleGoToSetup}
                onOpenLibrary={() => setView('library')}
              />
            )}

            {view === 'library' && (
              <QuestionLibrary
                questions={questions}
                user={currentUser}
                authToken={authToken}
                isLoading={isLoadingQuestions}
                onQuestionsChanged={setQuestions}
              />
            )}

            {view === 'profile' && (
              <ProfileView
                user={currentUser}
                authToken={authToken}
                voices={voices}
                onProfileUpdated={setCurrentUser}
                onSignOut={handleSignOut}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
