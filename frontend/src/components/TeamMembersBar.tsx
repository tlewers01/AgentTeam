import type { TeamMember } from '../types';
import { MemberChip } from './MemberChip';

interface TeamMembersBarProps {
  members: TeamMember[];
}

/** Horizontal deployment roster bar showing all team member chips */
export function TeamMembersBar({ members }: TeamMembersBarProps) {
  return (
    <div className="flex items-center gap-0 px-2 py-2 overflow-x-auto">
      <span className="wr-section-label shrink-0 border-b-0 pr-2" style={{ padding: '0 10px 0 0', borderBottom: 'none' }}>
        DEPLOYED
        <span className="wr-mono text-[0.6rem] ml-1" style={{ color: 'var(--wr-phosphor-dim)' }}>
          [{members.length}]
        </span>
      </span>
      {members.length === 0 ? (
        <span
          className="wr-mono text-xs"
          style={{ color: 'var(--wr-text-ghost)', animation: 'flicker 4s ease-in-out infinite' }}
        >
          AWAITING DEPLOYMENT...
        </span>
      ) : (
        <div className="flex items-center gap-1.5">
          {members.map((member) => (
            <MemberChip key={member.name} member={member} />
          ))}
        </div>
      )}
    </div>
  );
}
