import { useCallback, useState } from 'react';
import type {
  LeadStreamState,
  WsMessage,
  TokenData,
  StatusData,
  ErrorData,
  UsageData,
  WarRoomTask,
  AgentMessage,
  TeamMember,
  TaskUpdateData,
  TeamMessageData,
  MemberStatusData,
} from '../types';

interface OptimisticState {
  tasks: Map<string, WarRoomTask>;
  messages: AgentMessage[];
  members: Map<string, TeamMember>;
}

interface UseAgentStreamReturn {
  lead: LeadStreamState;
  optimistic: OptimisticState;
  handleMessage: (msg: WsMessage) => void;
  reset: () => void;
}

const INITIAL_LEAD: LeadStreamState = {
  tokens: '',
  status: 'idle',
  error: null,
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
};

const MEMBER_COLORS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];

let messageCounter = 0;

/** Hook to manage lead stream state and optimistic War Room updates from WebSocket */
export function useAgentStream(): UseAgentStreamReturn {
  const [lead, setLead] = useState<LeadStreamState>(INITIAL_LEAD);
  const [optimistic, setOptimistic] = useState<OptimisticState>({
    tasks: new Map(),
    messages: [],
    members: new Map(),
  });

  const handleMessage = useCallback((msg: WsMessage) => {
    switch (msg.type) {
      case 'lead_token': {
        const data = msg.data as TokenData;
        setLead((prev) => ({
          ...prev,
          tokens: prev.tokens + data.text,
          status: 'thinking',
        }));
        break;
      }
      case 'status': {
        const data = msg.data as StatusData;
        setLead((prev) => ({
          ...prev,
          status: data.status,
        }));
        break;
      }
      case 'error': {
        const data = msg.data as ErrorData;
        setLead((prev) => ({
          ...prev,
          status: 'error',
          error: data.message,
        }));
        break;
      }
      case 'task_update': {
        const data = msg.data as TaskUpdateData;
        setOptimistic((prev) => {
          const nextTasks = new Map(prev.tasks);
          const existing = nextTasks.get(data.id);
          nextTasks.set(data.id, {
            id: data.id,
            subject: data.subject || existing?.subject || '',
            status: data.status || existing?.status || 'pending',
            owner: data.owner ?? existing?.owner,
          });
          return { ...prev, tasks: nextTasks };
        });
        break;
      }
      case 'team_message': {
        const data = msg.data as TeamMessageData;
        messageCounter += 1;
        const newMessage: AgentMessage = {
          id: `opt-${messageCounter}`,
          from: data.from,
          to: data.to,
          summary: data.summary,
          content: '',
          timestamp: msg.timestamp,
        };
        setOptimistic((prev) => ({
          ...prev,
          messages: [...prev.messages, newMessage],
        }));
        break;
      }
      case 'member_status': {
        const data = msg.data as MemberStatusData;
        setOptimistic((prev) => {
          const nextMembers = new Map(prev.members);
          const existing = nextMembers.get(data.name);
          nextMembers.set(data.name, {
            name: data.name,
            role: existing?.role ?? '',
            status: data.status,
            currentTask: existing?.currentTask,
            color: existing?.color ?? MEMBER_COLORS[nextMembers.size % MEMBER_COLORS.length],
          });
          return { ...prev, members: nextMembers };
        });
        break;
      }
      case 'usage': {
        const data = msg.data as UsageData;
        setLead((prev) => {
          const u = prev.usage;
          // isFinal from result message carries authoritative totals
          if (data.isFinal) {
            return {
              ...prev,
              usage: {
                inputTokens: data.inputTokens ?? u.inputTokens,
                outputTokens: data.outputTokens ?? u.outputTokens,
                costUsd: data.costUsd ?? u.costUsd,
              },
            };
          }
          // Streaming updates: message_start adds input, message_delta updates output
          return {
            ...prev,
            usage: {
              inputTokens: u.inputTokens + (data.inputTokens ?? 0),
              outputTokens: data.outputTokens ?? u.outputTokens,
              costUsd: data.costUsd ?? u.costUsd,
            },
          };
        });
        break;
      }
    }
  }, []);

  const reset = useCallback(() => {
    setLead(INITIAL_LEAD);
    setOptimistic({ tasks: new Map(), messages: [], members: new Map() });
    messageCounter = 0;
  }, []);

  return { lead, optimistic, handleMessage, reset };
}
