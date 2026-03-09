import { useMemo } from 'react';
import type { LeadStreamState, WarRoomTask, AgentMessage, TeamMember } from '../types';
import type { WebSocketStatus } from '../hooks/useWebSocket';
import { WarRoomHeader } from './WarRoomHeader';
import { WarRoomLayout } from './WarRoomLayout';
import { LeadNarrativePanel } from './LeadNarrativePanel';
import { TaskBoard } from './TaskBoard';
import { MessageFeed } from './MessageFeed';
import { TeamMembersBar } from './TeamMembersBar';

interface WarRoomProps {
  teamId: string;
  wsStatus: WebSocketStatus;
  lead: LeadStreamState;
  optimisticTasks: Map<string, WarRoomTask>;
  optimisticMessages: AgentMessage[];
  optimisticMembers: Map<string, TeamMember>;
  polledTasks: WarRoomTask[];
  polledMessages: AgentMessage[];
  polledMembers: TeamMember[];
  onIntervene: (message: string) => void;
  onTerminate: () => void;
}

/**
 * Merge optimistic (WebSocket) and polled (REST) state.
 * Polled data is authoritative; optimistic fills in gaps before polling catches up.
 */
function mergeTasks(
  optimistic: Map<string, WarRoomTask>,
  polled: WarRoomTask[],
): WarRoomTask[] {
  const merged = new Map<string, WarRoomTask>();
  for (const [id, task] of optimistic) {
    merged.set(id, task);
  }
  for (const task of polled) {
    merged.set(task.id, task);
  }
  return Array.from(merged.values());
}

function mergeMembers(
  optimistic: Map<string, TeamMember>,
  polled: TeamMember[],
): TeamMember[] {
  const merged = new Map<string, TeamMember>();
  for (const [name, member] of optimistic) {
    merged.set(name, member);
  }
  for (const member of polled) {
    merged.set(member.name, member);
  }
  return Array.from(merged.values());
}

function mergeMessages(
  optimistic: AgentMessage[],
  polled: AgentMessage[],
): AgentMessage[] {
  if (polled.length > 0) {
    return polled;
  }
  return optimistic;
}

/** Main War Room container -- merges data sources and renders the command center */
export function WarRoom({
  teamId,
  wsStatus,
  lead,
  optimisticTasks,
  optimisticMessages,
  optimisticMembers,
  polledTasks,
  polledMessages,
  polledMembers,
  onIntervene,
  onTerminate,
}: WarRoomProps) {
  const tasks = useMemo(
    () => mergeTasks(optimisticTasks, polledTasks),
    [optimisticTasks, polledTasks],
  );
  const members = useMemo(
    () => mergeMembers(optimisticMembers, polledMembers),
    [optimisticMembers, polledMembers],
  );
  const messages = useMemo(
    () => mergeMessages(optimisticMessages, polledMessages),
    [optimisticMessages, polledMessages],
  );

  return (
    <div
      className="flex flex-col h-screen"
      style={{ background: 'var(--wr-void)', color: 'var(--wr-text-primary)' }}
    >
      <WarRoomHeader
        teamId={teamId}
        wsStatus={wsStatus}
        usage={lead.usage}
        onTerminate={onTerminate}
      />
      <WarRoomLayout
        leadPanel={
          <LeadNarrativePanel lead={lead} onIntervene={onIntervene} />
        }
        taskBoard={<TaskBoard tasks={tasks} />}
        messageFeed={<MessageFeed messages={messages} />}
        membersBar={<TeamMembersBar members={members} />}
      />
    </div>
  );
}
