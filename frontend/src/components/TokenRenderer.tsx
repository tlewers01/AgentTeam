interface TokenRendererProps {
  tokens: string;
  isStreaming: boolean;
}

/** Renders accumulated tokens with a phosphor-green terminal cursor when streaming */
export function TokenRenderer({ tokens, isStreaming }: TokenRendererProps) {
  return (
    <span className="whitespace-pre-wrap break-words" style={{ color: 'var(--wr-text-primary)' }}>
      {tokens}
      {isStreaming && (
        <span
          className="inline-block w-[8px] h-[16px] ml-[2px] align-text-bottom"
          style={{
            background: 'var(--wr-phosphor)',
            boxShadow: '0 0 8px var(--wr-phosphor), 0 0 16px var(--wr-phosphor-muted)',
            animation: 'terminal-blink 1s step-end infinite',
          }}
        />
      )}
    </span>
  );
}
