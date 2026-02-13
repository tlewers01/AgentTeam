import { useState } from 'react';

interface InterventionInputProps {
  onSend: (message: string) => void;
}

/** Military-style command input for sending intervention messages to the lead agent */
export function InterventionInput({ onSend }: InterventionInputProps) {
  const [message, setMessage] = useState('');
  const [isFocused, setIsFocused] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed) {
      onSend(trimmed);
      setMessage('');
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-center gap-3 px-4 py-3 relative z-[2]"
      style={{
        background: 'var(--wr-deep)',
        borderTop: `1px solid ${isFocused ? 'var(--wr-amber)' : 'var(--wr-grid)'}`,
        transition: 'border-color 0.2s ease',
      }}
    >
      <span
        className="wr-mono text-xs shrink-0"
        style={{
          color: isFocused ? 'var(--wr-amber)' : 'var(--wr-text-ghost)',
          textShadow: isFocused ? '0 0 8px var(--wr-amber-muted)' : 'none',
          transition: 'all 0.2s ease',
        }}
      >
        CMD &gt;
      </span>
      <input
        type="text"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        placeholder="Intervene with the lead agent..."
        className="flex-1 bg-transparent border-none outline-none wr-mono text-sm placeholder:opacity-30"
        style={{
          color: 'var(--wr-text-bright)',
          caretColor: 'var(--wr-amber)',
        }}
      />
      <button
        type="submit"
        disabled={!message.trim()}
        className="wr-mono text-xs px-4 py-1.5 uppercase tracking-wider transition-all duration-200"
        style={{
          background: message.trim() ? 'var(--wr-amber-muted)' : 'transparent',
          border: `1px solid ${message.trim() ? 'var(--wr-amber-dim)' : 'var(--wr-grid)'}`,
          color: message.trim() ? 'var(--wr-amber)' : 'var(--wr-text-ghost)',
          cursor: message.trim() ? 'pointer' : 'not-allowed',
          textShadow: message.trim() ? '0 0 8px var(--wr-amber-muted)' : 'none',
        }}
      >
        TRANSMIT
      </button>
    </form>
  );
}
