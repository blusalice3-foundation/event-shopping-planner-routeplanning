import React from "react";
import type { SharingAvailability } from "../domain/featureGate";

export type SharingEntryProps = {
  readonly availability: SharingAvailability;
  readonly onOpen: () => void;
  readonly className?: string;
};

/**
 * The entry to sharing. It is rendered only when the build has sharing
 * explicitly on and every connection setting is present (SHR-FLG-001).
 */
const SharingEntry: React.FC<SharingEntryProps> = ({
  availability,
  onOpen,
  className,
}) => {
  if (!availability.enabled) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={className}
      data-testid="sharing-entry"
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none h-[18px] w-[18px] flex-none"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        viewBox="0 0 24 24"
      >
        <path d="M16 11a3 3 0 100-6 3 3 0 000 6zM8 11a3 3 0 100-6 3 3 0 000 6zM2 19a6 6 0 0112 0M13.5 14.2A6 6 0 0122 19" />
      </svg>
      共有
    </button>
  );
};

export default SharingEntry;
