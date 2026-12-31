"use client";

import { setPython } from "@/lib/code/python";
import { openPython } from "@/lib/code/pythonSandbox";

setPython(openPython);

export function PythonSetup({ children }: { children: React.ReactNode }): React.ReactNode {
  return children;
}
