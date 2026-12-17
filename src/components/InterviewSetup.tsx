import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  Building2,
  Check,
  FileText,
  Loader2,
  Mic,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  CreateInterviewInput,
  DifficultyLevel,
  InterviewType,
  PublicUser,
  VoiceOption,
} from '../types/interview';

interface InterviewSetupProps {
  voices: VoiceOption[];
  user: PublicUser;
  authToken: string;
  initialValues?: Partial<CreateInterviewInput> | null;
  isSubmitting: boolean;
  error: string | null;
  onStartInterview: (input: CreateInterviewInput) => Promise<void>;
  onProfileUpdated: (user: PublicUser) => void;
}

const INTERVIEW_TYPES: ReadonlyArray<{ value: InterviewType; label: string; hint: string }> = [
  { value: 'Technical', label: 'Technical', hint: 'Architecture, coding depth, trade-offs' },
  { value: 'Behavioral', label: 'Behavioral', hint: 'STAR stories, leadership, conflict' },
  { value: 'Mixed', label: 'Mixed', hint: 'Balanced technical & behavioral' },
];

const DIFFICULTIES: ReadonlyArray<{ value: DifficultyLevel; label: string }> = [
  { value: 'Junior', label: 'Junior' },
  { value: 'Mid-Level', label: 'Mid-Level' },
  { value: 'Senior', label: 'Senior' },
  { value: 'Staff', label: 'Staff' },
];

const SAMPLE_PRESETS: ReadonlyArray<{
  label: string;
  companyName: string;
  roleTitle: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  jobDescription: string;
  resumeText: string;
}> = [
  {
    label: 'Stripe · Senior Backend',
    companyName: 'Stripe',
    roleTitle: 'Senior Backend Engineer, Ledger Infrastructure',
    interviewType: 'Technical',
    difficulty: 'Senior',
    jobDescription:
      'Build high-throughput, strongly consistent financial ledger services processing millions of payment events daily. Own idempotency guarantees, distributed locking, schema evolution, latency SLOs under 50ms p99, and incident response across core payments infrastructure.',
    resumeText:
      'Senior Software Engineer with 6 years of experience in distributed systems (Go, TypeScript, PostgreSQL, Kafka). Led migration of billing settlement pipeline reducing duplicate charge incidents by 98% via idempotency keys and outbox pattern. Scaled event ingestion to 18k req/s.',
  },
  {
    label: 'Linear · Product Engineer',
    companyName: 'Linear',
    roleTitle: 'Product Engineer, Sync & Realtime',
    interviewType: 'Mixed',
    difficulty: 'Senior',
    jobDescription:
      'Craft ultra-fast, local-first web applications with optimistic UI updates, WebSocket sync engines, and sub-50ms interaction responsiveness. Collaborate closely with design to ship polished developer workflows without sacrificing reliability.',
    resumeText:
      'Frontend & Full-Stack Engineer (5 years) specializing in React, TypeScript, IndexedDB sync caches, and WebSocket state reconciliation. Built collaborative document editor with conflict-free merge resolution and cut initial bundle size by 42%.',
  },
  {
    label: 'Airbnb · Staff Engineer',
    companyName: 'Airbnb',
    roleTitle: 'Staff Engineer, Trust & Safety',
    interviewType: 'Behavioral',
    difficulty: 'Staff',
    jobDescription:
      'Partner across product, data science, and operations to lead fraud detection and identity verification initiatives. Drive technical alignment across 4 cross-functional squads, resolve ambiguous organizational trade-offs, and mentor senior engineers.',
    resumeText:
      'Staff Engineer with 8 years leading cross-org platform initiatives. Directed a 14-engineer risk scoring overhaul across 3 time zones, negotiated phased rollouts with compliance stakeholders, and mentored 5 engineers to senior promotions.',
  },
];

