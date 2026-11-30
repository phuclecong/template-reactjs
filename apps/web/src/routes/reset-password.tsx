// Deep import: the `@/pages/auth` barrel re-exports every auth form, which can
// group unrelated routes into one shared chunk even when only one renders.
import { ResetPasswordForm } from "@/pages/auth/components/reset-password-form"

export function ResetPasswordPage() {
  return <ResetPasswordForm />
}
