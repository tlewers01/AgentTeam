import { useState, useEffect, useRef, useCallback } from 'react';
import type { WarRoomState, WarRoomTask, AgentMessage, TeamMember } from '../types';
import { fetchWarRoomState } from '../services/api';

const POLL_INTERVAL_MS = 2000;

interface UseWarRoomStateReturn {
  tasks: WarRoomTask[];
  messages: AgentMessage[];
  members: TeamMember[];
  loading: boolean;
  error: string | null;
}

/** Hook that polls GET /api/teams/{team_id}/warroom every 2 seconds for authoritative state */
export function useWarRoomState(teamId: string | null): UseWarRoomStateReturn {
  const [tasks, setTasks] = useState<WarRoomTask[]>([]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const poll = useCallback(async (id: string) => {
    try {
      const state: WarRoomState = await fetchWarRoomState(id);
      setTasks(state.tasks);
      setMessages(state.messages);
      setMembers(state.members);
      setError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch war room state';
      setError(message);
    }
  }, []);

  useEffect(() => {
    if (!teamId) {
      setTasks([]);
      setMessages([]);
      setMembers([]);
      setError(null);
      return;
    }

    setLoading(true);
    poll(teamId).finally(() => setLoading(false));

    intervalRef.current = setInterval(() => {
      poll(teamId);
    }, POLL_INTERVAL_MS);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [teamId, poll]);

  return { tasks, messages, members, loading, error };
}
