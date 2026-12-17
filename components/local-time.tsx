"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// Server and first client render use the empty snapshot, so HTML matches; the visitor's own
// locale and time zone are applied right after hydration.
export default function LocalTime({
  value,
  options,
}: {
  value: string;
  options: Intl.DateTimeFormatOptions;
}) {
  const text = useSyncExternalStore(
    subscribe,
    () => new Date(value).toLocaleString(undefined, options),
    () => "",
  );
  return <time dateTime={value}>{text}</time>;
}
