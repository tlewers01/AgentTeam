import type { AgentMessage } from '../types';

interface MessageItemProps {
  message: AgentMessage;
  index: number;
}

/** Single comms-log entry in the message feed with staggered entrance */
export function MessageItem({ message, index }: MessageItemProps) {
  const time = new Date(message.timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  return (
    <div
      className="px-3 py-2.5 relative"
      style={{
        borderBottom: '1px solid var(--wr-grid)',
        animation: `slide-up 0.3s ease-out ${index * 0.02}s both`,
      }}
    >
      {/* Timestamp + routing line */}
      <div className="flex items-center gap-2 wr-mono text-[0.65rem] mb-1">
        <span style={{ color: 'var(--wr-text-ghost)' }}>[{time}]</span>
        <span className="wr-glow-cyan">{message.from}</span>
        <span style={{ color: 'var(--wr-text-ghost)' }}>
          --&gt;
        </span>
        <span className="wr-glow-green">{message.to}</span>
      </div>

      {/* Message content */}
      <div className="wr-mono text-xs pl-[2ch]" style={{ color: 'var(--wr-text-primary)' }}>
        {message.summary}
      </div>
    </div>
  );
}
