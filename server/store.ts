import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { fields, labels, missingFields, unusualAge, validators } from '../shared/schema.ts';
import type { Answers, Answer, Field, Household, Interview, InterviewStatus, Language, Member, Proposal, Source, Voice, manualInput } from '../shared/schema.ts';

export class AppError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function requireThat(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new AppError(status, message);
}
export const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export const MINUTE = 60_000;
const START_WINDOW = 15 * MINUTE;
const CALL_WINDOW = 30 * MINUTE;
const headAnswer: Answer = { value: 'head', disposition: 'answer', source: 'manual', state: 'confirmed' };
const memberRow = (row: Record<string, unknown>) => {
  const answers: Answers = JSON.parse(row.answers as string);
  if (row.role === 'Head' && !answers.relationship) answers.relationship = headAnswer;
  return {
    id: row.id as string, name: row.name as string, role: row.role as string, minor: Boolean(row.minor),
    revision: row.revision as number, approvalRevision: row.approved as number | null, answers, interview: null as Interview | null,
  };
};
export type SessionRow = {
  id: string; member: string; mode: Interview['mode']; language: Language; voice: Voice;
  proxy: number; status: InterviewStatus; active: number; invite_expires: number; expires: number;
  invite: string | null; browser: string | null; redeemed: number | null; admitted: number; usage: number; consented: number;
};
export const publicSession = (row: SessionRow): Interview => ({
  id: row.id, mode: row.mode, language: row.language, voice: row.voice, status: row.status,
  active: Boolean(row.active), inviteExpires: row.invite_expires, expires: row.expires, proxy: Boolean(row.proxy), started: Boolean(row.admitted),
});

