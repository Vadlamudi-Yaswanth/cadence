import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, type LiveServerMessage } from '@google/genai';
import { ai, assertGeminiConfigured, liveAi } from './server/gemini.ts';
import {
  hashPassword,
  isValidEmail,
  normalizeEmail,
  requireAuth,
  signAuthToken,
  toPublicUser,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  buildAnswerFeedbackPrompt,
  buildInterviewerSystemPrompt,
  buildQuestionGenerationPrompt,
  buildScorecardPrompt,
  QUESTION_GENERATION_SCHEMA,
  SCORECARD_RESPONSE_SCHEMA,
} from './server/prompts.ts';
import {
  closeDatabase,
  createInterviewSession,
  createQuestionItems,
  createUser,
  deleteInterviewSessionForUser,
  deleteQuestionForUser,
  findUserByEmail,
  findUserById,
  getDatabaseMode,
  getInterviewSessionById,
  getInterviewSessionForUser,
  getQuestionForUser,
  initDatabase,
  isValidId,
  listInterviewSessionsByUser,
  listQuestionsByUser,
  updateInterviewSessionProgress,
  updateQuestionForUser,
  updateUserProfile,
} from './server/db.ts';
import { mintSessionToken, verifySessionToken } from './server/token.ts';
import type {
  DifficultyLevel,
  InterviewScorecard,
  InterviewSession,
  InterviewType,
  QuestionLibraryItem,
  QuestionStatus,
  StoredUser,
  TranscriptTurn,
  VoiceOption,
} from './src/types/interview.ts';

const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_TYPES: ReadonlyArray<InterviewType> = ['Technical', 'Behavioral', 'Mixed'];
const ALLOWED_DIFFICULTIES: ReadonlyArray<DifficultyLevel> = [
  'Junior',
  'Mid-Level',
  'Senior',
  'Staff',
];
const ALLOWED_QUESTION_STATUSES: ReadonlyArray<QuestionStatus> = [
  'Needs Review',
  'Practiced',
  'Mastered',
];

const CURATED_FALLBACK_VOICES: VoiceOption[] = [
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
  {
    id: 'Puck',
    displayName: 'Puck',
    description: 'Warm, energetic, and engaging conversational style',
    gender: 'Male',
    accent: 'American',
  },
  {
    id: 'Fenrir',
    displayName: 'Fenrir',
    description: 'Direct, incisive, and deeply focused analytical tone',
    gender: 'Male',
    accent: 'American',
  },
  {
    id: 'Aoede',
    displayName: 'Aoede',
    description: 'Clear, empathetic, and structured interviewing voice',
    gender: 'Female',
    accent: 'American',
  },
];

let cachedVoices: { expiresAt: number; voices: VoiceOption[] } | null = null;

function extractApiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('GEMINI_API_KEY')) {
    return { status: 400, message: msg };
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API key is invalid or missing permissions. Please verify it in Settings > Secrets.',
    };
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Please retry shortly or check Settings > Secrets.',
    };
  }
  return { status: 500, message: msg || 'Internal server error' };
}

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value.slice(0, maxItems)) {
    const clean = sanitizeString(item, maxLen);
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

function sanitizeTranscript(input: unknown): TranscriptTurn[] {
  if (!Array.isArray(input)) return [];
  const result: TranscriptTurn[] = [];
  for (const item of input.slice(0, 300)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const speaker = raw.speaker === 'interviewer' || raw.speaker === 'candidate' ? raw.speaker : null;
    const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, 4000) : '';
    const timestampMs =
      typeof raw.timestampMs === 'number' && Number.isFinite(raw.timestampMs)
        ? raw.timestampMs
        : Date.now();
    const id = typeof raw.id === 'string' ? raw.id.slice(0, 64) : crypto.randomUUID();
    if (speaker && text) {
      result.push({ id, speaker, text, timestampMs });
    }
  }
  return result;
}

