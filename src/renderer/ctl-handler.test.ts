import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleCtlCommand, toCtlStatus, type CtlHandlerDeps } from './ctl-handler';
import type { BoardTask, ProjectRecord, SessionRecord } from '../shared/types';

function session(id: string, extra: Partial<SessionRecord> = {}): SessionRecord {
  return { id, name: id, cliSessionId: null, createdAt: '2026-10-07T00:00:00Z', ...extra } as SessionRecord;
}

let projects: ProjectRecord[];
let deps: CtlHandlerDeps;
let hook: Record<string, string>;
let term: Record<string, { spawned: boolean; exited: boolean }>;

beforeEach(() => {
  hook = {};
  term = {};
  projects = [
    { id: 'p1', name: 'P1', path: '/repo/one', sessions: [session('tl'), session('w1', { createdBy: 'tl', cost: { totalCostUsd: 1.5 } as any }), session('mine-human')] } as unknown as ProjectRecord,
    { id: 'p2', name: 'P2', path: '/repo/two', sessions: [session('other'), session('kanban', { type: 'kanban' } as any)] } as unknown as ProjectRecord,
  ];
  deps = {
    projects: () => projects,
    addExternalSession: vi.fn((projectId, opts) => {
      const s = session('new-1', { name: opts.name, createdBy: opts.createdBy, userRenamed: true });
      projects.find((p) => p.id === projectId)!.sessions.push(s);
      return s;
    }),
    renameSession: vi.fn((_p: string, id: string, name: string) => {
      const s = projects.flatMap((p) => p.sessions).find((x) => x.id === id);
      if (s) s.name = name;
    }),
    closeSessionWithConfirm: vi.fn(),
    needsCloseConfirmation: vi.fn((id: string) => hook[id] === 'working'),
    hookStatus: (id) => hook[id] ?? 'idle',
    terminalState: (id) => term[id],
    isKnownProvider: (id) => ['claude', 'codex', 'copilot', 'gemini'].includes(id),
    effectiveProvider: (requested) => requested ?? 'claude',
    profileProvider: (id) => ({ work: 'claude', cx: 'codex' } as Record<string, string>)[id],
    addTask: vi.fn((projectId, partial) => {
      const task = { id: 'new-task', title: '', prompt: '', order: 0, createdAt: 1, updatedAt: 1, columnId: 'backlog', ...partial } as BoardTask;
      projects.find((p) => p.id === projectId)!.board!.tasks.push(task);
      return task;
    }),
    addTag: vi.fn(),
    updateTask: vi.fn((projectId, taskId, updates) => {
      Object.assign(projects.find((p) => p.id === projectId)!.board!.tasks.find((t) => t.id === taskId)!, updates);
    }),
    moveTask: vi.fn((projectId, taskId, columnId) => {
      projects.find((p) => p.id === projectId)!.board!.tasks.find((t) => t.id === taskId)!.columnId = columnId;
    }),
  };
});

