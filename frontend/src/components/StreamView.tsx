import { useRef, useEffect, useState } from 'react';
import type { AgentStatus } from '../types';
import { TokenRenderer } from './TokenRenderer';

interface StreamData {
  tokens: string;
  status: AgentStatus;
  error: string | null;
}

interface StreamViewProps {
  stream: StreamData | null;
}

/** Scrolling terminal panel that displays the token stream with CRT scan-line effect */
export function StreamView({ stream }: StreamViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [stream?.tokens, autoScroll]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 50;
    setAutoScroll(isNearBottom);
  };

  if (!stream) {
    return (
      <div
        className="flex-1 flex items-center justify-center wr-mono"
        style={{ color: 'var(--wr-text-ghost)' }}
      >
        <span style={{ animation: 'flicker 4s ease-in-out infinite' }}>
          AWAITING SIGNAL...
        </span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="h-full overflow-y-auto p-4 wr-mono relative"
      style={{
        background: 'var(--wr-void)',
        fontSize: '0.8rem',
        lineHeight: '1.7',
        animation: stream.status === 'thinking' ? 'flicker 6s ease-in-out infinite' : undefined,
      }}
    >
      <div className="relative z-[2]">
        <TokenRenderer tokens={stream.tokens} isStreaming={stream.status === 'thinking'} />
      </div>
      {stream.error && (
        <div
          className="mt-3 px-3 py-2 text-xs wr-mono"
          style={{
            background: 'var(--wr-red-muted)',
            border: '1px solid var(--wr-red-alert)',
            color: 'var(--wr-red-alert)',
          }}
        >
          [ERROR] {stream.error}
        </div>
      )}
    </div>
  );
}
