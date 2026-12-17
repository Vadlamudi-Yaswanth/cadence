import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  LogOut,
  Plus,
  Save,
  Upload,
  X,
} from 'lucide-react';
import type { DifficultyLevel, PublicUser, VoiceOption } from '../types/interview';

interface ProfileViewProps {
  user: PublicUser;
  authToken: string;
  voices: VoiceOption[];
  onProfileUpdated: (user: PublicUser) => void;
  onSignOut: () => void;
}

const DIFFICULTIES: ReadonlyArray<DifficultyLevel> = ['Junior', 'Mid-Level', 'Senior', 'Staff'];

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  authToken,
  voices,
  onProfileUpdated,
  onSignOut,
}) => {
  const [name, setName] = useState(user.name);
  const [defaultRoleTitle, setDefaultRoleTitle] = useState(user.defaultRoleTitle);
  const [savedResumeText, setSavedResumeText] = useState(user.savedResumeText);
  const [targetCompanies, setTargetCompanies] = useState<string[]>(user.targetCompanies);
  const [newCompany, setNewCompany] = useState('');
  const [preferredDifficulty, setPreferredDifficulty] = useState<DifficultyLevel>(
    user.preferredDifficulty,
  );
  const [preferredVoice, setPreferredVoice] = useState(
    user.preferredVoice || voices[0]?.id || 'Zephyr',
  );

  const [isSaving, setIsSaving] = useState(false);
  const [isParsingResume, setIsParsingResume] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleAddCompany = () => {
    const clean = newCompany.trim();
    if (!clean) return;
    if (!targetCompanies.includes(clean)) {
      setTargetCompanies((prev) => [...prev, clean].slice(0, 20));
    }
    setNewCompany('');
  };

  const handleRemoveCompany = (company: string) => {
    setTargetCompanies((prev) => prev.filter((c) => c !== company));
  };

  const handleResumeUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);

    if (file.size > 6 * 1024 * 1024) {
      setError('Resume file must be smaller than 6 MB.');
      event.target.value = '';
      return;
    }

    setIsParsingResume(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/resume/parse', {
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
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        throw new Error(data.error || 'Could not extract resume text.');
      }
      setSavedResumeText(data.text);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extract resume.');
    } finally {
      setIsParsingResume(false);
      event.target.value = '';
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaveSuccess(false);
    setIsSaving(true);

    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          defaultRoleTitle: defaultRoleTitle.trim(),
          savedResumeText: savedResumeText.trim(),
          targetCompanies,
          preferredDifficulty,
          preferredVoice,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Failed to save profile.');
      }
      onProfileUpdated(data.user);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="mb-8 flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs text-slate-500">
            <span>{user.email}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              Member since {new Date(user.createdAt).toLocaleDateString()}
            </span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900">
            Candidate Profile & Defaults
          </h1>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSaveProfile} className="space-y-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Identity & Preferences */}
          <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Account & Interview Preferences
            </h2>

            <div>
              <label htmlFor="profile-name" className="mb-1.5 block text-sm font-medium text-slate-800">
                Full Name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="profile-role" className="mb-1.5 block text-sm font-medium text-slate-800">
                Default Target Role
              </label>
              <input
                id="profile-role"
                type="text"
                value={defaultRoleTitle}
                onChange={(e) => setDefaultRoleTitle(e.target.value)}
                placeholder="e.g., Senior Distributed Systems Engineer"
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-2 block text-sm font-medium text-slate-800">
                Default Difficulty
              </span>
              <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-slate-100 p-1">
                {DIFFICULTIES.map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setPreferredDifficulty(level)}
                    className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      preferredDifficulty === level
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="profile-voice" className="mb-1.5 block text-sm font-medium text-slate-800">
                Preferred Interviewer Voice
              </label>
              <select
                id="profile-voice"
                value={preferredVoice}
                onChange={(e) => setPreferredVoice(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.displayName} ({v.gender} · {v.accent})
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* Target Companies */}
          <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Saved Target Companies
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Quick-select these companies when starting a new mock interview or generating
                practice questions.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCompany();
                  }
                }}
                placeholder="Add a company (e.g., Stripe, Anthropic, Vercel)"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCompany}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            {targetCompanies.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                No target companies saved yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {targetCompanies.map((company) => (
                  <div key={company} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="font-medium text-slate-800">{company}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCompany(company)}
                      aria-label={`Remove ${company}`}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Master Resume */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Saved Master Resume
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Automatically pre-loaded into every new interview setup and question generation.
              </p>
            </div>

            <div>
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
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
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
            rows={8}
            value={savedResumeText}
            onChange={(e) => setSavedResumeText(e.target.value)}
            placeholder="Paste your resume or upload a PDF/TXT file to save it to your MongoDB profile..."
            className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />

          <div className="mt-5 flex items-center justify-end gap-3">
            {saveSuccess && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                Profile saved
              </span>
            )}
            <button
              type="submit"
              disabled={isSaving || isParsingResume}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save Profile
                </>
              )}
            </button>
          </div>
        </section>
      </form>
    </div>
  );
};
