import { appState } from './state.js';
import { onChange as onStatusChange } from './session-activity.js';
import { getBoard, getTaskBySessionId, moveTask, updateTask, getColumnByBehavior } from './board-state.js';
import type { BoardTask } from '../shared/types.js';

// A finished session only means the work is ready to look at. Boards with a
// "Review" column get that step; the rest keep going straight to Done.
function moveFinishedTask(task: BoardTask): void {
  const doneCol = getColumnByBehavior('terminal');
  if (!doneCol || task.columnId === doneCol.id) return;
  const reviewCol = getBoard()?.columns.find(c => c.behavior === 'none' && c.title.trim().toLowerCase() === 'review');
  const target = reviewCol ?? doneCol;
  if (task.columnId !== target.id) moveTask(task.id, target.id, 0);
}

export function initBoardSessionSync(): void {
  onStatusChange((sessionId, status) => {
    if (status !== 'completed') return;
    const task = getTaskBySessionId(sessionId);
    if (task) moveFinishedTask(task);
  });

  appState.on('session-removed', (data) => {
    const { sessionId } = data as { projectId: string; sessionId: string };
    const task = getTaskBySessionId(sessionId);
    if (!task) return;

    moveFinishedTask(task);
    updateTask(task.id, { sessionId: undefined });
  });

  // When CLI session ID is assigned → persist it on the task
  appState.on('session-changed', () => {
    const project = appState.activeProject;
    if (!project?.board) return;

    for (const task of project.board.tasks) {
      if (!task.sessionId) continue;
      const session = project.sessions.find(s => s.id === task.sessionId);
      if (session?.cliSessionId && task.cliSessionId !== session.cliSessionId) {
        updateTask(task.id, { cliSessionId: session.cliSessionId });
      }
    }
  });
}