describe('new-session', () => {
  it("defaults to the caller's project and passes options through verbatim, with no args or env of its own", () => {
    const r = handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'DR-1 "x"', prompt: 'a\nb', focus: true });
    expect(r).toEqual({ ok: true, result: { sessionId: 'new-1', projectId: 'p1', name: 'DR-1 "x"' } });
    expect(deps.addExternalSession).toHaveBeenCalledWith('p1', { name: 'DR-1 "x"', initialPrompt: 'a\nb', providerId: undefined, profileId: undefined, createdBy: 'tl', focus: true });
  });

  it('resolves --project by id or by path (trailing slash tolerated)', () => {
    handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', project: 'p2' });
    handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', project: '/repo/two/' });
    expect(vi.mocked(deps.addExternalSession).mock.calls.map((c) => c[0])).toEqual(['p2', 'p2']);
  });

  it('returns unknown_project for an unknown project and invalid_request for a bad provider', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', project: '/nope' })).toMatchObject({ ok: false, error: { code: 'unknown_project' } });
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', provider: 'gpt' })).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
  });

  it("returns invalid_request \"unknown profile '<id>'\" for a profile that does not exist, and creates nothing", () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', profile: 'nope' })).toEqual({ ok: false, error: { code: 'invalid_request', message: "unknown profile 'nope'" } });
    expect(deps.addExternalSession).not.toHaveBeenCalled();
  });

  it("rejects (a) a non-default-provider profile with no --provider, naming the fix, and creates nothing", () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', profile: 'cx' })).toEqual({ ok: false, error: { code: 'invalid_request', message: "profile 'cx' is for provider 'codex', not 'claude'; pass --provider codex" } });
    expect(deps.addExternalSession).not.toHaveBeenCalled();
  });

  it('rejects a profile whose provider differs from an explicit --provider', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', provider: 'claude', profile: 'cx' })).toEqual({ ok: false, error: { code: 'invalid_request', message: "profile 'cx' is for provider 'codex', not 'claude'; pass --provider codex" } });
    expect(deps.addExternalSession).not.toHaveBeenCalled();
  });

  it('(b) accepts the same profile with a matching --provider', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', provider: 'codex', profile: 'cx' })).toMatchObject({ ok: true });
    expect(vi.mocked(deps.addExternalSession).mock.calls[0][1]).toMatchObject({ providerId: 'codex', profileId: 'cx' });
  });

  it('(c) accepts a profile of the default provider with no --provider', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', profile: 'work' })).toMatchObject({ ok: true });
    expect(vi.mocked(deps.addExternalSession).mock.calls[0][1]).toMatchObject({ profileId: 'work' });
  });

  it("(d) reports an unknown profile as \"unknown profile\" even with a provider", () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'new-session', name: 'n', provider: 'codex', profile: 'nope' })).toEqual({ ok: false, error: { code: 'invalid_request', message: "unknown profile 'nope'" } });
  });

  it('returns unknown_project when the caller no longer exists and no project is given', () => {
    expect(handleCtlCommand(deps, 'ghost', { action: 'new-session', name: 'n' })).toMatchObject({ ok: false, error: { code: 'unknown_project' } });
  });
});

describe('rename', () => {
  it('renames self and owned sessions with userRenamed=true', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'w1', name: 'done' })).toEqual({ ok: true, result: { sessionId: 'w1', name: 'done' } });
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'tl', name: 'TL' }).ok).toBe(true);
    expect(deps.renameSession).toHaveBeenCalledWith('p1', 'w1', 'done', true);
  });

  it('refuses tabs the caller did not create', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'mine-human', name: 'x' })).toMatchObject({ ok: false, error: { code: 'not_owner' } });
    expect(deps.renameSession).not.toHaveBeenCalled();
  });

  it('treats a rename to the tab\'s current name as a no-op (does not set userRenamed)', () => {
    const current = projects[0].sessions[1].name;
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'w1', name: current })).toEqual({ ok: true, result: { sessionId: 'w1', name: current } });
    expect(deps.renameSession).not.toHaveBeenCalled();
  });

  it('still enforces ownership on a same-name rename', () => {
    const current = projects[0].sessions[2].name;
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'mine-human', name: current })).toMatchObject({ ok: false, error: { code: 'not_owner' } });
    expect(deps.renameSession).not.toHaveBeenCalled();
  });

  it('calls renameSession with userRenamed=true when the name differs', () => {
    handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'w1', name: 'w1 v2' });
    expect(deps.renameSession).toHaveBeenCalledWith('p1', 'w1', 'w1 v2', true);
  });

  it('returns unknown_session and unsupported where appropriate', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'nope', name: 'x' })).toMatchObject({ ok: false, error: { code: 'unknown_session' } });
    projects[1].sessions[1].createdBy = 'tl';
    expect(handleCtlCommand(deps, 'tl', { action: 'rename', sessionId: 'kanban', name: 'x' })).toMatchObject({ ok: false, error: { code: 'unsupported' } });
  });
});

