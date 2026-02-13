import { useRef, useState, useCallback, useEffect } from 'react';
import type { WsMessage } from '../types';

export type WebSocketStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

interface UseWebSocketReturn {
  status: WebSocketStatus;
  connect: (teamId: string) => void;
  disconnect: () => void;
  lastMessage: WsMessage | null;
}

/** Hook to manage a single WebSocket connection to the backend for lead stream */
export function useWebSocket(onMessage?: (msg: WsMessage) => void): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const [status, setStatus] = useState<WebSocketStatus>('disconnected');
  const [lastMessage, setLastMessage] = useState<WsMessage | null>(null);

  const disconnect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStatus('disconnected');
  }, []);

  const connect = useCallback(
    (teamId: string) => {
      disconnect();
      setStatus('connecting');

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/${teamId}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setStatus('connected');
      };

      ws.onmessage = (event: MessageEvent) => {
        try {
          const msg = JSON.parse(event.data as string) as WsMessage;
          setLastMessage(msg);
          onMessageRef.current?.(msg);
        } catch {
          console.error('Failed to parse WebSocket message:', event.data);
        }
      };

      ws.onerror = () => {
        setStatus('error');
      };

      ws.onclose = () => {
        setStatus('disconnected');
        wsRef.current = null;
      };
    },
    [disconnect],
  );

  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  return { status, connect, disconnect, lastMessage };
}
