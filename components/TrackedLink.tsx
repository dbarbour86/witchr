"use client";

import React from "react";
import Link, { type LinkProps } from "next/link";
import {
  trackEvent,
  type AnalyticsEventName,
  type AnalyticsEventProps,
} from "@/lib/analytics";

interface TrackedLinkProps extends LinkProps {
  children: React.ReactNode;
  className?: string;
  eventName: AnalyticsEventName;
  eventProps?: AnalyticsEventProps;
  "aria-label"?: string;
}

export function TrackedLink({
  children,
  className,
  eventName,
  eventProps,
  onClick,
  ...props
}: TrackedLinkProps) {
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    trackEvent(eventName, eventProps);
    onClick?.(e);
  };

  return (
    <Link {...props} onClick={handleClick} className={className}>
      {children}
    </Link>
  );
}