export class Store {
  readonly db: DatabaseSync;
  private readonly inviteSigningKey: string;
  constructor(path: string, inviteSigningKey = secret()) {
    this.inviteSigningKey = inviteSigningKey;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, token TEXT UNIQUE, expires INTEGER);
      CREATE TABLE IF NOT EXISTS household (
        id TEXT PRIMARY KEY, workspace TEXT REFERENCES workspace(id), code TEXT, name TEXT, submitted INTEGER
      );
      CREATE TABLE IF NOT EXISTS member (
        id TEXT PRIMARY KEY, household TEXT REFERENCES household(id), name TEXT, role TEXT, minor INTEGER,
        answers TEXT DEFAULT '{}', revision INTEGER DEFAULT 0, approved INTEGER
      );
      CREATE TABLE IF NOT EXISTS interview (
        id TEXT PRIMARY KEY, member TEXT REFERENCES member(id) ON DELETE CASCADE, mode TEXT, language TEXT, voice TEXT,
        proxy INTEGER, status TEXT, active INTEGER, invite TEXT UNIQUE, browser TEXT,
        invite_expires INTEGER, expires INTEGER, redeemed INTEGER, admitted INTEGER DEFAULT 0, usage INTEGER DEFAULT 0,
        consented INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS member_writer ON interview(member) WHERE active = 1;
      CREATE TABLE IF NOT EXISTS invitation_alias (
        invite TEXT PRIMARY KEY, session TEXT UNIQUE REFERENCES interview(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS answer_history (
        id INTEGER PRIMARY KEY, member TEXT REFERENCES member(id) ON DELETE CASCADE, field TEXT, source TEXT, at INTEGER, revision INTEGER
      );
      CREATE TABLE IF NOT EXISTS voice_turn (
        session TEXT REFERENCES interview(id) ON DELETE CASCADE, turn_id TEXT, result TEXT, PRIMARY KEY(session, turn_id)
      );
      CREATE TABLE IF NOT EXISTS media_cleanup (room TEXT PRIMARY KEY, until INTEGER);
    `);
    this.transaction(() => {
      if (!this.db.prepare('PRAGMA table_info(interview)').all().some(column => column.name === 'consented')) {
        this.db.exec(`ALTER TABLE interview ADD COLUMN consented INTEGER NOT NULL DEFAULT 0;
          UPDATE interview SET consented = 1 WHERE status = 'interviewing';`);
      }
    });
  }
  transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  login() {
    return this.transaction(() => {
      const token = secret();
      const workspace = randomUUID();
      this.db.prepare('INSERT INTO workspace VALUES (?, ?, ?)').run(workspace, hash(token), Date.now() + 8 * 60 * MINUTE);
      const example: Answers = Object.fromEntries(Object.entries({
        fullName: 'Mira Patnaik', relationship: 'head', age: 39, sex: 'female',
        maritalStatus: 'currently_married', motherTongue: 'Odia', education: 'graduate',
        literacy: 'literate', workedLastYear: 'yes', birthplace: 'Cuttack',
      }).map(([field, value]) => [field, { value, disposition: 'answer', state: 'confirmed', source: 'manual' }]));
      for (const [code, name, completed] of [
        ['HH-002', 'Das household', false], ['HH-003', 'Patnaik household', false],
        ['HH-004', 'Behera household', false], ['HH-001', 'Sahu household', true], ['HH-005', 'Nayak household', false],
      ] as const) {
        const household = randomUUID();
        this.db.prepare('INSERT INTO household VALUES (?, ?, ?, ?, ?)').run(household, workspace, code, name, completed ? Date.now() : null);
        if (code === 'HH-002') {
          this.addMember(household, 'Suresh', 'Head', false);
          this.addMember(household, 'Sunita', 'Member', false);
          this.addMember(household, 'Savitri', 'Member', false);
          this.addMember(household, 'Rahul', 'Member', true);
          this.addMember(household, 'Priya', 'Member', true);
        } else {
          const name = code === 'HH-003' ? 'Mira Patnaik' : code === 'HH-004' ? 'Asha Behera' : code === 'HH-005' ? 'Nila Nayak' : 'Mira Sahu';
          const id = this.addMember(household, name.split(' ')[0], 'Head', false);
          if (code === 'HH-005') {
            this.db.prepare('UPDATE member SET answers = ? WHERE id = ?')
              .run(JSON.stringify({ relationship: headAnswer, fullName: { ...example.fullName, value: name } }), id);
          } else if (code !== 'HH-004') {
            this.db.prepare('UPDATE member SET answers = ?, approved = ? WHERE id = ?')
              .run(JSON.stringify({ ...example, fullName: { ...example.fullName, value: name } }), completed ? 0 : null, id);
          }
        }
      }
      return token;
    });
  }
  workspace(token?: string) {
    requireThat(token, 401, 'Sign in to continue.');
    const row = this.db.prepare('SELECT id FROM workspace WHERE token = ? AND expires > ?').get(hash(token), Date.now());
    requireThat(row, 401, 'Your sign-in has expired.');
    return row.id as string;
  }
  logout(workspace: string) {
    this.transaction(() => {
      const sessions = this.db.prepare(`SELECT i.id FROM interview i JOIN member m ON i.member=m.id
        JOIN household h ON m.household=h.id WHERE h.workspace=? AND i.active=1`).all(workspace);
      for (const row of sessions) this.release(row.id as string, 'revoked');
      this.db.prepare('UPDATE workspace SET expires = 0 WHERE id = ?').run(workspace);
    });
  }
  addMember(household: string, name: string, role: string, minor: boolean) {
    requireThat(this.db.prepare('SELECT COUNT(*) AS count FROM member WHERE household = ?').get(household)?.count as number < 15, 409, 'This household has reached the 15-member limit.');
    requireThat(role !== 'Head' || !this.householdHead(household), 409, 'A member is already marked as head of household.');
    const id = randomUUID();
    const answers = role === 'Head' ? { relationship: headAnswer } : {};
    this.db.prepare('INSERT INTO member (id, household, name, role, minor, answers) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, household, name, role, Number(minor), JSON.stringify(answers));
    return id;
  }
  household(id: string, workspace: string, writable = false): Household {
    const row = this.db.prepare('SELECT * FROM household WHERE id = ? AND workspace = ?').get(id, workspace);
    requireThat(row, 404, 'Household not found.');
    requireThat(!writable || !row.submitted, 409, 'This household has already been submitted.');
    return {
      id, code: row.code as string, name: row.name as string, submittedAt: row.submitted as number | null,
      members: this.db.prepare('SELECT * FROM member WHERE household = ? ORDER BY rowid').all(id)
        .map(record => this.hydrate(record)),
    };
  }
  households(workspace: string) {
    return this.db.prepare('SELECT id FROM household WHERE workspace = ? ORDER BY code').all(workspace)
      .map(row => this.household(row.id as string, workspace));
  }
  hydrate(row: Record<string, unknown>): Member {
    const member = memberRow(row);
    const i = this.db.prepare('SELECT * FROM interview WHERE member = ? ORDER BY rowid DESC LIMIT 1').get(member.id) as SessionRow | undefined;
    return { ...member, interview: i ? publicSession(i) : null };
  }
  householdHead(household: string) {
    const row = this.db.prepare(`SELECT id, name, answers FROM member WHERE household = ?
      AND (json_extract(answers, '$.relationship.value') = 'head' OR (role = 'Head' AND json_extract(answers, '$.relationship.value') IS NULL))
      ORDER BY CASE WHEN json_extract(answers, '$.relationship.value') = 'head' THEN 0 ELSE 1 END, rowid LIMIT 1`).get(household);
    if (!row) return null;
    const answers = JSON.parse(row.answers as string) as Answers;
    return { id: row.id as string, name: String(answers.fullName?.value ?? row.name) };
  }
  member(id: string, workspace?: string, writable = false) {
    const row = this.db.prepare(`
      SELECT m.*, h.workspace, h.submitted FROM member m JOIN household h ON m.household = h.id WHERE m.id = ?
    `).get(id);
    requireThat(row && (workspace === undefined || row.workspace === workspace), 404, 'Member not found.');
    requireThat(!writable || !row.submitted, 409, 'This household has already been submitted.');
    return { ...this.hydrate(row), household: row.household as string };
  }
  removeMember(id: string, workspace: string) {
    const member = this.member(id, workspace, true);
    requireThat(!member.interview?.active, 409, 'End the active session first.');
    this.db.prepare('DELETE FROM member WHERE id = ?').run(id);
  }
  persist(member: Member, answers: Answers, changed: Field[], source: Source) {
    if (changed.length === 0) return this.member(member.id);
    const revision = member.revision + 1;
    this.db.prepare('UPDATE member SET answers = ?, revision = ?, approved = NULL WHERE id = ?')
      .run(JSON.stringify(answers), revision, member.id);
    const history = this.db.prepare('INSERT INTO answer_history (member, field, source, at, revision) VALUES (?, ?, ?, ?, ?)');
    for (const field of changed) history.run(member.id, field, source, Date.now(), revision);
    return this.member(member.id);
  }
  validate(memberId: string, field: Field, value: unknown, disposition: Answer['disposition']) {
    if (disposition !== 'answer') {
      requireThat(value === null, 422, 'An unknown or declined response cannot have a value.');
      return null;
    }
    const parsed = validators[field].safeParse(value);
    requireThat(parsed.success, 422, field === 'birthplace' ? 'Enter the actual birthplace name using English letters.' :
      field === 'fullName' || field === 'motherTongue' ? `${labels[field]} must use English letters.` : `Invalid ${labels[field].toLowerCase()}.`);
    if (field === 'relationship' && value === 'head') {
      const row = this.db.prepare('SELECT household FROM member WHERE id = ?').get(memberId);
      const head = row ? this.householdHead(row.household as string) : null;
      requireThat(!head || head.id === memberId, 422, 'Another member is already recorded as head of household.');
    }
    return parsed.data;
  }
  save(memberId: string, workspace: string, input: z.infer<typeof manualInput>, options: { recording?: SessionRow; reviewed?: boolean } = {}) {
    const { recording, reviewed } = options;
    return this.transaction(() => {
      const member = this.member(memberId, workspace, true);
      requireThat(!member.interview?.active || recording && this.activeSession(recording.id).member === memberId, 409, 'End the current collection session first.');
      requireThat(member.revision === input.revision, 409, 'Answers changed. Reload the latest saved answers before updating.');
      const answers = { ...member.answers };
      const changed: Field[] = [];
      for (const field of fields) {
        const patch = input.answers[field];
        if (!patch) continue;
        const disposition = patch.disposition ?? 'answer';
        const previous = answers[field];
        if (field === 'relationship' && member.role === 'Head' && previous?.value === 'head') {
          requireThat(disposition === 'answer' && patch.value === 'head', 422, 'The household roster sets this member’s relationship to Head.');
          continue;
        }
        if (patch.value === null && disposition === 'answer') {
          if (!previous) continue;
          delete answers[field];
        } else {
          const value = this.validate(member.id, field, patch.value, disposition);
          if (previous?.value === value && previous.disposition === disposition && previous.state === 'confirmed') continue;
          answers[field] = { value, disposition, source: recording ? 'recorded' : 'manual', state: 'confirmed' };
        }
        changed.push(field);
      }
      this.persist(member, answers, changed, recording ? 'recorded' : 'manual');
      if (recording) this.release(recording.id, missingFields(answers).length ? 'incomplete' : 'completed');
      if (reviewed !== undefined) this.approveRevision(this.member(memberId), reviewed);
      return this.member(memberId);
    });
  }
  private approveRevision(member: Member, reviewedIssues: boolean) {
    requireThat(!member.interview?.active, 409, 'End this member’s active session first.');
    requireThat(!missingFields(member.answers).length, 422, 'Resolve missing and conflicting answers before approval.');
    const issues = Object.values(member.answers).some(answer => answer.disposition !== 'answer') || unusualAge(member.answers.age);
    requireThat(!issues || reviewedIssues, 422, 'Confirm that you reviewed the flagged answers.');
    this.db.prepare('UPDATE member SET approved = ? WHERE id = ?').run(member.revision, member.id);
  }
  approve(id: string, workspace: string, revision: number, reviewedIssues: boolean) {
    return this.transaction(() => {
      const member = this.member(id, workspace, true);
      requireThat(member.revision === revision, 409, 'Answers changed. Review the latest revision.');
      this.approveRevision(member, reviewedIssues);
      return this.member(id);
    });
  }
  submit(id: string, workspace: string) {
    return this.transaction(() => {
      const household = this.household(id, workspace);
      if (household.submittedAt) return household;
      requireThat(household.members.length && household.members.every(member => !member.interview?.active &&
        member.revision === member.approvalRevision && !missingFields(member.answers).length), 409, 'Approve every member and end all interviews before submitting.');
      requireThat(household.members.filter(member => member.answers.relationship?.value === 'head').length === 1, 422, 'Record exactly one head of household before submitting.');
      this.db.prepare('UPDATE household SET submitted = ? WHERE id = ?').run(Date.now(), id);
      return this.household(id, workspace);
    });
  }
  createInterview(memberId: string, workspace: string, config: Pick<Interview, 'mode' | 'language' | 'voice' | 'proxy'>, inviteMinutes: number) {
    return this.transaction(() => {
      const member = this.member(memberId, workspace, true);
      requireThat(!member.interview?.active, 409, 'End or revoke the current session first.');
      const age = member.answers.age?.value;
      const child = member.minor || typeof age === 'number' && age < 18;
      requireThat(config.mode !== 'qr' || !child && !config.proxy, 422, 'Use an authorized adult proxy on the enumerator’s device.');
      requireThat(!child || config.proxy, 422, 'Confirm the authorized adult proxy for this member.');
      const count = this.db.prepare(`SELECT COUNT(*) AS count FROM interview i JOIN member m ON i.member=m.id
        JOIN household h ON m.household=h.id WHERE h.workspace=?`).get(workspace)?.count as number;
      requireThat(count < 40, 429, 'This workspace has reached its interview limit.');
      const id = randomUUID();
      const token = config.mode === 'qr' ? this.signInvitation(id) : undefined;
      const now = Date.now();
      const inviteExpires = token ? now + inviteMinutes * MINUTE : 0;
      this.db.prepare(`INSERT INTO interview
        (id, member, mode, language, voice, proxy, status, active, invite, invite_expires, expires)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(id, memberId, config.mode, config.language, config.voice,
          Number(config.proxy), token ? 'invited' : 'connected', token ? hash(token) : null, inviteExpires,
          token ? 0 : now + (config.mode === 'recorded' ? 45 * MINUTE : START_WINDOW));
      return { interview: publicSession(this.activeSession(id)), token };
    });
  }
  session(id: string) {
    const row = this.db.prepare('SELECT * FROM interview WHERE id = ?').get(id) as SessionRow | undefined;
    requireThat(row, 404, 'Interview not found.');
    return row;
  }
  activeSession(id: string) {
    const row = this.session(id);
    requireThat(row.active && (row.expires || row.invite_expires) > Date.now(), 410, 'This interview has ended or expired.');
    return row;
  }
  private signInvitation(id: string) {
    return createHmac('sha256', this.inviteSigningKey).update('janlekha-qr-invite-v1:').update(id).digest('base64url');
  }
  invitation(id: string) {
    return this.transaction(() => {
      const row = this.activeSession(id);
      requireThat(row.mode === 'qr' && row.status === 'invited' && !row.redeemed, 410, 'This invitation is no longer waiting to be scanned.');
      const token = this.signInvitation(id);
      const signedHash = hash(token);
      if (row.invite !== signedHash) {
        // Older random links and their recovered links share the same single-use interview.
        this.db.prepare(`INSERT INTO invitation_alias (invite, session) VALUES (?, ?)
          ON CONFLICT(session) DO UPDATE SET invite = excluded.invite`).run(signedHash, id);
      }
      return token;
    });
  }
  redeem(token: string) {
    return this.transaction(() => {
      const ticket = hash(token);
      const row = this.db.prepare(`SELECT * FROM interview WHERE invite = ? OR id =
        (SELECT session FROM invitation_alias WHERE invite = ?)`).get(ticket, ticket) as SessionRow | undefined;
      requireThat(row?.active && !row.redeemed && row.invite_expires > Date.now(), 410, 'This invitation is expired, revoked or already used. Ask the enumerator for a new invitation.');
      const browser = secret();
      const now = Date.now();
      this.db.prepare("UPDATE interview SET browser = ?, redeemed = ?, expires = ?, status = 'connected' WHERE id = ?")
        .run(hash(browser), now, now + START_WINDOW, row.id);
      return { id: row.id, browser };
    });
  }
  admitVoice(id: string) {
    return this.transaction(() => {
      const row = this.activeSession(id);
      requireThat(row.mode === 'live' || row.mode === 'qr' && row.redeemed, 403, 'This session cannot join a voice room.');
      if (!row.admitted) {
        this.db.prepare('UPDATE interview SET admitted = 1, expires = ? WHERE id = ?').run(Date.now() + CALL_WINDOW, id);
      }
      return publicSession(this.session(id));
    });
  }
  release(id: string, status: InterviewStatus) {
    const row = this.session(id);
    if (!row.active) return publicSession(row);
    this.db.prepare('UPDATE interview SET status = ?, active = 0 WHERE id = ?').run(status, id);
    if (row.mode !== 'recorded' && row.admitted) {
      this.db.prepare('INSERT OR IGNORE INTO media_cleanup VALUES (?, ?)').run(id, Date.now() + 5 * MINUTE);
    }
    return publicSession(this.session(id));
  }
  expire() {
    this.transaction(() => {
      const expired = this.db.prepare(`SELECT id FROM interview WHERE active = 1 AND
        (CASE WHEN expires = 0 THEN invite_expires ELSE expires END) <= ?`).all(Date.now());
      for (const row of expired) this.release(row.id as string, 'expired');
    });
  }
  propose(id: string, revision: number, turnId: string, transcript: string, candidates: Proposal[]) {
    return this.transaction(() => {
      const session = this.activeSession(id);
      requireThat(session.mode !== 'recorded' && session.admitted, 403, 'This session cannot write voice answers.');
      const replay = this.db.prepare('SELECT result FROM voice_turn WHERE session = ? AND turn_id = ?').get(id, turnId);
      const member = this.member(session.member, undefined, true);
      if (replay) {
        const previous = JSON.parse(replay.result as string) as { accepted: Field[]; invalid: Field[]; conflicts: Field[] };
        return { ...previous, member };
      }
      requireThat(member.revision === revision, 409, 'The saved questionnaire has changed.');
      const answers = { ...member.answers };
      const result = { accepted: [] as Field[], invalid: [] as Field[], conflicts: [] as Field[] };
      const changed = new Set<Field>();
      for (const item of candidates) {
        const { field, evidence, disposition } = item;
        try {
          requireThat(transcript.normalize().includes(evidence.normalize()), 422, 'The evidence must come from this turn.');
          if (field === 'relationship' && member.role === 'Head' && answers.relationship?.value === 'head') {
            requireThat(disposition === 'answer' && item.value === 'head', 422, 'The household roster sets this member’s relationship to Head.');
            continue;
          }
          const value = this.validate(member.id, field, item.value, disposition);
          requireThat(!(session.mode === 'qr' && field === 'age' && typeof value === 'number' && value < 18), 422, 'An adult proxy is required.');
          const savedAnswer = answers[field];
          const previous = field === 'birthplace' && savedAnswer?.disposition === 'answer' && !validators.birthplace.safeParse(savedAnswer.value).success
            ? undefined : savedAnswer;
          if (previous?.value === value && previous.disposition === disposition) {
            if (previous.state === 'conflict' && previous.source !== 'manual') {
              const { alternative: _alternative, ...retained } = previous;
              answers[field] = { ...retained, state: 'proposed' };
              changed.add(field);
            }
            result.accepted.push(field);
            continue;
          }
          if (previous && (previous.state === 'confirmed' || previous.value !== value || previous.disposition !== disposition)) {
            if (previous.state === 'conflict' && previous.source !== 'manual' && previous.source !== 'recorded' &&
              previous.alternative?.value === value && previous.alternative.disposition === disposition) {
              answers[field] = { value, disposition, state: 'proposed', source: session.mode };
              result.accepted.push(field);
            } else {
              answers[field] = { ...previous, state: 'conflict', alternative: { value, disposition } };
              result.conflicts.push(field);
            }
          } else {
            answers[field] = { value, disposition, state: 'proposed', source: session.mode };
            result.accepted.push(field);
          }
          if (JSON.stringify(previous) !== JSON.stringify(answers[field])) changed.add(field);
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          result.invalid.push(field);
        }
      }
      const saved = this.persist(member, answers, [...changed], session.mode);
      this.db.prepare('INSERT INTO voice_turn VALUES (?, ?, ?)').run(id, turnId, JSON.stringify(result));
      return { ...result, member: saved };
    });
  }
}
