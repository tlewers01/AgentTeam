import type { ReactNode } from 'react';

interface WarRoomLayoutProps {
  leadPanel: ReactNode;
  taskBoard: ReactNode;
  messageFeed: ReactNode;
  membersBar: ReactNode;
}

/**
 * CSS grid layout for the War Room.
 * Left ~58%: lead narrative (CRT terminal), Right top: task board, Right bottom: comms log.
 * Bottom full-width: deployment roster.
 * Panels separated by glowing grid lines.
 */
export function WarRoomLayout({ leadPanel, taskBoard, messageFeed, membersBar }: WarRoomLayoutProps) {
  return (
    <div
      className="flex-1 min-h-0"
      style={{
        display: 'grid',
        gridTemplateColumns: '58fr 42fr',
        gridTemplateRows: '1fr 1fr auto',
        gap: '1px',
        background: 'var(--wr-grid)',
      }}
    >
      {/* Lead narrative panel -- left column, spans both content rows */}
      <div className="wr-panel row-span-2 min-h-0">
        {leadPanel}
      </div>

      {/* Task board -- right column, top half */}
      <div className="wr-panel min-h-0">
        {taskBoard}
      </div>

      {/* Message feed -- right column, bottom half */}
      <div className="wr-panel min-h-0">
        {messageFeed}
      </div>

      {/* Members bar -- full width bottom */}
      <div
        className="col-span-2 min-h-0"
        style={{
          background: 'var(--wr-deep)',
          borderTop: '1px solid var(--wr-grid)',
        }}
      >
        {membersBar}
      </div>
    </div>
  );
}
