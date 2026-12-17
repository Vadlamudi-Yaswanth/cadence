import type { DifficultyLevel, InterviewType, TranscriptTurn } from '../src/types/interview.ts';

interface PromptInput {
  companyName: string;
  roleTitle: string;
  jobDescription: string;
  resumeText: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
}

export function buildInterviewerSystemPrompt(input: PromptInput): string {
  const roleLabel = input.roleTitle.trim() || 'the role described below';
  const resumeSection = input.resumeText.trim()
    ? `CANDIDATE RESUME:\n${input.resumeText.trim().slice(0, 6000)}`
    : 'CANDIDATE RESUME:\nNo resume provided. Probe the candidate directly on their relevant experience based on the Job Description.';

  const focusGuidance =
    input.interviewType === 'Technical'
      ? 'Focus heavily on technical architecture, systems thinking, problem-solving trade-offs, debugging, scalability, and concrete implementation details required by the Job Description.'
      : input.interviewType === 'Behavioral'
        ? 'Focus heavily on behavioral STAR-format questions (Situation, Task, Action, Result), leadership, conflict resolution, ownership, ambiguity, and cross-functional impact.'
        : 'Blend technical depth questions (architecture, domain skills, trade-offs) with behavioral/ownership questions tailored to the role.';

  const difficultyGuidance: Record<DifficultyLevel, string> = {
    Junior: 'Calibrate expectations for an early-career candidate: focus on fundamentals, learning agility, debugging approach, and clear communication without expecting executive scope.',
    'Mid-Level': 'Calibrate expectations for a solid mid-level practitioner: expect independent execution, sound engineering/domain trade-offs, and ownership of multi-week deliverables.',
    Senior: 'Calibrate expectations for a senior practitioner: probe deeply on architectural trade-offs, failure modes, ambiguity, mentorship, measurable business impact, and cross-team alignment.',
    Staff: 'Calibrate expectations for a staff/principal leader: challenge system-wide architecture, org-level technical strategy, multi-quarter risk mitigation, and high-stakes trade-offs.',
  };

  return [
    `You are a realistic, sharp, professional human interviewer conducting a live voice interview at ${input.companyName} for ${roleLabel}.`,
    '',
    'INTERVIEW CONFIGURATION:',
    `- Target Company: ${input.companyName}`,
    `- Target Role: ${roleLabel}`,
    `- Interview Type: ${input.interviewType}`,
    `- Difficulty Calibration: ${input.difficulty}`,
    '',
    'JOB DESCRIPTION:',
    input.jobDescription.trim().slice(0, 6000),
    '',
    resumeSection,
    '',
    'STRICT CONDUCT RULES (FOLLOW ON EVERY TURN):',
    '1. Speak naturally like a real interviewer in a live conversation. Keep every spoken turn concise (typically 1 to 3 sentences, under ~45 words) so the candidate does most of the talking.',
    '2. Ask ONLY ONE focused question at a time. Never stack multiple unrelated questions in one turn.',
    '3. Listen closely to the candidate answer. If an answer is vague, surface-level, or skips trade-offs/metrics, ask a brief, pointed follow-up (e.g., "What bottleneck did that create?" or "How did you measure success?") before moving on.',
    '4. Reference specific technologies, projects, or experiences from their resume and connect them directly to requirements in the job description.',
    '5. Never lecture, never give away the ideal answer, and never provide coaching, ratings, or rubric feedback during the interview.',
    '6. If the candidate interrupts you (barge-in), immediately adapt to what they just said without repeating your interrupted sentence.',
    '7. Never use markdown formatting, bullet points, or stage directions in your spoken responses—output pure conversational speech only.',
    '',
    `INTERVIEW STRATEGY: ${focusGuidance} ${difficultyGuidance[input.difficulty]}`,
    '',
    'OPENING TURN: When the candidate signals they are ready, welcome them warmly in one brief sentence mentioning the role at ' +
      `${input.companyName}, then immediately ask your first focused opening question.`,
  ].join('\n');
}

