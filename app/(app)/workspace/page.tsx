"use client";

import { Suspense } from "react";
import { WorkspacePage } from "@/components/wired/Workspace";

export default function Workspace(): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      <WorkspacePage />
    </Suspense>
  );
}