describe('close', () => {
  it('closes an idle owned tab immediately', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'close', sessionId: 'w1' })).toEqual({ ok: true, result: { state: 'closed' } });
    expect(deps.closeSessionWithConfirm).toHaveBeenCalledWith('p1', 'w1');
  });

  it('routes an active tab through the confirmation dialog and reports awaiting_confirmation', () => {
    hook.w1 = 'working';
    expect(handleCtlCommand(deps, 'tl', { action: 'close', sessionId: 'w1' })).toEqual({ ok: true, result: { state: 'awaiting_confirmation' } });
    expect(deps.closeSessionWithConfirm).toHaveBeenCalledWith('p1', 'w1');
  });

  it('closes a never-started tab without a dialog', () => {
    // no hook status, no terminal instance
    expect(handleCtlCommand(deps, 'tl', { action: 'close', sessionId: 'w1' })).toEqual({ ok: true, result: { state: 'closed' } });
  });

  it('refuses tabs the caller did not create and unknown ids', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'close', sessionId: 'other' })).toMatchObject({ ok: false, error: { code: 'not_owner' } });
    expect(handleCtlCommand(deps, 'tl', { action: 'close', sessionId: 'gone' })).toMatchObject({ ok: false, error: { code: 'unknown_session' } });
    expect(deps.closeSessionWithConfirm).not.toHaveBeenCalled();
  });
});

describe('list', () => {
  it('lists CLI sessions across projects with status, owner and cost', () => {
    term.tl = { spawned: true, exited: false };
    hook.tl = 'working';
    term.w1 = { spawned: true, exited: true };
    const r = handleCtlCommand(deps, 'tl', { action: 'list' });
    expect(r.ok).toBe(true);
    const rows = (r as { result: any[] }).result;
    expect(rows.map((x) => x.sessionId)).toEqual(['tl', 'w1', 'mine-human', 'other']); // kanban excluded
    expect(rows[0]).toMatchObject({ projectId: 'p1', status: 'working', createdBy: null, providerId: 'claude' });
    expect(rows[1]).toMatchObject({ status: 'exited', createdBy: 'tl', cost: { totalCostUsd: 1.5 } });
    expect(rows[2]).toMatchObject({ status: 'not_started', cost: null });
  });

  it('filters with --mine and --project', () => {
    const mine = handleCtlCommand(deps, 'tl', { action: 'list', mine: true }) as { result: any[] };
    expect(mine.result.map((x) => x.sessionId)).toEqual(['w1']);
    const p2 = handleCtlCommand(deps, 'tl', { action: 'list', project: '/repo/two' }) as { result: any[] };
    expect(p2.result.map((x) => x.sessionId)).toEqual(['other']);
  });
});

describe('toCtlStatus', () => {
  it.each([
    ['working', { spawned: true, exited: false }, 'working'],
    ['input', { spawned: true, exited: false }, 'input'],
    ['waiting', { spawned: true, exited: false }, 'idle'],
    ['completed', { spawned: true, exited: false }, 'idle'],
    ['working', { spawned: true, exited: true }, 'exited'],
    ['idle', undefined, 'not_started'],
    ['idle', { spawned: false, exited: false }, 'not_started'],
  ])('%s + %o → %s', (h, t, expected) => {
    expect(toCtlStatus(h, t as any)).toBe(expected);
  });
});

