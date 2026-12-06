import { useEffect, useRef, type ReactNode } from "react";
export interface DayTabButtonProps {
  tab: string;
  label: string;
  count?: number;
  active: boolean;
  compact?: boolean;
  icon?: ReactNode;
  onSelect(): void;
  onLongPress?: () => void;
}
export default function DayTabButton({
  label,
  count,
  active,
  compact = false,
  icon,
  onSelect,
  onLongPress,
}: DayTabButtonProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const latest = useRef(onLongPress);
  latest.current = onLongPress;
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => () => clear(), []);
  const height = compact ? "h-6" : "h-[27px]";
  const tone = active
    ? "bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900"
    : "border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700";
  return (
    <button
      type="button"
      aria-label={icon ? label : undefined}
      title={icon ? label : undefined}
      aria-pressed={active}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !latest.current) return;
        clear();
        fired.current = false;
        timer.current = setTimeout(() => {
          timer.current = null;
          fired.current = true;
          latest.current?.();
        }, 500);
      }}
      onPointerUp={clear}
      onPointerCancel={clear}
      onPointerLeave={clear}
      onClick={() => {
        clear();
        if (fired.current) {
          fired.current = false;
          return;
        }
        onSelect();
      }}
      className={`inline-flex flex-none touch-manipulation select-none items-center justify-center rounded-full text-sm transition-colors whitespace-nowrap [-webkit-tap-highlight-color:transparent] ${height} ${tone} ${
        icon
          ? compact
            ? "w-6"
            : "w-[27px]"
          : active
            ? "px-3 font-bold"
            : "px-3 font-semibold"
      }`}
    >
      {icon ?? label}
      {!icon && count !== undefined && (
        <span className="ml-1 font-normal">{count}</span>
      )}
    </button>
  );
}
