import * as React from "react";

/** True in the render where the value differs from the last one. Lets a component reset state without an effect. */
export function useChanged(value: unknown): boolean {
  const [seen, setSeen] = React.useState(() => value);
  if (Object.is(seen, value)) return false;
  setSeen(() => value);
  return true;
}
