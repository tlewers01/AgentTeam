import type { LeadStreamState, AgentStatus } from '../types';
import { StreamView } from './StreamView';
import { InterventionInput } from './InterventionInput';

interface LeadNarrativePanelProps {
  lead: LeadStreamState;
  onIntervene: (message: string) => void;
}

function statusConfig(status: AgentStatus): { color: string; label: string } {
  switch (status) {
    case 'thinking':
      return { color: 'var(--wr-amber)', label: 'PROCESSING' };
    case 'idle':
      return { color: 'var(--wr-text-secondary)', label: 'STANDBY' };
    case 'error':
      return { color: 'var(--wr-red-alert)', label: 'ERROR' };
    case 'done':
      return { color: 'var(--wr-phosphor)', label: 'COMPLETE' };
  }
}

/** Lead agent panel with CRT scan-line effect, terminal output, and command input */
export function LeadNarrativePanel({ lead, onIntervene }: LeadNarrativePanelProps) {
  const stream = {
    tokens: lead.tokens,
    status: lead.status,
    error: lead.error,
  };
  const cfg = statusConfig(lead.status);

  return (
    <div className="flex flex-col h-full wr-scanlines">
      {/* Section header with live status beacon */}
      <div className="wr-section-label">
        LEAD AGENT // NARRATIVE FEED
        <span
          className="wr-mono text-[0.6rem] ml-auto px-2 py-0.5 uppercase tracking-wider"
          style={{
            color: cfg.color,
            border: `1px solid ${cfg.color}40`,
            background: `${cfg.color}10`,
            textShadow: lead.status === 'thinking' ? `0 0 8px ${cfg.color}40` : 'none',
            animation: lead.status === 'thinking' ? 'pulse-glow 2s ease-in-out infinite' : undefined,
          }}
        >
          {cfg.label}
        </span>
      </div>

      {/* Terminal output */}
      <div className="flex-1 min-h-0">
        <StreamView stream={stream} />
      </div>

      {/* Command input */}
      <InterventionInput onSend={onIntervene} />
    </div>
  );
}
