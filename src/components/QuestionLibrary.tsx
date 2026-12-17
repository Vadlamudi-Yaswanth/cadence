import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DifficultyLevel,
  InterviewType,
  PublicUser,
  QuestionLibraryItem,
  QuestionStatus,
} from '../types/interview';

interface QuestionLibraryProps {
  questions: QuestionLibraryItem[];
  user: PublicUser;
  authToken: string;
  isLoading: boolean;
  onQuestionsChanged: (next: QuestionLibraryItem[]) => void;
}

const INTERVIEW_TYPES: ReadonlyArray<InterviewType> = ['Technical', 'Behavioral', 'Mixed'];
const DIFFICULTIES: ReadonlyArray<DifficultyLevel> = ['Junior', 'Mid-Level', 'Senior', 'Staff'];
const STATUS_FILTERS: ReadonlyArray<'All' | QuestionStatus> = [
  'All',
  'Needs Review',
  'Practiced',
  'Mastered',
];

export const QuestionLibrary: React.FC<QuestionLibraryProps> = ({
  questions,
  user,
  authToken,
  isLoading,
  onQuestionsChanged,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | QuestionStatus>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | InterviewType>('All');

  const [showGeneratePanel, setShowGeneratePanel] = useState(false);
  const [showAddPanel, setShowAddPanel] = useState(false);

  // Generator form state
  const [genCompany, setGenCompany] = useState(user.targetCompanies[0] || '');
  const [genRole, setGenRole] = useState(user.defaultRoleTitle || '');
  const [genTopic, setGenTopic] = useState('');
  const [genType, setGenType] = useState<InterviewType>('Mixed');
  const [genDifficulty, setGenDifficulty] = useState<DifficultyLevel>(user.preferredDifficulty);
  const [isGenerating, setIsGenerating] = useState(false);

  // Manual add form state
  const [addCompany, setAddCompany] = useState(user.targetCompanies[0] || '');
  const [addTopic, setAddTopic] = useState('');
  const [addType, setAddType] = useState<InterviewType>('Technical');
  const [addDifficulty, setAddDifficulty] = useState<DifficultyLevel>(user.preferredDifficulty);
  const [addQuestionText, setAddQuestionText] = useState('');
  const [addUserAnswer, setAddUserAnswer] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  // Expanded & per-item editing state
  const [expandedId, setExpandedId] = useState<string | null>(questions[0]?.id ?? null);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedNoticeId, setSavedNoticeId] = useState<string | null>(null);
  const [coachingId, setCoachingId] = useState<string | null>(null);
  const [revealedModels, setRevealedModels] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return questions.filter((item) => {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (typeFilter !== 'All' && item.interviewType !== typeFilter) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.companyName.toLowerCase().includes(q) ||
        item.topic.toLowerCase().includes(q) ||
        item.userAnswer.toLowerCase().includes(q)
      );
    });
  }, [questions, searchQuery, statusFilter, typeFilter]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsGenerating(true);

    try {
      const res = await fetch('/api/questions/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          companyName: genCompany.trim() || 'Target Company',
          roleTitle: genRole.trim(),
          focusTopic: genTopic.trim(),
          interviewType: genType,
          difficulty: genDifficulty,
          count: 3,
        }),
      });
      const data = (await res.json()) as { questions?: QuestionLibraryItem[]; error?: string };
      if (!res.ok || !data.questions) {
        throw new Error(data.error || 'Failed to generate questions.');
      }
      const next = [...data.questions, ...questions];
      onQuestionsChanged(next);
      if (data.questions[0]) {
        setExpandedId(data.questions[0].id);
      }
      setShowGeneratePanel(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Question generation failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (addQuestionText.trim().length < 8) {
      setError('Please enter a question (at least 8 characters).');
      return;
    }
    setIsAdding(true);

    try {
      const res = await fetch('/api/questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          companyName: addCompany.trim() || 'General',
          roleTitle: user.defaultRoleTitle || 'Target Role',
          topic: addTopic.trim() || addType,
          interviewType: addType,
          difficulty: addDifficulty,
          question: addQuestionText.trim(),
          userAnswer: addUserAnswer.trim(),
        }),
      });
      const data = (await res.json()) as { question?: QuestionLibraryItem; error?: string };
      if (!res.ok || !data.question) {
        throw new Error(data.error || 'Failed to save question.');
      }
      onQuestionsChanged([data.question, ...questions]);
      setExpandedId(data.question.id);
      setAddQuestionText('');
      setAddUserAnswer('');
      setShowAddPanel(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save question.');
    } finally {
      setIsAdding(false);
    }
  };

  const handleSaveAnswer = async (item: QuestionLibraryItem, nextStatus?: QuestionStatus) => {
    setError(null);
    setSavingId(item.id);
    const answerText =
      draftAnswers[item.id] !== undefined ? draftAnswers[item.id] : item.userAnswer;

    try {
      const res = await fetch(`/api/questions/${item.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          userAnswer: answerText,
          status:
            nextStatus ??
            (answerText.trim() && item.status === 'Needs Review' ? 'Practiced' : item.status),
        }),
      });
      const data = (await res.json()) as { question?: QuestionLibraryItem; error?: string };
      if (!res.ok || !data.question) {
        throw new Error(data.error || 'Failed to save answer.');
      }
      onQuestionsChanged(questions.map((q) => (q.id === item.id ? data.question! : q)));
      setSavedNoticeId(item.id);
      setTimeout(() => setSavedNoticeId(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSavingId(null);
    }
  };

  const handleGetFeedback = async (item: QuestionLibraryItem) => {
    setError(null);
    const answerText =
      draftAnswers[item.id] !== undefined ? draftAnswers[item.id] : item.userAnswer;

    if (answerText.trim().length < 10) {
      setError('Write at least 10 characters in your answer before requesting coaching feedback.');
      return;
    }

    setCoachingId(item.id);
    try {
      const res = await fetch(`/api/questions/${item.id}/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ userAnswer: answerText }),
      });
      const data = (await res.json()) as { question?: QuestionLibraryItem; error?: string };
      if (!res.ok || !data.question) {
        throw new Error(data.error || 'Could not evaluate answer.');
      }
      onQuestionsChanged(questions.map((q) => (q.id === item.id ? data.question! : q)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feedback request failed.');
    } finally {
      setCoachingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/questions/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        onQuestionsChanged(questions.filter((q) => q.id !== id));
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <div className="mb-6 flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Interview Question Library
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Questions from your mock interviews and AI-generated drills, saved with your answers and
            model responses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setShowAddPanel((v) => !v);
              setShowGeneratePanel(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Question
          </button>
          <button
            type="button"
            onClick={() => {
              setShowGeneratePanel((v) => !v);
              setShowAddPanel(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Generate Practice Questions
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Generate Questions Drawer */}
      {showGeneratePanel && (
        <form
          onSubmit={handleGenerate}
          className="mb-6 rounded-xl border border-slate-200 bg-white p-6"
        >
          <h2 className="font-display text-base font-semibold text-slate-900">
            Generate Tailored Questions
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Creates 3 role-specific questions with model answers and saves them to your MongoDB
            library.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Company</label>
              <input
                type="text"
                value={genCompany}
                onChange={(e) => setGenCompany(e.target.value)}
                placeholder="e.g., Stripe"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Role Title</label>
              <input
                type="text"
                value={genRole}
                onChange={(e) => setGenRole(e.target.value)}
                placeholder="e.g., Senior Backend Engineer"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Focus Topic <span className="text-slate-400">(optional)</span>
              </label>
              <input
                type="text"
                value={genTopic}
                onChange={(e) => setGenTopic(e.target.value)}
                placeholder="e.g., Rate limiting, Stakeholder conflict"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {INTERVIEW_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setGenType(t)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      genType === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {DIFFICULTIES.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setGenDifficulty(d)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      genDifficulty === d ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGeneratePanel(false)}
                className="rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isGenerating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Generate & Save
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Manual Add Drawer */}
      {showAddPanel && (
        <form
          onSubmit={handleAddManual}
          className="mb-6 rounded-xl border border-slate-200 bg-white p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900">
            Add Question to Library
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <input
              type="text"
              value={addCompany}
              onChange={(e) => setAddCompany(e.target.value)}
              placeholder="Company (e.g., Stripe)"
              className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
            <input
              type="text"
              value={addTopic}
              onChange={(e) => setAddTopic(e.target.value)}
              placeholder="Topic (e.g., Distributed Locks)"
              className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
            <select
              value={addType}
              onChange={(e) => setAddType(e.target.value as InterviewType)}
              className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900"
            >
              {INTERVIEW_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              value={addDifficulty}
              onChange={(e) => setAddDifficulty(e.target.value as DifficultyLevel)}
              className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-sm text-slate-900"
            >
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={2}
            required
            value={addQuestionText}
            onChange={(e) => setAddQuestionText(e.target.value)}
            placeholder="Enter the interview question..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
          <textarea
            rows={3}
            value={addUserAnswer}
            onChange={(e) => setAddUserAnswer(e.target.value)}
            placeholder="Draft your answer (optional)..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddPanel(false)}
              className="rounded-lg px-3 py-2 text-xs font-medium text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isAdding}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {isAdding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save Question
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search questions, topics, or answers..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['All', ...INTERVIEW_TYPES] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  typeFilter === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Question List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : questions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <BookOpen className="mx-auto h-7 w-7 text-slate-400" />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
            Your question library is empty
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
            Questions from completed live interviews appear here automatically, or you can generate
            targeted practice questions right now.
          </p>
          <button
            type="button"
            onClick={() => setShowGeneratePanel(true)}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            Generate First Questions
          </button>
        </div>
      ) : filteredQuestions.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-sm text-slate-600">
          No questions match your current search or filter.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredQuestions.map((item) => {
            const isExpanded = expandedId === item.id;
            const currentAnswer =
              draftAnswers[item.id] !== undefined ? draftAnswers[item.id] : item.userAnswer;
            const showModel = Boolean(revealedModels[item.id]);

            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : item.id)}
                  className="flex w-full items-start justify-between gap-4 px-6 py-4 text-left cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{item.companyName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.topic}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.interviewType}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.difficulty}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          item.status === 'Mastered'
                            ? 'text-emerald-700'
                            : item.status === 'Practiced'
                              ? 'text-blue-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <h3 className="mt-1.5 font-display text-base font-semibold text-slate-900">
                      {item.question}
                    </h3>
                  </div>

                  {isExpanded ? (
                    <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                  )}
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-100 px-6 py-5 space-y-5">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700">
                          Your Saved Answer
                        </label>
                        <select
                          value={item.status}
                          onChange={(e) =>
                            void handleSaveAnswer(item, e.target.value as QuestionStatus)
                          }
                          aria-label="Practice status"
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                        >
                          <option value="Needs Review">Needs Review</option>
                          <option value="Practiced">Practiced</option>
                          <option value="Mastered">Mastered</option>
                        </select>
                      </div>

                      <textarea
                        rows={4}
                        value={currentAnswer}
                        onChange={(e) =>
                          setDraftAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder="Write or refine your response (STAR structure, trade-offs, metrics)..."
                        className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={savingId === item.id}
                            onClick={() => void handleSaveAnswer(item)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                          >
                            {savedNoticeId === item.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Saved
                              </>
                            ) : savingId === item.id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Saving...
                              </>
                            ) : (
                              <>
                                <Save className="h-3.5 w-3.5" />
                                Save Answer
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={coachingId === item.id}
                            onClick={() => void handleGetFeedback(item)}
                            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                          >
                            {coachingId === item.id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Evaluating...
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                Evaluate My Answer
                              </>
                            )}
                          </button>

                          {item.suggestedAnswer && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedModels((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                              className="rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              {showModel ? 'Hide Model Answer' : 'View Model Answer'}
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          aria-label="Delete question"
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    </div>

                    {item.feedback && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
                        <span className="block text-xs font-semibold text-blue-900">
                          Coaching Feedback
                        </span>
                        <p className="mt-1 text-sm leading-relaxed text-slate-800">
                          {item.feedback}
                        </p>
                      </div>
                    )}

                    {showModel && item.suggestedAnswer && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                        <span className="block text-xs font-semibold text-slate-800">
                          Suggested High-Bar Response
                        </span>
                        <p className="mt-1 text-sm leading-relaxed text-slate-700">
                          {item.suggestedAnswer}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