describe('board tasks', () => {
  const task = (id: string, columnId: string, order: number, extra: Partial<BoardTask> = {}): BoardTask =>
    ({ id, title: id.toUpperCase(), prompt: '', columnId, order, createdAt: 1, updatedAt: 1, ...extra });

  beforeEach(() => {
    const columns = [
      { id: 'backlog', title: 'Backlog', order: 0, behavior: 'inbox' as const },
      { id: 'review', title: 'Review', order: 1, behavior: 'none' as const },
      { id: 'done', title: 'Done', order: 2, behavior: 'terminal' as const },
    ];
    projects[0].board = { columns, tasks: [task('t2', 'review', 0, { blockedBy: ['t1'], tags: ['mvp0'] }), task('t3', 'backlog', 1), task('t1', 'backlog', 0)] };
    projects[1].board = { columns: columns.map((c) => ({ ...c })), tasks: [task('x1', 'done', 0)] };
  });

  it("lists the caller's board in column then card order, with what blocks each card", () => {
    const r = handleCtlCommand(deps, 'tl', { action: 'task-list' }) as any;
    expect(r.result.projectId).toBe('p1');
    expect(r.result.columns).toEqual(['Backlog', 'Review', 'Done']);
    expect(r.result.tasks.map((t: any) => t.taskId)).toEqual(['t1', 't3', 't2']);
    expect(r.result.tasks[2]).toMatchObject({ taskId: 't2', title: 'T2', column: 'Review', tags: ['mvp0'], blockedBy: ['t1'], blocked: true });
  });

  it('stops counting a blocker once it is done or deleted', () => {
    projects[0].board!.tasks.find((t) => t.id === 't1')!.columnId = 'done';
    const blocked = () => (handleCtlCommand(deps, 'tl', { action: 'task-list' }) as any).result.tasks.find((t: any) => t.taskId === 't2').blocked;
    expect(blocked()).toBe(false);
    projects[0].board!.tasks = projects[0].board!.tasks.filter((t) => t.id !== 't1');
    expect(blocked()).toBe(false);
  });

  it('adds a card to the named column of the named project, not the active one', () => {
    const r = handleCtlCommand(deps, 'tl', { action: 'task-add', project: '/repo/two', title: 'New', column: 'review', tags: ['a'] });
    expect(r).toMatchObject({ ok: true, result: { taskId: 'new-task', projectId: 'p2', column: 'Review' } });
    expect(deps.addTask).toHaveBeenCalledWith('p2', { title: 'New', columnId: 'review', tags: ['a'] });
  });

  it('updates only the fields that were passed', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'task-update', taskId: 't3', notes: 'why' })).toMatchObject({ ok: true });
    expect(deps.updateTask).toHaveBeenCalledWith('p1', 't3', { notes: 'why' });
  });

  it('moves a card to the end of the target column', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'task-move', taskId: 't3', column: 'Review' })).toMatchObject({ ok: true, result: { taskId: 't3', column: 'Review' } });
    expect(deps.moveTask).toHaveBeenCalledWith('p1', 't3', 'review', 1);
  });

  it('goes after the last card even when the column has gaps in its order', () => {
    projects[0].board!.tasks.push(task('t9', 'review', 5));
    handleCtlCommand(deps, 'tl', { action: 'task-move', taskId: 't3', column: 'Review' });
    expect(deps.moveTask).toHaveBeenCalledWith('p1', 't3', 'review', 6);
  });

  it('stores tags the way the board does: trimmed, lowercase, once each, and in the palette', () => {
    handleCtlCommand(deps, 'tl', { action: 'task-add', project: 'p2', title: 'New', tags: [' Backend', 'backend', 'UI'] });
    expect(deps.addTask).toHaveBeenCalledWith('p2', { title: 'New', tags: ['backend', 'ui'] });
    handleCtlCommand(deps, 'tl', { action: 'task-update', taskId: 't3', tags: ['API'] });
    expect(deps.updateTask).toHaveBeenCalledWith('p1', 't3', { tags: ['api'] });
    expect(vi.mocked(deps.addTag).mock.calls).toEqual([['p2', 'backend'], ['p2', 'ui'], ['p1', 'api']]);
  });

  it('leaves a card where it is when it is already in that column', () => {
    expect(handleCtlCommand(deps, 'tl', { action: 'task-move', taskId: 't1', column: 'Backlog' })).toMatchObject({ ok: true, result: { column: 'Backlog' } });
    expect(deps.moveTask).not.toHaveBeenCalled();
  });

  it('names what is wrong and changes nothing', () => {
    const code = (c: any) => (handleCtlCommand(deps, 'tl', c) as any).error?.code;
    expect(code({ action: 'task-list', project: '/nope' })).toBe('unknown_project');
    expect(code({ action: 'task-add', title: 'T', column: 'Nope' })).toBe('unknown_column');
    expect(code({ action: 'task-add', title: 'T', blockedBy: ['nope'] })).toBe('unknown_task');
    expect(code({ action: 'task-update', taskId: 'nope', title: 'T' })).toBe('unknown_task');
    expect(code({ action: 'task-update', taskId: 'x1', title: 'T' })).toBe('unknown_task');
    expect(code({ action: 'task-update', taskId: 't1', blockedBy: ['t1'] })).toBe('invalid_request');
    expect(code({ action: 'task-move', taskId: 't1', column: 'Nope' })).toBe('unknown_column');
    expect(deps.addTask).not.toHaveBeenCalled();
    expect(deps.updateTask).not.toHaveBeenCalled();
    expect(deps.moveTask).not.toHaveBeenCalled();
  });
});
