import fs from 'fs';
import path from 'path';
import { MongoClient, ServerApiVersion, type Collection, type MongoClientOptions } from 'mongodb';
import type {
  DifficultyLevel,
  InterviewScorecard,
  InterviewSession,
  InterviewStatus,
  QuestionLibraryItem,
  QuestionStatus,
  StoredUser,
  TranscriptTurn,
} from '../src/types/interview.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const INTERVIEWS_FILE = path.join(DATA_DIR, 'interviews.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const QUESTIONS_FILE = path.join(DATA_DIR, 'questions.json');

let mongoClient: MongoClient | null = null;
let interviewsCol: Collection<InterviewSession> | null = null;
let usersCol: Collection<StoredUser> | null = null;
let questionsCol: Collection<QuestionLibraryItem> | null = null;
let dbMode: 'mongodb' | 'local-file' = 'local-file';
let initPromise: Promise<void> | null = null;

function ensureFallbackFiles(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  for (const file of [INTERVIEWS_FILE, USERS_FILE, QUESTIONS_FILE]) {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify([], null, 2), 'utf-8');
    }
  }
}

function readLocalList<T>(filePath: string): T[] {
  ensureFallbackFiles();
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalList<T>(filePath: string, items: T[]): void {
  ensureFallbackFiles();
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf-8');
}

async function tryConnectMongo(
  uri: string,
  dbName: string,
  options: MongoClientOptions,
): Promise<MongoClient> {
  const client = new MongoClient(uri, options);
  try {
    await client.connect();
    await client.db(dbName).command({ ping: 1 });
    return client;
  } catch (err) {
    await client.close().catch(() => undefined);
    throw err;
  }
}

export async function initDatabase(): Promise<'mongodb' | 'local-file'> {
  if (initPromise) {
    await initPromise;
    return dbMode;
  }

  initPromise = (async () => {
    const rawUri = process.env.MONGODB_URI?.trim() || '';
    const uri = rawUri.replace(/^["']|["']$/g, '').trim();
    const dbName = (process.env.MONGODB_DB_NAME?.trim() || 'cadence_interviews').replace(
      /^["']|["']$/g,
      '',
    );

    if (!uri) {
      ensureFallbackFiles();
      dbMode = 'local-file';
      return;
    }

    const baseOptions: MongoClientOptions = {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      family: 4,
      autoSelectFamily: false,
    };

    try {
      let client: MongoClient;
      try {
        client = await tryConnectMongo(uri, dbName, {
          ...baseOptions,
          serverApi: {
            version: ServerApiVersion.v1,
            strict: true,
            deprecationErrors: false,
          },
        });
      } catch {
        client = await tryConnectMongo(uri, dbName, baseOptions);
      }

      mongoClient = client;
      const db = client.db(dbName);
      usersCol = db.collection<StoredUser>('users');
      interviewsCol = db.collection<InterviewSession>('interviews');
      questionsCol = db.collection<QuestionLibraryItem>('question_library');

      await usersCol.createIndex({ id: 1 }, { unique: true });
      await usersCol.createIndex({ email: 1 }, { unique: true });
      await interviewsCol.createIndex({ id: 1 }, { unique: true });
      await interviewsCol.createIndex({ userId: 1, createdAt: -1 });
      await questionsCol.createIndex({ id: 1 }, { unique: true });
      await questionsCol.createIndex({ userId: 1, createdAt: -1 });
      dbMode = 'mongodb';
    } catch {
      console.info(
        '[db] MongoDB connection unavailable (check Atlas Network Access allowlist 0.0.0.0/0); continuing with local JSON store.',
      );
      ensureFallbackFiles();
      dbMode = 'local-file';
    }
  })();

  await initPromise;
  return dbMode;
}

export function getDatabaseMode(): 'mongodb' | 'local-file' {
  return dbMode;
}

export function isValidId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

// ---------- Users & Profiles ----------

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  await initDatabase();
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  if (usersCol) {
    return usersCol.findOne({ email: normalized }, { projection: { _id: 0 } });
  }
  const users = readLocalList<StoredUser>(USERS_FILE);
  return users.find((u) => u.email === normalized) ?? null;
}

export async function findUserById(userId: string): Promise<StoredUser | null> {
  if (!isValidId(userId)) return null;
  await initDatabase();
  if (usersCol) {
    return usersCol.findOne({ id: userId }, { projection: { _id: 0 } });
  }
  const users = readLocalList<StoredUser>(USERS_FILE);
  return users.find((u) => u.id === userId) ?? null;
}

export async function createUser(user: StoredUser): Promise<StoredUser> {
  await initDatabase();
  if (usersCol) {
    await usersCol.insertOne({ ...user });
    return user;
  }
  const users = readLocalList<StoredUser>(USERS_FILE);
  users.push(user);
  writeLocalList(USERS_FILE, users);
  return user;
}

export async function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    savedResumeText?: string;
    targetCompanies?: string[];
    defaultRoleTitle?: string;
    preferredDifficulty?: DifficultyLevel;
    preferredVoice?: string;
  },
): Promise<StoredUser | null> {
  if (!isValidId(userId)) return null;
  await initDatabase();
  const updatedAt = new Date().toISOString();

  const safeSet: Partial<StoredUser> = { updatedAt };
  if (updates.name !== undefined) safeSet.name = updates.name;
  if (updates.savedResumeText !== undefined) safeSet.savedResumeText = updates.savedResumeText;
  if (updates.targetCompanies !== undefined) safeSet.targetCompanies = updates.targetCompanies;
  if (updates.defaultRoleTitle !== undefined) safeSet.defaultRoleTitle = updates.defaultRoleTitle;
  if (updates.preferredDifficulty !== undefined)
    safeSet.preferredDifficulty = updates.preferredDifficulty;
  if (updates.preferredVoice !== undefined) safeSet.preferredVoice = updates.preferredVoice;

  if (usersCol) {
    const res = await usersCol.findOneAndUpdate(
      { id: userId },
      { $set: safeSet },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    return res ?? null;
  }

  const users = readLocalList<StoredUser>(USERS_FILE);
  const idx = users.findIndex((u) => u.id === userId);
  if (idx === -1) return null;
  users[idx] = { ...users[idx], ...safeSet };
  writeLocalList(USERS_FILE, users);
  return users[idx];
}

// ---------- Interview Sessions ----------

export async function createInterviewSession(session: InterviewSession): Promise<InterviewSession> {
  await initDatabase();
  if (interviewsCol) {
    await interviewsCol.insertOne({ ...session });
    return session;
  }
  const sessions = readLocalList<InterviewSession>(INTERVIEWS_FILE);
  sessions.unshift(session);
  writeLocalList(INTERVIEWS_FILE, sessions);
  return session;
}

export async function listInterviewSessionsByUser(userId: string): Promise<InterviewSession[]> {
  if (!isValidId(userId)) return [];
  await initDatabase();
  if (interviewsCol) {
    return interviewsCol
      .find({ userId }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
  }
  return readLocalList<InterviewSession>(INTERVIEWS_FILE)
    .filter((s) => s.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getInterviewSessionById(id: string): Promise<InterviewSession | null> {
  if (!isValidId(id)) return null;
  await initDatabase();
  if (interviewsCol) {
    return interviewsCol.findOne({ id }, { projection: { _id: 0 } });
  }
  const sessions = readLocalList<InterviewSession>(INTERVIEWS_FILE);
  return sessions.find((s) => s.id === id) ?? null;
}

export async function getInterviewSessionForUser(
  id: string,
  userId: string,
): Promise<InterviewSession | null> {
  if (!isValidId(id) || !isValidId(userId)) return null;
  await initDatabase();
  if (interviewsCol) {
    return interviewsCol.findOne({ id, userId }, { projection: { _id: 0 } });
  }
  const sessions = readLocalList<InterviewSession>(INTERVIEWS_FILE);
  return sessions.find((s) => s.id === id && s.userId === userId) ?? null;
}

export async function updateInterviewSessionProgress(
  id: string,
  updates: {
    status?: InterviewStatus;
    durationSeconds?: number;
    transcript?: TranscriptTurn[];
    scorecard?: InterviewScorecard | null;
  },
): Promise<InterviewSession | null> {
  if (!isValidId(id)) return null;
  await initDatabase();
  const updatedAt = new Date().toISOString();

  const safeSet: Partial<InterviewSession> = { updatedAt };
  if (updates.status !== undefined) safeSet.status = updates.status;
  if (updates.durationSeconds !== undefined) safeSet.durationSeconds = updates.durationSeconds;
  if (updates.transcript !== undefined) safeSet.transcript = updates.transcript;
  if (updates.scorecard !== undefined) safeSet.scorecard = updates.scorecard;

  if (interviewsCol) {
    const result = await interviewsCol.findOneAndUpdate(
      { id },
      { $set: safeSet },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    return result ?? null;
  }

  const sessions = readLocalList<InterviewSession>(INTERVIEWS_FILE);
  const idx = sessions.findIndex((s) => s.id === id);
  if (idx === -1) return null;
  sessions[idx] = { ...sessions[idx], ...safeSet };
  writeLocalList(INTERVIEWS_FILE, sessions);
  return sessions[idx];
}

export async function deleteInterviewSessionForUser(id: string, userId: string): Promise<boolean> {
  if (!isValidId(id) || !isValidId(userId)) return false;
  await initDatabase();
  if (interviewsCol) {
    const res = await interviewsCol.deleteOne({ id, userId });
    return res.deletedCount > 0;
  }
  const sessions = readLocalList<InterviewSession>(INTERVIEWS_FILE);
  const filtered = sessions.filter((s) => !(s.id === id && s.userId === userId));
  if (filtered.length === sessions.length) return false;
  writeLocalList(INTERVIEWS_FILE, filtered);
  return true;
}

// ---------- Question Library ----------

export async function createQuestionItems(
  items: QuestionLibraryItem[],
): Promise<QuestionLibraryItem[]> {
  if (items.length === 0) return [];
  await initDatabase();
  if (questionsCol) {
    await questionsCol.insertMany(items.map((item) => ({ ...item })));
    return items;
  }
  const existing = readLocalList<QuestionLibraryItem>(QUESTIONS_FILE);
  const updated = [...items, ...existing];
  writeLocalList(QUESTIONS_FILE, updated);
  return items;
}

export async function listQuestionsByUser(userId: string): Promise<QuestionLibraryItem[]> {
  if (!isValidId(userId)) return [];
  await initDatabase();
  if (questionsCol) {
    return questionsCol
      .find({ userId }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
  }
  return readLocalList<QuestionLibraryItem>(QUESTIONS_FILE)
    .filter((q) => q.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function getQuestionForUser(
  id: string,
  userId: string,
): Promise<QuestionLibraryItem | null> {
  if (!isValidId(id) || !isValidId(userId)) return null;
  await initDatabase();
  if (questionsCol) {
    return questionsCol.findOne({ id, userId }, { projection: { _id: 0 } });
  }
  const items = readLocalList<QuestionLibraryItem>(QUESTIONS_FILE);
  return items.find((q) => q.id === id && q.userId === userId) ?? null;
}

export async function updateQuestionForUser(
  id: string,
  userId: string,
  updates: {
    userAnswer?: string;
    suggestedAnswer?: string;
    feedback?: string;
    status?: QuestionStatus;
    topic?: string;
  },
): Promise<QuestionLibraryItem | null> {
  if (!isValidId(id) || !isValidId(userId)) return null;
  await initDatabase();
  const updatedAt = new Date().toISOString();

  const safeSet: Partial<QuestionLibraryItem> = { updatedAt };
  if (updates.userAnswer !== undefined) safeSet.userAnswer = updates.userAnswer;
  if (updates.suggestedAnswer !== undefined) safeSet.suggestedAnswer = updates.suggestedAnswer;
  if (updates.feedback !== undefined) safeSet.feedback = updates.feedback;
  if (updates.status !== undefined) safeSet.status = updates.status;
  if (updates.topic !== undefined) safeSet.topic = updates.topic;

  if (questionsCol) {
    const res = await questionsCol.findOneAndUpdate(
      { id, userId },
      { $set: safeSet },
      { returnDocument: 'after', projection: { _id: 0 } },
    );
    return res ?? null;
  }

  const items = readLocalList<QuestionLibraryItem>(QUESTIONS_FILE);
  const idx = items.findIndex((q) => q.id === id && q.userId === userId);
  if (idx === -1) return null;
  items[idx] = { ...items[idx], ...safeSet };
  writeLocalList(QUESTIONS_FILE, items);
  return items[idx];
}

export async function deleteQuestionForUser(id: string, userId: string): Promise<boolean> {
  if (!isValidId(id) || !isValidId(userId)) return false;
  await initDatabase();
  if (questionsCol) {
    const res = await questionsCol.deleteOne({ id, userId });
    return res.deletedCount > 0;
  }
  const items = readLocalList<QuestionLibraryItem>(QUESTIONS_FILE);
  const filtered = items.filter((q) => !(q.id === id && q.userId === userId));
  if (filtered.length === items.length) return false;
  writeLocalList(QUESTIONS_FILE, filtered);
  return true;
}

export async function closeDatabase(): Promise<void> {
  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
    usersCol = null;
    interviewsCol = null;
    questionsCol = null;
  }
}
