import { useRef, useEffect, useState } from 'react';
import type { AgentMessage } from '../types';
import { MessageItem } from './MessageItem';

interface MessageFeedProps {
  messages: AgentMessage[];
}

/** Scrollable comms-log of inter-agent messages with auto-scroll */
export function MessageFeed({ messages }: MessageFeedProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [messages.length, autoScroll]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 50;
    setAutoScroll(isNearBottom);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="wr-section-label">
        COMMS LOG
        <span className="wr-mono text-[0.6rem] ml-auto" style={{ color: 'var(--wr-text-ghost)' }}>
          {messages.length} MSG{messages.length !== 1 ? 'S' : ''}
        </span>
      </div>
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto relative z-[2]"
      >
        {messages.length === 0 ? (
          <div
            className="flex items-center justify-center h-full wr-mono text-xs"
            style={{ color: 'var(--wr-text-ghost)', animation: 'flicker 4s ease-in-out infinite' }}
          >
            NO INTERCEPTS
          </div>
        ) : (
          messages.map((msg, i) => <MessageItem key={msg.id} message={msg} index={i} />)
        )}
      </div>
    </div>
  );
}
