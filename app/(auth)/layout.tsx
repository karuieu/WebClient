import { AuthShell } from "@/components/auth/AuthShell";

export default function AuthLayout({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <AuthShell>{children}</AuthShell>;
}
