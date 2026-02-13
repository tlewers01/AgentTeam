import type { WarRoomTask, TaskStatus } from '../types';
import { TaskCard } from './TaskCard';

interface TaskBoardProps {
  tasks: WarRoomTask[];
}

const COLUMNS: { status: TaskStatus; label: string; color: string; icon: string }[] = [
  { status: 'pending', label: 'QUEUED', color: 'var(--wr-text-secondary)', icon: '~' },
  { status: 'in_progress', label: 'ACTIVE', color: 'var(--wr-cyan)', icon: '>' },
  { status: 'completed', label: 'DONE', color: 'var(--wr-phosphor)', icon: '+' },
];

/** Kanban-style task board with three columns: queued, active, completed */
export function TaskBoard({ tasks }: TaskBoardProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="wr-section-label">
        TASK BOARD
        <span className="wr-mono text-[0.6rem] ml-auto" style={{ color: 'var(--wr-text-ghost)' }}>
          {tasks.length} TASK{tasks.length !== 1 ? 'S' : ''}
        </span>
      </div>
      <div
        className="flex-1 grid grid-cols-3 gap-0 overflow-hidden relative z-[2]"
      >
        {COLUMNS.map((col) => {
          const columnTasks = tasks.filter((t) => t.status === col.status);
          return (
            <div
              key={col.status}
              className="flex flex-col min-h-0"
              style={{ borderRight: '1px solid var(--wr-grid)' }}
            >
              {/* Column header */}
              <div
                className="wr-mono text-[0.6rem] uppercase tracking-wider px-2 py-1.5 flex items-center gap-1.5"
                style={{
                  color: col.color,
                  borderBottom: `2px solid ${col.color}`,
                  background: 'var(--wr-deep)',
                }}
              >
                <span>{col.icon}</span>
                <span>{col.label}</span>
                <span className="ml-auto" style={{ color: 'var(--wr-text-ghost)' }}>
                  {columnTasks.length}
                </span>
              </div>
              <div className="flex-1 overflow-y-auto p-1">
                {columnTasks.map((task) => (
                  <TaskCard key={task.id} task={task} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
