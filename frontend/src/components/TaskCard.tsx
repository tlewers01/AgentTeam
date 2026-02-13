import type { WarRoomTask, TaskStatus } from '../types';

interface TaskCardProps {
  task: WarRoomTask;
}

function statusConfig(status: TaskStatus): { color: string; bg: string; label: string; icon: string } {
  switch (status) {
    case 'pending':
      return { color: 'var(--wr-text-secondary)', bg: 'var(--wr-raised)', label: 'QUEUED', icon: '~' };
    case 'in_progress':
      return { color: 'var(--wr-cyan)', bg: 'var(--wr-cyan-muted)', label: 'ACTIVE', icon: '>' };
    case 'completed':
      return { color: 'var(--wr-phosphor)', bg: 'var(--wr-phosphor-muted)', label: 'DONE', icon: '+' };
  }
}

/** Terminal-style task card with status indicator and assignment info */
export function TaskCard({ task }: TaskCardProps) {
  const cfg = statusConfig(task.status);

  return (
    <div
      className="mb-1.5 p-2.5 transition-all duration-150"
      style={{
        background: 'var(--wr-surface)',
        borderLeft: `2px solid ${cfg.color}`,
        borderTop: '1px solid var(--wr-grid)',
        borderRight: '1px solid var(--wr-grid)',
        borderBottom: '1px solid var(--wr-grid)',
      }}
    >
      {/* Header line */}
      <div className="flex items-center justify-between gap-2 mb-1">
        <span
          className="wr-mono text-[0.6rem] px-1.5 py-0.5 uppercase tracking-wider"
          style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.color}30` }}
        >
          {cfg.icon} {cfg.label}
        </span>
        <span className="wr-mono text-[0.6rem]" style={{ color: 'var(--wr-text-ghost)' }}>
          #{task.id}
        </span>
      </div>

      {/* Subject */}
      <div
        className="wr-mono text-xs leading-snug mb-1"
        style={{ color: 'var(--wr-text-bright)' }}
      >
        {task.subject}
      </div>

      {/* Meta line */}
      <div className="flex items-center gap-2">
        {task.owner && (
          <span className="wr-mono text-[0.6rem]" style={{ color: 'var(--wr-cyan-dim)' }}>
            @{task.owner}
          </span>
        )}
        {task.blockedBy && task.blockedBy.length > 0 && (
          <span className="wr-mono text-[0.6rem] wr-glow-red">
            BLOCKED [{task.blockedBy.map((id) => `#${id}`).join(',')}]
          </span>
        )}
      </div>
    </div>
  );
}
