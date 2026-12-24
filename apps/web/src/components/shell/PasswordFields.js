"use client";

import { Field, Input } from "@/components/ui";

export const PASSWORD_HINT = "At least 10 characters with upper and lower case letters and a number.";

/** A new password, typed twice. `value` = { password, again } */
export default function PasswordFields({ value, onChange, error }) {
  return (
    <>
      <Field label="New password" required htmlFor="pw" hint={PASSWORD_HINT} error={error}>
        <Input id="pw" type="password" required minLength={10} maxLength={128} autoComplete="new-password" value={value.password} onChange={(e) => onChange({ ...value, password: e.target.value })} />
      </Field>
      <Field label="New password again" required htmlFor="pw2">
        <Input id="pw2" type="password" required maxLength={128} autoComplete="new-password" value={value.again} onChange={(e) => onChange({ ...value, again: e.target.value })} />
      </Field>
    </>
  );
}
