import type { WebSocketStatus } from '../hooks/useWebSocket';

interface WarRoomHeaderProps {
  teamId: string;
  wsStatus: WebSocketStatus;
  onTerminate: () => void;
}

function wsStatusConfig(status: WebSocketStatus): { color: string; label: string; glow: string } {
  switch (status) {
    case 'connected':
      return {
        color: 'var(--wr-phosphor)',
        label: 'LINK ACTIVE',
        glow: '0 0 6px var(--wr-phosphor), 0 0 12px var(--wr-phosphor-muted)',
      };
    case 'connecting':
      return {
        color: 'var(--wr-amber)',
        label: 'ESTABLISHING',
        glow: '0 0 6px var(--wr-amber), 0 0 12px var(--wr-amber-muted)',
      };
    case 'disconnected':
      return {
        color: 'var(--wr-text-ghost)',
        label: 'NO LINK',
        glow: 'none',
      };
    case 'error':
      return {
        color: 'var(--wr-red-alert)',
        label: 'LINK ERROR',
        glow: '0 0 6px var(--wr-red-alert), 0 0 12px var(--wr-red-muted)',
      };
  }
}

/** Military-style command bar with team identifier, uplink status, and emergency terminate */
export function WarRoomHeader({ teamId, wsStatus, onTerminate }: WarRoomHeaderProps) {
  const cfg = wsStatusConfig(wsStatus);

  return (
    <div
      className="flex items-center justify-between px-5 py-3"
      style={{
        background: 'var(--wr-deep)',
        borderBottom: '1px solid var(--wr-grid)',
      }}
    >
      {/* Left: War Room identity */}
      <div className="flex items-center gap-5">
        <div className="flex items-center gap-2.5">
          {/* Decorative crosshair */}
          <div
            className="w-5 h-5 flex items-center justify-center"
            style={{
              border: '1px solid var(--wr-phosphor-dim)',
              position: 'relative',
            }}
          >
            <span
              className="block w-1.5 h-1.5 rounded-full"
              style={{
                background: 'var(--wr-phosphor)',
                boxShadow: '0 0 6px var(--wr-phosphor)',
              }}
            />
          </div>
          <h1
            className="wr-display text-sm font-bold uppercase tracking-[0.2em]"
            style={{ color: 'var(--wr-text-bright)' }}
          >
            WAR ROOM
          </h1>
        </div>
        <span
          className="wr-mono text-[0.65rem] px-2 py-0.5"
          style={{
            color: 'var(--wr-text-secondary)',
            background: 'var(--wr-surface)',
            border: '1px solid var(--wr-grid)',
          }}
        >
          SES/{teamId}
        </span>
      </div>

      {/* Right: Status + controls */}
      <div className="flex items-center gap-5">
        {/* Uplink status */}
        <div className="flex items-center gap-2 wr-mono text-[0.65rem]">
          <span
            className="inline-block w-[6px] h-[6px] rounded-full"
            style={{
              background: cfg.color,
              boxShadow: cfg.glow,
              animation: wsStatus === 'connecting' ? 'pulse-glow 1.5s ease-in-out infinite' : undefined,
            }}
          />
          <span style={{ color: cfg.color }}>{cfg.label}</span>
        </div>

        {/* Terminate */}
        <button
          onClick={onTerminate}
          className="wr-mono text-[0.65rem] px-3 py-1.5 uppercase tracking-wider transition-all duration-200 hover:brightness-125"
          style={{
            background: 'var(--wr-red-muted)',
            border: '1px solid var(--wr-red-alert)',
            color: 'var(--wr-red-alert)',
            textShadow: '0 0 8px var(--wr-red-muted)',
          }}
        >
          TERMINATE
        </button>
      </div>
    </div>
  );
}
