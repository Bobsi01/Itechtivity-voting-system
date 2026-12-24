import { LogIn } from "lucide-react";
import { staffButton } from "@/components/staff/staff-ui";

interface SignInAgainProps {
  /** What to press or do after coming back, as the end of the sentence. */
  nextStep: string;
}

/**
 * Sign-in for a page whose typed work must survive an ended session: it opens in a new tab, and the
 * new session cookie is shared, so this page can send again without a reload.
 */
export function SignInAgain({ nextStep }: SignInAgainProps) {

  return (
    <div className="space-y-2">
      <p className="text-sm text-neutral-800">Sign in, come back to this tab, then {nextStep}. What you entered stays here.</p>
      <a href="/login" target="_blank" rel="noopener" className={`${staffButton.secondary} w-full`}>
        <LogIn aria-hidden="true" />
        <span>Sign in (opens a new tab)</span>
      </a>
    </div>
  );
}
