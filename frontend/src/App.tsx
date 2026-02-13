import { useState, useCallback } from 'react';
import type { Team, CreateTeamRequest } from './types';
import { createTeam, deleteTeam, sendIntervention } from './services/api';
import { useWebSocket } from './hooks/useWebSocket';
import { useAgentStream } from './hooks/useAgentStream';
import { useWarRoomState } from './hooks/useWarRoomState';
import { TeamDashboard } from './components/TeamDashboard';
import { WarRoom } from './components/WarRoom';

/** Root application component managing team lifecycle, WebSocket, and War Room state */
export function App() {
  const [team, setTeam] = useState<Team | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { lead, optimistic, handleMessage, reset } = useAgentStream();
  const { status: wsStatus, connect, disconnect } = useWebSocket(handleMessage);
  const { tasks, messages, members } = useWarRoomState(team?.id ?? null);

  const handleSpawn = useCallback(
    async (request: CreateTeamRequest) => {
      setIsLoading(true);
      try {
        const newTeam = await createTeam(request);
        setTeam(newTeam);
        connect(newTeam.id);
      } catch (err) {
        console.error('Failed to spawn team:', err);
      } finally {
        setIsLoading(false);
      }
    },
    [connect],
  );

  const handleTerminate = useCallback(async () => {
    if (team) {
      try {
        await deleteTeam(team.id);
      } catch (err) {
        console.error('Failed to terminate team:', err);
      }
    }
    disconnect();
    reset();
    setTeam(null);
  }, [team, disconnect, reset]);

  const handleIntervene = useCallback(
    async (message: string) => {
      if (!team) return;
      try {
        await sendIntervention(team.id, { message });
      } catch (err) {
        console.error('Failed to send intervention:', err);
      }
    },
    [team],
  );

  if (!team) {
    return <TeamDashboard onSpawn={handleSpawn} isLoading={isLoading} />;
  }

  return (
    <WarRoom
      teamId={team.id}
      wsStatus={wsStatus}
      lead={lead}
      optimisticTasks={optimistic.tasks}
      optimisticMessages={optimistic.messages}
      optimisticMembers={optimistic.members}
      polledTasks={tasks}
      polledMessages={messages}
      polledMembers={members}
      onIntervene={handleIntervene}
      onTerminate={handleTerminate}
    />
  );
}
