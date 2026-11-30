import { Clock3 } from 'lucide-react';

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function TimerChip({ phase, label, seconds, limit, urgent }: {
  phase: 'invite' | 'start' | 'call' | 'recording'; label: string; seconds: number; limit?: number; urgent?: boolean;
}) {
  return <div className="timer-chip" data-phase={phase} data-urgent={urgent || undefined}>
    <span className="timer-label"><Clock3 size={16} aria-hidden="true" /> {label}</span>
    <span className="timer-value" role="timer" aria-label={label}>{formatTime(seconds)}{limit !== undefined && <small> / {formatTime(limit)}</small>}</span>
  </div>;
}