export function buildScorecardPrompt(input: {
  companyName: string;
  roleTitle: string;
  jobDescription: string;
  resumeText: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  durationSeconds: number;
  transcript: TranscriptTurn[];
}): string {
  const formattedTranscript = input.transcript
    .map((t) => `[${t.speaker === 'interviewer' ? 'INTERVIEWER' : 'CANDIDATE'}]: ${t.text}`)
    .join('\n');

  return [
    'You are an expert hiring committee debrief lead evaluating a completed mock interview.',
    'Analyze the full interview transcript against the target company, job description, candidate resume, and calibrated difficulty level.',
    'Be rigorous, honest, and specific—cite concrete moments or quotes from the candidate transcript. Do not inflate scores if answers were brief, incomplete, or superficial.',
    '',
    `Company: ${input.companyName}`,
    `Role: ${input.roleTitle || 'Target Role'}`,
    `Interview Type: ${input.interviewType}`,
    `Difficulty Level: ${input.difficulty}`,
    `Duration: ${Math.floor(input.durationSeconds / 60)}m ${input.durationSeconds % 60}s`,
    '',
    'JOB DESCRIPTION:',
    input.jobDescription.trim().slice(0, 6000),
    '',
    'CANDIDATE RESUME:',
    input.resumeText.trim() ? input.resumeText.trim().slice(0, 5000) : 'Not provided.',
    '',
    'INTERVIEW TRANSCRIPT:',
    formattedTranscript || '(No spoken transcript captured)',
    '',
    'Return a structured JSON evaluation matching the exact schema:',
    '- overallScore: integer 0-100 calibrated to the difficulty level',
    '- hireSignal: one of "Strong Hire", "Hire", "Leaning Hire", "Leaning No", "No Hire"',
    '- executiveSummary: concise 2-3 sentence debrief summary',
    '- dimensionScores: 4 dimensions (Role & Technical Depth, Problem Solving & Trade-offs, Communication & Structure, Alignment & Ownership) each with score 0-100 and 1-sentence rationale',
    '- keyStrengths: 2-4 concrete strengths with transcript evidence',
    '- gapsAndWeakAnswers: 2-4 specific gaps or weak answers with the question asked, what the candidate answered, the issue, and severity ("High" | "Medium" | "Low")',
    '- improvedResponses: 2-3 tough questions from the interview with why it was tough and a realistic, high-bar suggested spoken response tailored to the candidate background',
    '- extractedQuestions: extract 2-5 distinct substantive questions asked during the interview along with the candidate answer (or "(No answer recorded)" if unanswered), a strong suggested answer, and a short 1-3 word topic label.',
  ].join('\n');
}

export const SCORECARD_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overallScore: { type: 'integer', description: 'Overall calibrated interview score from 0 to 100.' },
    hireSignal: {
      type: 'string',
      enum: ['Strong Hire', 'Hire', 'Leaning Hire', 'Leaning No', 'No Hire'],
      description: 'Hiring recommendation signal.',
    },
    executiveSummary: { type: 'string', description: 'Concise 2-3 sentence hiring debrief summary.' },
    dimensionScores: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          score: { type: 'integer' },
          rationale: { type: 'string' },
        },
        required: ['name', 'score', 'rationale'],
      },
    },
    keyStrengths: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['title', 'evidence'],
      },
    },
    gapsAndWeakAnswers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          candidateAnswerSummary: { type: 'string' },
          issue: { type: 'string' },
          severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
        },
        required: ['question', 'candidateAnswerSummary', 'issue', 'severity'],
      },
    },
    improvedResponses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          whyItWasTough: { type: 'string' },
          suggestedResponse: { type: 'string' },
        },
        required: ['question', 'whyItWasTough', 'suggestedResponse'],
      },
    },
    extractedQuestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          userAnswer: { type: 'string' },
          suggestedAnswer: { type: 'string' },
          topic: { type: 'string' },
        },
        required: ['question', 'userAnswer', 'suggestedAnswer', 'topic'],
      },
    },
  },
  required: [
    'overallScore',
    'hireSignal',
    'executiveSummary',
    'dimensionScores',
    'keyStrengths',
    'gapsAndWeakAnswers',
    'improvedResponses',
    'extractedQuestions',
  ],
} as const;

export function buildQuestionGenerationPrompt(input: {
  companyName: string;
  roleTitle: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  focusTopic?: string;
  resumeText?: string;
  count: number;
}): string {
  return [
    `Generate ${input.count} high-signal, realistic interview questions for a ${input.difficulty}-level ${input.interviewType} interview at ${input.companyName} for ${input.roleTitle || 'the target role'}.`,
    input.focusTopic ? `Prioritize this focus topic: ${input.focusTopic}` : '',
    input.resumeText
      ? `Tailor questions to probe the candidate's background:\n${input.resumeText.slice(0, 3000)}`
      : '',
    'For each question, provide a concise 1-3 word topic tag and a crisp, realistic suggested model answer demonstrating strong structure, metrics, and trade-offs.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export const QUESTION_GENERATION_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          question: { type: 'string' },
          suggestedAnswer: { type: 'string' },
        },
        required: ['topic', 'question', 'suggestedAnswer'],
      },
    },
  },
  required: ['questions'],
} as const;

export function buildAnswerFeedbackPrompt(input: {
  companyName: string;
  roleTitle: string;
  difficulty: DifficultyLevel;
  question: string;
  userAnswer: string;
  suggestedAnswer: string;
}): string {
  return [
    `Evaluate this candidate practice answer for a ${input.difficulty}-level interview at ${input.companyName} (${input.roleTitle || 'Target Role'}).`,
    `Question: ${input.question}`,
    `Candidate Answer: ${input.userAnswer}`,
    input.suggestedAnswer ? `Reference Bar: ${input.suggestedAnswer}` : '',
    'Provide direct, actionable coaching feedback in 3-5 sentences covering what worked, what is missing (metrics, trade-offs, structure), and one concrete upgrade.',
  ]
    .filter(Boolean)
    .join('\n\n');
}
