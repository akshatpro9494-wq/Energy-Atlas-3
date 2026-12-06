import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

interface InlineNoticeProps {
  tone: NoticeTone;
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

const TONE_STYLES: Record<
  NoticeTone,
  { container: string; iconColor: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  info: {
    container: 'bg-[#F4F3EC]/90 border-[#D8DED3] text-[#222925]',
    iconColor: 'text-[#193C31]',
    Icon: Info,
  },
  success: {
    container: 'bg-[#E2EBD6]/80 border-[#648575]/45 text-[#193C31]',
    iconColor: 'text-[#193C31]',
    Icon: CheckCircle2,
  },
  warning: {
    container: 'bg-[#C49A64]/12 border-[#C49A64]/50 text-[#3B2A12]',
    iconColor: 'text-[#966C36]',
    Icon: AlertTriangle,
  },
  error: {
    container: 'bg-[#FDF2F2] border-[#DFB4B4] text-[#5C1A1A]',
    iconColor: 'text-[#991B1B]',
    Icon: AlertCircle,
  },
};

export const InlineNotice: React.FC<InlineNoticeProps> = ({
  tone,
  title,
  children,
  action,
  className = '',
}) => {
  const { container, iconColor, Icon } = TONE_STYLES[tone];
  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 p-4 rounded-xl border text-sm leading-relaxed atlas-fade-in ${container} ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
        <div className="space-y-0.5 min-w-0">
          {title && <p className="font-semibold">{title}</p>}
          <div className="text-sm">{children}</div>
        </div>
      </div>
      {action && <div className="shrink-0 self-start">{action}</div>}
    </div>
  );
};

export const WorkspaceLoadingSkeleton: React.FC<{ title?: string }> = ({
  title = 'Loading workspace data…',
}) => {
  return (
    <div className="space-y-8" role="status" aria-live="polite" aria-label={title}>
      <div className="space-y-3">
        <div className="h-3.5 w-48 rounded-md bg-[#D8DED3]/80 atlas-shimmer" />
        <div className="h-9 w-72 rounded-md bg-[#D8DED3]/85 atlas-shimmer" />
        <div className="h-4 w-80 max-w-full rounded-md bg-[#D8DED3]/60 atlas-shimmer" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {[0, 1].map((idx) => (
          <div
            key={idx}
            className="atlas-surface rounded-2xl p-6 space-y-3"
          >
            <div className="h-4 w-36 rounded bg-[#D8DED3]/65 atlas-shimmer" />
            <div className="h-11 w-40 rounded bg-[#D8DED3]/85 atlas-shimmer" />
            <div className="h-3 w-56 rounded bg-[#D8DED3]/55 atlas-shimmer" />
          </div>
        ))}
      </div>
      <div className="atlas-surface rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="h-5 w-52 rounded bg-[#D8DED3]/70 atlas-shimmer" />
          <div className="h-8 w-28 rounded-lg bg-[#E2EBD6]/80 atlas-shimmer" />
        </div>
        <div className="h-56 w-full rounded-xl bg-[#F4F3EC] border border-[#D8DED3] p-6 flex items-end justify-around gap-3">
          {[42, 68, 55, 86, 62, 74].map((h, i) => (
            <div
              key={i}
              style={{ height: `${h}%` }}
              className="flex-1 max-w-[48px] rounded-t-md bg-[#D8DED3]/75 atlas-shimmer"
            />
          ))}
        </div>
      </div>
      <span className="sr-only">{title}</span>
    </div>
  );
};

interface EmptyStateCardProps {
  title: string;
  description: string;
  primaryAction?: React.ReactNode;
  secondaryAction?: React.ReactNode;
}

export const EmptyStateCard: React.FC<EmptyStateCardProps> = ({
  title,
  description,
  primaryAction,
  secondaryAction,
}) => {
  return (
    <div className="atlas-surface rounded-2xl p-8 sm:p-12 text-center max-w-2xl mx-auto space-y-5 atlas-reveal">
      {/* Lightweight scientific energy meter illustration */}
      <div className="mx-auto w-24 h-16 flex items-center justify-center" aria-hidden="true">
        <svg viewBox="0 0 120 76" className="w-full h-full">
          <path
            d="M16 60 A 44 44 0 0 1 104 60"
            fill="none"
            stroke="#D8DED3"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            d="M16 60 A 44 44 0 0 1 78 20"
            fill="none"
            stroke="#648575"
            strokeWidth="7"
            strokeLinecap="round"
            className="atlas-flow-line"
          />
          <circle cx="60" cy="60" r="6" fill="#193C31" />
          <line
            x1="60"
            y1="60"
            x2="82"
            y2="34"
            stroke="#193C31"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="82" cy="34" r="3" fill="#D6E7BA" stroke="#193C31" strokeWidth="1.5" />
        </svg>
      </div>
      <h2 className="font-display text-2xl font-semibold text-[#193C31]">{title}</h2>
      <p className="text-sm text-[#586B60] leading-relaxed max-w-md mx-auto">{description}</p>
      {(primaryAction || secondaryAction) && (
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
          {primaryAction}
          {secondaryAction}
        </div>
      )}
    </div>
  );
};