export const InterviewSetup: React.FC<InterviewSetupProps> = ({
  voices,
  user,
  authToken,
  initialValues,
  isSubmitting,
  error,
  onStartInterview,
  onProfileUpdated,
}) => {
  const [companyName, setCompanyName] = useState(
    initialValues?.companyName ?? user.targetCompanies[0] ?? '',
  );
  const [roleTitle, setRoleTitle] = useState(
    initialValues?.roleTitle ?? user.defaultRoleTitle ?? '',
  );
  const [jobDescription, setJobDescription] = useState(initialValues?.jobDescription ?? '');
  const [resumeText, setResumeText] = useState(
    initialValues?.resumeText ?? user.savedResumeText ?? '',
  );
  const [interviewType, setInterviewType] = useState<InterviewType>(
    initialValues?.interviewType ?? 'Mixed',
  );
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(
    initialValues?.difficulty ?? user.preferredDifficulty ?? 'Senior',
  );
  const [voiceName, setVoiceName] = useState(
    initialValues?.voiceName ?? user.preferredVoice ?? voices[0]?.id ?? 'Zephyr',
  );

  const [isParsingResume, setIsParsingResume] = useState(false);
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);
  const [savedDefaultsOk, setSavedDefaultsOk] = useState(false);
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeVoiceId = voices.some((v) => v.id === voiceName)
    ? voiceName
    : voices[0]?.id ?? 'Zephyr';

  const handleLoadPreset = (preset: (typeof SAMPLE_PRESETS)[number]) => {
    setCompanyName(preset.companyName);
    setRoleTitle(preset.roleTitle);
    setInterviewType(preset.interviewType);
    setDifficulty(preset.difficulty);
    setJobDescription(preset.jobDescription);
    if (!resumeText.trim()) {
      setResumeText(preset.resumeText);
    }
    setResumeFileName(null);
    setLocalError(null);
  };

  const handleResumeUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLocalError(null);

    if (file.size > 6 * 1024 * 1024) {
      setLocalError('Resume file must be smaller than 6 MB.');
      event.target.value = '';
      return;
    }

    setIsParsingResume(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const response = await fetch('/api/resume/parse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          dataBase64: base64,
        }),
      });
      const payload = (await response.json()) as { text?: string; error?: string };
      if (!response.ok || !payload.text) {
        throw new Error(payload.error || 'Could not extract resume text.');
      }
      setResumeText(payload.text);
      setResumeFileName(file.name);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to process resume file.');
    } finally {
      setIsParsingResume(false);
      event.target.value = '';
    }
  };

  const handleSaveToProfile = async () => {
    setLocalError(null);
    setSavedDefaultsOk(false);
    setIsSavingDefaults(true);

    try {
      const cleanCompany = companyName.trim();
      const nextCompanies =
        cleanCompany && !user.targetCompanies.includes(cleanCompany)
          ? [cleanCompany, ...user.targetCompanies].slice(0, 20)
          : user.targetCompanies;

      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          savedResumeText: resumeText.trim(),
          targetCompanies: nextCompanies,
          defaultRoleTitle: roleTitle.trim(),
          preferredDifficulty: difficulty,
          preferredVoice: activeVoiceId,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Could not save defaults to profile.');
      }
      onProfileUpdated(data.user);
      setSavedDefaultsOk(true);
      setTimeout(() => setSavedDefaultsOk(false), 2500);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save to profile.');
    } finally {
      setIsSavingDefaults(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!companyName.trim()) {
      setLocalError('Please enter a target company name.');
      return;
    }
    if (jobDescription.trim().length < 20) {
      setLocalError('Please paste a job description (at least 20 characters).');
      return;
    }

    await onStartInterview({
      companyName: companyName.trim(),
      roleTitle: roleTitle.trim(),
      jobDescription: jobDescription.trim(),
      resumeText: resumeText.trim(),
      interviewType,
      difficulty,
      voiceName: activeVoiceId,
    });
  };

  const displayedError = localError || error;

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <div className="mb-8 flex flex-col gap-4 border-b border-slate-200 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900 text-balance">
            Prepare your live voice interview
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Provide the target company, job description, and resume. The interviewer adapts every
            question, follow-up probe, and difficulty bar in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Quick fill:</span>
          {SAMPLE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => handleLoadPreset(preset)}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {displayedError && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{displayedError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-8 lg:grid-cols-[1.35fr_0.95fr] items-start">
        {/* Left Column: Company, JD, Resume */}
        <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="company-name"
                className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-800"
              >
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                Company Name
              </label>
              <input
                id="company-name"
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g., Stripe, Datadog, Figma"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
              {user.targetCompanies.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Saved:</span>
                  {user.targetCompanies.slice(0, 5).map((savedCo) => (
                    <button
                      key={savedCo}
                      type="button"
                      onClick={() => setCompanyName(savedCo)}
                      className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      {savedCo}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="role-title"
                className="mb-1.5 block text-sm font-medium text-slate-800"
              >
                Role Title <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="role-title"
                type="text"
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder="e.g., Senior Backend Engineer"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="job-description" className="text-sm font-medium text-slate-800">
                Job Description
              </label>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {jobDescription.length} chars
              </span>
            </div>
            <textarea
              id="job-description"
              required
              rows={7}
              value={jobDescription}
              onChange={(e) => setJobDescription(e.target.value)}
              placeholder="Paste the full role responsibilities, required skills, and team context..."
              className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="resume-text"
                className="flex items-center gap-1.5 text-sm font-medium text-slate-800"
              >
                <FileText className="h-3.5 w-3.5 text-slate-400" />
                Candidate Resume <span className="font-normal text-slate-400">(optional)</span>
              </label>

              <div className="flex items-center gap-3">
                {resumeFileName && (
                  <span className="text-xs text-slate-500 truncate max-w-[180px]">
                    Loaded: {resumeFileName}
                  </span>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                  onChange={handleResumeUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isParsingResume}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isParsingResume ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Extracting PDF...
                    </>
                  ) : (
                    <>
                      <Upload className="h-3.5 w-3.5" />
                      Upload PDF / TXT
                    </>
                  )}
                </button>
              </div>
            </div>
            <textarea
              id="resume-text"
              rows={6}
              value={resumeText}
              onChange={(e) => setResumeText(e.target.value)}
              placeholder="Paste your resume text or upload a PDF/TXT file so the interviewer probes your real projects and metrics..."
              className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <span className="text-xs text-slate-500">
              Save this company target and resume to your profile for future sessions.
            </span>
            <button
              type="button"
              disabled={isSavingDefaults}
              onClick={() => void handleSaveToProfile()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {savedDefaultsOk ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Saved to Profile
                </>
              ) : isSavingDefaults ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  Save to Profile
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: Calibration, Voice, Launch */}
        <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <span className="mb-2 block text-sm font-medium text-slate-800">Interview Format</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1">
              {INTERVIEW_TYPES.map((item) => {
                const active = interviewType === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setInterviewType(item.value)}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {INTERVIEW_TYPES.find((t) => t.value === interviewType)?.hint}
            </p>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <span className="mb-2 block text-sm font-medium text-slate-800">
              Difficulty Calibration
            </span>
            <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-slate-100 p-1">
              {DIFFICULTIES.map((item) => {
                const active = difficulty === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setDifficulty(item.value)}
                    className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
                <Volume2 className="h-3.5 w-3.5 text-slate-400" />
                Interviewer Voice
              </span>
              <span className="text-xs text-slate-500">{voices.length} available</span>
            </div>

            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {voices.map((voice) => {
                const selected = activeVoiceId === voice.id;
                return (
                  <button
                    key={voice.id}
                    type="button"
                    onClick={() => setVoiceName(voice.id)}
                    className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-600 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {voice.displayName}
                      </span>
                      <span className="text-xs text-slate-500">
                        {voice.gender} · {voice.accent}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-xs text-slate-600">
                      {voice.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <button
              type="submit"
              disabled={isSubmitting || isParsingResume}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Preparing Interview Room...
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  Start Live Voice Interview
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
            <p className="mt-2.5 text-center text-xs text-slate-500">
              Microphone access is requested when you enter the room. Natural interruptions are
              supported at any time.
            </p>
          </div>
        </div>
      </form>
    </div>
  );
};