function mergeTranscriptChunk(
  turns: TranscriptTurn[],
  speaker: 'interviewer' | 'candidate',
  chunk: string,
): void {
  if (!chunk) return;
  const last = turns[turns.length - 1];
  if (last && last.speaker === speaker) {
    const needsSpace =
      last.text.length > 0 &&
      !/\s$/.test(last.text) &&
      !/^[\s.,!?;:'")\]}]/.test(chunk);
    last.text = `${last.text}${needsSpace ? ' ' : ''}${chunk}`;
  } else {
    turns.push({
      id: crypto.randomUUID(),
      speaker,
      text: chunk.trimStart(),
      timestampMs: Date.now(),
    });
  }
}

async function startServer(): Promise<void> {
  await initDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  // ---------- Health & Public Metadata ----------

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      dbMode: getDatabaseMode(),
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
      ),
    });
  });

  app.get('/api/voices', async (_req, res) => {
    if (cachedVoices && cachedVoices.expiresAt > Date.now()) {
      res.json({ voices: cachedVoices.voices });
      return;
    }

    try {
      assertGeminiConfigured();
      const response = await liveAi.voices.list({ type: ['prebuilt'], page_size: 100 });
      const rawVoices = Array.isArray(response?.voices) ? response.voices : [];

      const mapped: VoiceOption[] = rawVoices
        .filter((v) => {
          const lang = String(v.language_code || '').toLowerCase();
          return !lang || lang.startsWith('en');
        })
        .slice(0, 18)
        .map((v) => ({
          id: String(v.id || v.display_name || 'Zephyr'),
          displayName: String(v.display_name || v.id || 'Voice'),
          description: String(v.description || 'Natural conversational studio voice'),
          gender: String(v.gender || 'Neutral'),
          accent: String(v.accent || v.language_code || 'English'),
        }));

      const voices = mapped.length > 0 ? mapped : CURATED_FALLBACK_VOICES;
      cachedVoices = { expiresAt: Date.now() + 10 * 60 * 1000, voices };
      res.json({ voices });
    } catch {
      res.json({ voices: CURATED_FALLBACK_VOICES });
    }
  });

  // ---------- Authentication & Profile ----------

  app.post('/api/auth/register', async (req, res) => {
    try {
      const name = sanitizeString(req.body?.name, 80);
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
        return;
      }

      const existing = await findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const passwordHash = await hashPassword(password);
      const user: StoredUser = {
        id: crypto.randomUUID(),
        name,
        email,
        passwordHash,
        savedResumeText: '',
        targetCompanies: [],
        defaultRoleTitle: '',
        preferredDifficulty: 'Senior',
        preferredVoice: 'Zephyr',
        createdAt: now,
        updatedAt: now,
      };

      await createUser(user);
      const token = signAuthToken({ id: user.id, email: user.email });
      res.status(201).json({ token, user: toPublicUser(user) });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!isValidEmail(email) || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const user = await findUserByEmail(email);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const matches = await verifyPassword(password, user.passwordHash);
      if (!matches) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = signAuthToken({ id: user.id, email: user.email });
      res.json({ token, user: toPublicUser(user) });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user ? await findUserById(req.user.id) : null;
      if (!user) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      res.json({ user: toPublicUser(user) });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.patch('/api/profile', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.user!.id;
      const updates: Parameters<typeof updateUserProfile>[1] = {};

      if (req.body?.name !== undefined) {
        const cleanName = sanitizeString(req.body.name, 80);
        if (cleanName.length < 2) {
          res.status(400).json({ error: 'Name must be at least 2 characters.' });
          return;
        }
        updates.name = cleanName;
      }
      if (req.body?.savedResumeText !== undefined) {
        updates.savedResumeText = sanitizeString(req.body.savedResumeText, 15000);
      }
      if (req.body?.targetCompanies !== undefined) {
        updates.targetCompanies = sanitizeStringArray(req.body.targetCompanies, 20, 80);
      }
      if (req.body?.defaultRoleTitle !== undefined) {
        updates.defaultRoleTitle = sanitizeString(req.body.defaultRoleTitle, 140);
      }
      if (
        req.body?.preferredDifficulty !== undefined &&
        ALLOWED_DIFFICULTIES.includes(req.body.preferredDifficulty)
      ) {
        updates.preferredDifficulty = req.body.preferredDifficulty as DifficultyLevel;
      }
      if (req.body?.preferredVoice !== undefined) {
        updates.preferredVoice = sanitizeString(req.body.preferredVoice, 80) || 'Zephyr';
      }

      const updated = await updateUserProfile(userId, updates);
      if (!updated) {
        res.status(404).json({ error: 'User profile not found.' });
        return;
      }
      res.json({ user: toPublicUser(updated) });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ---------- Resume Parsing ----------

  app.post('/api/resume/parse', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const fileName = sanitizeString(req.body?.fileName, 200);
      const mimeType = sanitizeString(req.body?.mimeType, 120).toLowerCase();
      const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';

      if (!dataBase64 || dataBase64.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'Please upload a valid resume file under 6 MB.' });
        return;
      }

      if (
        mimeType.startsWith('text/') ||
        fileName.toLowerCase().endsWith('.txt') ||
        fileName.toLowerCase().endsWith('.md')
      ) {
        const text = Buffer.from(dataBase64, 'base64').toString('utf-8').trim();
        res.json({ text: text.slice(0, 15000) });
        return;
      }

      if (mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')) {
        assertGeminiConfigured();
        const interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: [
            {
              type: 'document',
              mime_type: 'application/pdf',
              data: dataBase64,
            },
            {
              type: 'text',
              text: 'Extract the complete text content of this resume cleanly in plain text. Preserve section headings, roles, companies, dates, achievements, metrics, and skills. Do not add commentary.',
            },
          ],
          store: false,
        });

        const extracted = interaction.output_text?.trim() || '';
        if (!extracted) {
          res.status(422).json({
            error: 'Could not extract text from this PDF. Try pasting your resume text instead.',
          });
          return;
        }
        res.json({ text: extracted.slice(0, 15000) });
        return;
      }

      res.status(400).json({
        error: 'Unsupported file format. Upload a PDF, TXT, or Markdown (.md) resume, or paste text directly.',
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ---------- Interview Sessions & Scorecards (User-Scoped) ----------

  app.get('/api/interviews', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const sessions = await listInterviewSessionsByUser(req.user!.id);
      res.json({ sessions });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/interviews', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      assertGeminiConfigured();
      const userId = req.user!.id;

      const companyName = sanitizeString(req.body?.companyName, 120);
      const roleTitle = sanitizeString(req.body?.roleTitle, 140);
      const jobDescription = sanitizeString(req.body?.jobDescription, 12000);
      const resumeText = sanitizeString(req.body?.resumeText, 15000);
      const interviewType = ALLOWED_TYPES.includes(req.body?.interviewType)
        ? (req.body.interviewType as InterviewType)
        : 'Mixed';
      const difficulty = ALLOWED_DIFFICULTIES.includes(req.body?.difficulty)
        ? (req.body.difficulty as DifficultyLevel)
        : 'Senior';
      const voiceName = sanitizeString(req.body?.voiceName, 80) || 'Zephyr';

      if (!companyName) {
        res.status(400).json({ error: 'Company name is required.' });
        return;
      }
      if (!jobDescription || jobDescription.length < 20) {
        res.status(400).json({ error: 'Please paste a job description (at least 20 characters).' });
        return;
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const session: InterviewSession = {
        id,
        userId,
        companyName,
        roleTitle,
        jobDescription,
        resumeText,
        interviewType,
        difficulty,
        voiceName,
        status: 'live',
        durationSeconds: 0,
        transcript: [],
        scorecard: null,
        createdAt: now,
        updatedAt: now,
      };

      await createInterviewSession(session);
      const { token, expiresAt } = mintSessionToken(id);
      res.status(201).json({ session, wsToken: token, expiresAt });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/interviews/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const session = await getInterviewSessionForUser(id, req.user!.id);
      if (!session) {
        res.status(404).json({ error: 'Interview session not found.' });
        return;
      }
      res.json({ session });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/interviews/:id/token', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const session = await getInterviewSessionForUser(id, req.user!.id);
      if (!session) {
        res.status(404).json({ error: 'Interview session not found.' });
        return;
      }
      assertGeminiConfigured();
      const { token, expiresAt } = mintSessionToken(id);
      res.json({ wsToken: token, expiresAt });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/interviews/:id/analyze', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      const userId = req.user!.id;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const existing = await getInterviewSessionForUser(id, userId);
      if (!existing) {
        res.status(404).json({ error: 'Interview session not found.' });
        return;
      }

      const clientTranscript = sanitizeTranscript(req.body?.transcript);
      const finalTranscript =
        clientTranscript.length >= existing.transcript.length
          ? clientTranscript
          : existing.transcript;

      const durationSeconds =
        typeof req.body?.durationSeconds === 'number' && Number.isFinite(req.body.durationSeconds)
          ? Math.max(0, Math.round(req.body.durationSeconds))
          : existing.durationSeconds;

      await updateInterviewSessionProgress(id, {
        status: 'completed',
        durationSeconds,
        transcript: finalTranscript,
      });

      assertGeminiConfigured();

      const prompt = buildScorecardPrompt({
        companyName: existing.companyName,
        roleTitle: existing.roleTitle,
        jobDescription: existing.jobDescription,
        resumeText: existing.resumeText,
        interviewType: existing.interviewType,
        difficulty: existing.difficulty,
        durationSeconds,
        transcript: finalTranscript,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCORECARD_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'Gemini returned an empty scorecard response. Please retry.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as Omit<InterviewScorecard, 'generatedAt'>;
      const scorecard: InterviewScorecard = {
        ...parsed,
        overallScore: Math.max(0, Math.min(100, Math.round(Number(parsed.overallScore) || 0))),
        generatedAt: new Date().toISOString(),
      };

      const updated = await updateInterviewSessionProgress(id, {
        status: 'completed',
        durationSeconds,
        transcript: finalTranscript,
        scorecard,
      });

      // Persist extracted Q&A pairs to the user's Question Library if not already saved for this session
      const existingQuestions = await listQuestionsByUser(userId);
      const alreadyExtracted = existingQuestions.some((q) => q.sessionId === id);
      let savedQuestionsCount = 0;

      if (!alreadyExtracted && Array.isArray(parsed.extractedQuestions) && parsed.extractedQuestions.length > 0) {
        const now = new Date().toISOString();
        const itemsToInsert: QuestionLibraryItem[] = parsed.extractedQuestions
          .filter((item) => item && typeof item.question === 'string' && item.question.trim())
          .slice(0, 6)
          .map((item) => ({
            id: crypto.randomUUID(),
            userId,
            sessionId: id,
            companyName: existing.companyName,
            roleTitle: existing.roleTitle || `${existing.companyName} Role`,
            interviewType: existing.interviewType,
            difficulty: existing.difficulty,
            topic: sanitizeString(item.topic, 60) || existing.interviewType,
            question: sanitizeString(item.question, 1200),
            userAnswer: sanitizeString(item.userAnswer, 4000),
            suggestedAnswer: sanitizeString(item.suggestedAnswer, 4000),
            feedback: '',
            status: 'Needs Review',
            source: 'interview',
            createdAt: now,
            updatedAt: now,
          }));

        if (itemsToInsert.length > 0) {
          await createQuestionItems(itemsToInsert);
          savedQuestionsCount = itemsToInsert.length;
        }
      }

      res.json({ session: updated, savedQuestionsCount });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/interviews/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid interview ID.' });
        return;
      }
      const deleted = await deleteInterviewSessionForUser(id, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Interview session not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ---------- Interview Question Library (User-Scoped) ----------

  app.get('/api/questions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const questions = await listQuestionsByUser(req.user!.id);
      res.json({ questions });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/questions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.user!.id;
      const question = sanitizeString(req.body?.question, 1200);
      const companyName = sanitizeString(req.body?.companyName, 120) || 'General';
      const roleTitle = sanitizeString(req.body?.roleTitle, 140) || 'Target Role';
      const topic = sanitizeString(req.body?.topic, 60) || 'Core';
      const userAnswer = sanitizeString(req.body?.userAnswer, 4000);
      const suggestedAnswer = sanitizeString(req.body?.suggestedAnswer, 4000);
      const interviewType = ALLOWED_TYPES.includes(req.body?.interviewType)
        ? (req.body.interviewType as InterviewType)
        : 'Mixed';
      const difficulty = ALLOWED_DIFFICULTIES.includes(req.body?.difficulty)
        ? (req.body.difficulty as DifficultyLevel)
        : 'Senior';

      if (!question || question.length < 8) {
        res.status(400).json({ error: 'Please enter an interview question (at least 8 characters).' });
        return;
      }

      const now = new Date().toISOString();
      const item: QuestionLibraryItem = {
        id: crypto.randomUUID(),
        userId,
        sessionId: null,
        companyName,
        roleTitle,
        interviewType,
        difficulty,
        topic,
        question,
        userAnswer,
        suggestedAnswer,
        feedback: '',
        status: userAnswer ? 'Practiced' : 'Needs Review',
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      };

      await createQuestionItems([item]);
      res.status(201).json({ question: item });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/questions/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      assertGeminiConfigured();
      const userId = req.user!.id;
      const user = await findUserById(userId);

      const companyName = sanitizeString(req.body?.companyName, 120) || 'Top Tech Company';
      const roleTitle =
        sanitizeString(req.body?.roleTitle, 140) || user?.defaultRoleTitle || 'Software Engineer';
      const focusTopic = sanitizeString(req.body?.focusTopic, 120);
      const interviewType = ALLOWED_TYPES.includes(req.body?.interviewType)
        ? (req.body.interviewType as InterviewType)
        : 'Mixed';
      const difficulty = ALLOWED_DIFFICULTIES.includes(req.body?.difficulty)
        ? (req.body.difficulty as DifficultyLevel)
        : user?.preferredDifficulty || 'Senior';
      const count = Math.min(5, Math.max(1, Number(req.body?.count) || 3));

      const prompt = buildQuestionGenerationPrompt({
        companyName,
        roleTitle,
        interviewType,
        difficulty,
        focusTopic,
        resumeText: user?.savedResumeText || '',
        count,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: QUESTION_GENERATION_SCHEMA,
        },
        store: false,
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini returned no questions. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        questions?: Array<{ topic?: string; question?: string; suggestedAnswer?: string }>;
      };

      const now = new Date().toISOString();
      const createdItems: QuestionLibraryItem[] = (parsed.questions || [])
        .filter((q) => q && typeof q.question === 'string' && q.question.trim())
        .slice(0, 5)
        .map((q) => ({
          id: crypto.randomUUID(),
          userId,
          sessionId: null,
          companyName,
          roleTitle,
          interviewType,
          difficulty,
          topic: sanitizeString(q.topic, 60) || focusTopic || interviewType,
          question: sanitizeString(q.question, 1200),
          userAnswer: '',
          suggestedAnswer: sanitizeString(q.suggestedAnswer, 4000),
          feedback: '',
          status: 'Needs Review',
          source: 'generated',
          createdAt: now,
          updatedAt: now,
        }));

      await createQuestionItems(createdItems);
      res.status(201).json({ questions: createdItems });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.patch('/api/questions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid question ID.' });
        return;
      }
      const updates: Parameters<typeof updateQuestionForUser>[2] = {};
      if (req.body?.userAnswer !== undefined) {
        updates.userAnswer = sanitizeString(req.body.userAnswer, 4000);
      }
      if (req.body?.suggestedAnswer !== undefined) {
        updates.suggestedAnswer = sanitizeString(req.body.suggestedAnswer, 4000);
      }
      if (req.body?.topic !== undefined) {
        updates.topic = sanitizeString(req.body.topic, 60);
      }
      if (req.body?.status !== undefined && ALLOWED_QUESTION_STATUSES.includes(req.body.status)) {
        updates.status = req.body.status as QuestionStatus;
      }

      const updated = await updateQuestionForUser(id, req.user!.id, updates);
      if (!updated) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }
      res.json({ question: updated });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/questions/:id/feedback', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      assertGeminiConfigured();
      const { id } = req.params;
      const userId = req.user!.id;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid question ID.' });
        return;
      }

      const item = await getQuestionForUser(id, userId);
      if (!item) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const userAnswer =
        sanitizeString(req.body?.userAnswer, 4000) || item.userAnswer.trim();
      if (userAnswer.length < 10) {
        res.status(400).json({ error: 'Please write an answer (at least 10 characters) before requesting feedback.' });
        return;
      }

      const prompt = buildAnswerFeedbackPrompt({
        companyName: item.companyName,
        roleTitle: item.roleTitle,
        difficulty: item.difficulty,
        question: item.question,
        userAnswer,
        suggestedAnswer: item.suggestedAnswer,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        store: false,
      });

      const feedback = interaction.output_text?.trim();
      if (!feedback) {
        res.status(502).json({ error: 'Gemini returned empty feedback. Please retry.' });
        return;
      }

      const updated = await updateQuestionForUser(id, userId, {
        userAnswer,
        feedback,
        status: item.status === 'Mastered' ? 'Mastered' : 'Practiced',
      });

      res.json({ question: updated });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/questions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { id } = req.params;
      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid question ID.' });
        return;
      }
      const deleted = await deleteQuestionForUser(id, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // ---------- WebSocket Live Audio Bridge ----------

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname === '/ws/interview') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, request: http.IncomingMessage) => {
    const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
    const sessionId = url.searchParams.get('sessionId') || '';
    const token = url.searchParams.get('token') || '';
    const isResumeReconnect = url.searchParams.get('reconnect') === '1';

    if (!isValidId(sessionId) || !verifySessionToken(sessionId, token)) {
      clientWs.send(JSON.stringify({ type: 'error', message: 'Unauthorized or expired session token.' }));
      clientWs.close(4001, 'Unauthorized');
      return;
    }

    const sessionRecord = await getInterviewSessionById(sessionId);
    if (!sessionRecord) {
      clientWs.send(JSON.stringify({ type: 'error', message: 'Interview session not found.' }));
      clientWs.close(4004, 'Not found');
      return;
    }

    try {
      assertGeminiConfigured();
    } catch (err) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: err instanceof Error ? err.message : 'Gemini API key is missing.',
        }),
      );
      clientWs.close(4003, 'Configuration error');
      return;
    }

    const transcriptBuffer: TranscriptTurn[] = [...sessionRecord.transcript];
    let lastDurationSeconds = sessionRecord.durationSeconds || 0;
    let isClosed = false;
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

    let systemInstruction = buildInterviewerSystemPrompt(sessionRecord);
    if (isResumeReconnect && transcriptBuffer.length > 0) {
      const recentContext = transcriptBuffer
        .slice(-8)
        .map((t) => `${t.speaker === 'interviewer' ? 'Interviewer' : 'Candidate'}: ${t.text}`)
        .join('\n');
      systemInstruction += `\n\nRECONNECTION CONTEXT:\nThe connection dropped momentarily. Continue the interview smoothly from where you left off without repeating earlier questions:\n${recentContext}`;
    }

    const persistProgress = async () => {
      try {
        await updateInterviewSessionProgress(sessionId, {
          transcript: transcriptBuffer,
          durationSeconds: lastDurationSeconds,
        });
      } catch (err) {
        console.error('[ws] Failed to persist transcript progress:', err);
      }
    };

    const persistInterval = setInterval(() => {
      void persistProgress();
    }, 8000);

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      clearInterval(persistInterval);
      void persistProgress();
      try {
        liveSession?.close();
      } catch {
        // ignore
      }
    };

    try {
      liveSession = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: sessionRecord.voiceName || 'Zephyr',
              },
            },
          },
          systemInstruction,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              const text = content.inputTranscription.text;
              mergeTranscriptChunk(transcriptBuffer, 'candidate', text);
              clientWs.send(JSON.stringify({ type: 'input_transcript', text }));
            }

            if (content?.outputTranscription?.text) {
              const text = content.outputTranscription.text;
              mergeTranscriptChunk(transcriptBuffer, 'interviewer', text);
              clientWs.send(JSON.stringify({ type: 'output_transcript', text }));
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
              }
            }

            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }

            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turn_complete' }));
            }
          },
          onerror: (err: unknown) => {
            console.error('[live] Gemini Live error:', err);
            if (clientWs.readyState === WebSocket.OPEN) {
              const { message } = extractApiError(err);
              clientWs.send(JSON.stringify({ type: 'error', message }));
            }
          },
          onclose: (event: { reason?: string; code?: number }) => {
            if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'session_closed',
                  reason: event?.reason || 'Live voice session closed',
                }),
              );
            }
          },
        },
      });

      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'ready' }));
        liveSession.sendRealtimeInput({
          text: isResumeReconnect
            ? 'I am back on the line. Please briefly acknowledge and continue where we left off.'
            : 'Hello, I am ready to begin the interview.',
        });
      }
    } catch (err) {
      const { message } = extractApiError(err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message }));
        clientWs.close(1011, 'Gemini Live connection failed');
      }
      cleanup();
      return;
    }

    clientWs.on('message', (rawData) => {
      if (isClosed || !liveSession) return;
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          data?: string;
          text?: string;
          durationSeconds?: number;
        };

        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          const clean = msg.text.trim().slice(0, 1000);
          mergeTranscriptChunk(transcriptBuffer, 'candidate', clean);
          liveSession.sendRealtimeInput({ text: clean });
        } else if (
          msg.type === 'duration' &&
          typeof msg.durationSeconds === 'number' &&
          Number.isFinite(msg.durationSeconds)
        ) {
          lastDurationSeconds = Math.max(0, Math.round(msg.durationSeconds));
        } else if (msg.type === 'end') {
          cleanup();
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1000, 'Interview ended');
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cadence server listening on http://0.0.0.0:${PORT} (db: ${getDatabaseMode()})`);
  });

  const shutdown = async () => {
    await closeDatabase();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void startServer();
