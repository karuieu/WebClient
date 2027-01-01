"use client";

import * as React from "react";
import { Field } from "@/components/kit/Field";

type SecondFactorFieldProps = {
  id: string;
  label?: string;
  labelAside?: React.ReactNode;
  value: string;
  onChange: (code: string) => void;
  error?: string | null;
};

export function SecondFactorField({
  label = "2FA code",
  onChange,
  ...props
}: SecondFactorFieldProps): React.JSX.Element {
  return (
    <Field
      label={label}
      placeholder="6 digits or a backup code"
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={11}
      onChange={(e) => onChange(e.target.value)}
      data-autofocus
      {...props}
    />
  );
}
