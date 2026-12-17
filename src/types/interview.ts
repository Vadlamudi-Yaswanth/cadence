export type InterviewType = 'Technical' | 'Behavioral' | 'Mixed';

export type DifficultyLevel = 'Junior' | 'Mid-Level' | 'Senior' | 'Staff';

export type InterviewStatus = 'setup' | 'live' | 'completed';

export type QuestionStatus = 'Needs Review' | 'Practiced' | 'Mastered';

export interface VoiceOption {
  id: string;
  displayName: string;
  description: string;
  gender: string;
  accent: string;
}

export interface TranscriptTurn {
  id: string;
  speaker: 'interviewer' | 'candidate';
  text: string;
  timestampMs: number;
}

export interface DimensionScore {
  name: string;
  score: number;
  rationale: string;
}

export interface StrengthItem {
  title: string;
  evidence: string;
}

export interface GapItem {
  question: string;
  candidateAnswerSummary: string;
  issue: string;
  severity: 'High' | 'Medium' | 'Low';
}

export interface ImprovedResponseItem {
  question: string;
  whyItWasTough: string;
  suggestedResponse: string;
}

export interface ExtractedQuestionPair {
  question: string;
  userAnswer: string;
  suggestedAnswer: string;
  topic: string;
}

export interface InterviewScorecard {
  overallScore: number;
  hireSignal: 'Strong Hire' | 'Hire' | 'Leaning Hire' | 'Leaning No' | 'No Hire';
  executiveSummary: string;
  dimensionScores: DimensionScore[];
  keyStrengths: StrengthItem[];
  gapsAndWeakAnswers: GapItem[];
  improvedResponses: ImprovedResponseItem[];
  extractedQuestions?: ExtractedQuestionPair[];
  generatedAt: string;
}

export interface InterviewSession {
  id: string;
  userId: string;
  companyName: string;
  roleTitle: string;
  jobDescription: string;
  resumeText: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  voiceName: string;
  status: InterviewStatus;
  durationSeconds: number;
  transcript: TranscriptTurn[];
  scorecard: InterviewScorecard | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateInterviewInput {
  companyName: string;
  roleTitle?: string;
  jobDescription: string;
  resumeText?: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  voiceName: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  savedResumeText: string;
  targetCompanies: string[];
  defaultRoleTitle: string;
  preferredDifficulty: DifficultyLevel;
  preferredVoice: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export interface QuestionLibraryItem {
  id: string;
  userId: string;
  sessionId: string | null;
  companyName: string;
  roleTitle: string;
  interviewType: InterviewType;
  difficulty: DifficultyLevel;
  topic: string;
  question: string;
  userAnswer: string;
  suggestedAnswer: string;
  feedback: string;
  status: QuestionStatus;
  source: 'interview' | 'generated' | 'manual';
  createdAt: string;
  updatedAt: string;
}
