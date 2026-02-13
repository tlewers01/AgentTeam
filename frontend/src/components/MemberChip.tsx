import type { TeamMember, MemberStatus } from '../types';

interface MemberChipProps {
  member: TeamMember;
}

function statusConfig(status: MemberStatus): { color: string; glow: string; label: string } {
  switch (status) {
    case 'active':
      return {
        color: 'var(--wr-phosphor)',
        glow: '0 0 6px var(--wr-phosphor), 0 0 12px var(--wr-phosphor-muted)',
        label: 'ACTIVE',
      };
    case 'idle':
      return {
        color: 'var(--wr-amber)',
        glow: '0 0 6px var(--wr-amber), 0 0 12px var(--wr-amber-muted)',
        label: 'IDLE',
      };
    case 'spawning':
      return {
        color: 'var(--wr-cyan)',
        glow: '0 0 6px var(--wr-cyan), 0 0 12px var(--wr-cyan-muted)',
        label: 'SPAWN',
      };
  }
}

/** Radar-blip style member chip with phosphor status indicator */
export function MemberChip({ member }: MemberChipProps) {
  const cfg = statusConfig(member.status);

  return (
    <div
      className="flex items-center gap-2.5 px-3 py-2 transition-all duration-200"
      style={{
        background: 'var(--wr-surface)',
        border: '1px solid var(--wr-grid)',
        borderLeft: `2px solid ${cfg.color}`,
      }}
    >
      {/* Status beacon */}
      <span
        className="inline-block w-[6px] h-[6px] rounded-full shrink-0"
        style={{
          background: cfg.color,
          boxShadow: cfg.glow,
          animation: member.status === 'spawning' ? 'pulse-glow 1.5s ease-in-out infinite' : undefined,
        }}
      />

      {/* Agent identity */}
      <div className="flex flex-col gap-0 min-w-0">
        <span
          className="wr-mono text-xs font-medium truncate"
          style={{ color: 'var(--wr-text-bright)' }}
        >
          {member.name}
        </span>
        <span className="wr-mono text-[0.6rem] uppercase tracking-wider" style={{ color: cfg.color }}>
          {cfg.label}
        </span>
      </div>
    </div>
  );
}
