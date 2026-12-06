"use client";

import Link from "next/link";
import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, AlertCircle, ChevronDown, Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountRoleSchema, getLoginDestination } from "@/lib/auth/redirect";

const LoginResponseSchema = z.object({
  success: z.literal(true),
  user: z.object({
    fullName: z.string(),
    role: AccountRoleSchema,
  }),
});

interface DevAccountPreset {
  label: string;
  email: string;
}

const DevAccountPresetsResponseSchema = z.object({
  success: z.literal(true),
  presets: z.array(z.object({
    label: z.string(),
    email: z.string().email(),
  })),
});

// Seeded account shortcuts are local development tools, excluded from production.
const INITIAL_DEV_PRESETS: DevAccountPreset[] = process.env.NODE_ENV === "development" ? [
  { label: "Admin", email: "admin@itech2027.edu" },
  { label: "Production", email: "prod@itech2027.edu" },
  { label: "Registration", email: "reg.desk1@itech2027.edu" },
  { label: "Booth CS-01", email: "booth.cs01@itech2027.edu" },
  { label: "Booth CS-02", email: "booth.cs02@itech2027.edu" },
] : [];

function LoginForm() {

  const searchParams = useSearchParams();
  const redirectPath = searchParams.get("redirect") || "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [presets, setPresets] = useState<DevAccountPreset[]>(INITIAL_DEV_PRESETS);

  const accessError = searchParams.get("error") === "UNAUTHORIZED_ROLE"
    ? "That page belongs to a different account role. Sign in or open your own portal."
    : searchParams.has("error") ? "Your session ended. Please sign in again." : null;

  useEffect(() => {

    let isMounted = true;

    if (process.env.NODE_ENV === "development") {
      fetch("/api/auth/presets")
        .then((res) => (res.ok ? res.json() : null))
        .then((data: unknown) => {
          const result = DevAccountPresetsResponseSchema.safeParse(data);

          if (isMounted && result.success) {
            setPresets(result.data.presets);
          }
        })
        .catch((fetchError: unknown) => {
          console.warn("Unable to load development account shortcuts:", fetchError);
        });
    }

    return () => {
      isMounted = false;
    };
  }, []);

  const handlePresetSelect = (preset: DevAccountPreset) => {

    setEmail(preset.email);
    setError(null);
  };

  const handleEmailChange = (newEmail: string) => {

    setEmail(newEmail);
  };

  const executeLogin = async (targetEmail: string, targetPassword: string) => {

    if (!targetEmail || !targetPassword) {
      toast.error("Please enter email and password");
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, password: targetPassword }),
      });

      const result = LoginResponseSchema.safeParse(await res.json());
      if (!res.ok || !result.success) {
        setError(res.status === 401 ? "Email or password is incorrect." : "Unable to sign in. Check your entry and try again.");
        return;
      }
      toast.success(`Welcome, ${result.data.user.fullName}`);
      // A document navigation starts with the newly issued cookie, avoiding stale router caches.
      window.location.assign(getLoginDestination(result.data.user.role, redirectPath));
    } catch (err) {
      console.warn("Sign-in failed:", err);
      setError("Connection lost. Please try signing in again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeLogin(email, password);
  };

  const roleDescriptions = [
    {
      role: "ADMIN",
      title: "System Administrator",
      portal: "/admin",
      description: "Oversees event configuration, controls voting status, monitors card batches, and inspects audit logs and telemetry.",
    },
    {
      role: "PRODUCTION",
      title: "Production Printing Officer",
      portal: "/production",
      description: "Generates vector PDF card sheets, runs printer alignment calibration, and manages cloud storage archives.",
    },
    {
      role: "REGISTRATION",
      title: "Registration Desk Officer",
      portal: "/registration",
      description: "Scans and activates newly purchased cards, binds card serials to attendees at admissions, and tracks receipts.",
    },
    {
      role: "EXHIBITOR",
      title: "Exhibition Booth Lead",
      portal: "/exhibitor",
      description: "Operates booth mobile camera scanner to validate ticket stubs, redeem votes in assigned awards, and check booth tallies.",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/"
          className="min-h-11 inline-flex items-center gap-2 text-sm font-medium text-neutral-800 hover:text-neutral-950 transition-colors touch-manipulation select-none"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to home</span>
        </Link>
        <span className="text-xs font-bold tracking-wider uppercase text-neutral-900">
          ITECHTIVITY <span className="font-normal text-neutral-600">2027</span>
        </span>
      </div>

      <div className="border border-neutral-300 bg-white p-6 rounded-lg space-y-6">
        <header className="space-y-1 border-b border-neutral-200 pb-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-neutral-900" />
            <h1 className="text-xl font-bold tracking-tight text-neutral-900">Staff Sign In</h1>
          </div>
          <p className="text-sm text-neutral-600">Sign in with your assigned account to open your portal.</p>
        </header>

      {(error || accessError) && (
        <div role="alert" className="flex items-center gap-2 border border-neutral-300 p-3 rounded text-sm font-medium text-neutral-900 bg-white">
          <AlertCircle className="w-4 h-4 text-neutral-900 flex-shrink-0" />
          <span>{error || accessError}</span>
        </div>
      )}

      <div className="space-y-6">
        {/* Column 1: Credentials Form */}
        <form onSubmit={handleSubmit} className="space-y-4">

          {presets.length > 0 && (
            <fieldset className="space-y-2 border-b border-neutral-300 pb-4" disabled={isLoading}>
              <legend className="text-sm font-semibold text-neutral-900">Temporary local presets</legend>
              <p className="text-xs leading-relaxed text-neutral-600">Fill a test account, then select Sign In to continue.</p>
              <div className="flex flex-wrap gap-2">
                {presets.map((preset) => (
                  <button
                    key={preset.email}
                    type="button"
                    onClick={() => handlePresetSelect(preset)}
                    className={`min-h-11 min-w-11 rounded border px-3 py-2 text-xs font-medium text-neutral-900 transition-colors hover:border-neutral-900 disabled:opacity-50 touch-manipulation select-none ${
                      email === preset.email ? "border-neutral-900 font-bold" : "border-neutral-300"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <div className="space-y-1.5">
            <label htmlFor="login-email" className="text-xs font-semibold text-neutral-800 uppercase tracking-wider">Email Address</label>
            <input
              id="login-email" autoComplete="username" inputMode="email" autoCapitalize="none"
              type="email"
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
              placeholder="user@itech2027.edu"
              className="w-full px-3 py-2.5 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="text-xs font-semibold text-neutral-800 uppercase tracking-wider">Password</label>
            <div className="relative">
              <input
                id="login-password" autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full pl-3 pr-12 py-2.5 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-0 top-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-neutral-700 hover:text-neutral-950 touch-manipulation select-none"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 font-semibold text-sm rounded transition-all active:scale-[0.98] disabled:opacity-50 touch-manipulation select-none"
          >
            {isLoading ? (
              <>
                <span>Signing in...</span>
                <Loader2 className="w-4 h-4 animate-spin" />
              </>
            ) : (
              <>
                <span>Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {/* Column 2: Assigned Access Roles & Descriptions */}
        <details className="group space-y-4 border-t border-neutral-200 pt-4">
          <summary className="min-h-11 flex items-center justify-between gap-2 cursor-pointer text-sm font-semibold text-neutral-900 list-none [&::-webkit-details-marker]:hidden touch-manipulation select-none">
            <span>Help with assigned access</span>
            <ChevronDown className="w-4 h-4 text-neutral-700 flex-shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <p className="text-xs text-neutral-600">
            Accounts are role-isolated. Each role opens its dedicated event portal.
          </p>

          <div className="space-y-2.5 pt-1">
            {roleDescriptions.map((item) => (
              <div
                key={item.role}
                className="p-3 border border-neutral-300 rounded space-y-1 text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-xs text-neutral-900">
                    {item.title} ({item.role})
                  </span>
                  <span className="text-xs font-mono text-neutral-700">
                    {item.portal}
                  </span>
                </div>
                <p className="text-xs text-neutral-600 leading-relaxed">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </details>
      </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className="flex-1 flex flex-col justify-center max-w-md mx-auto w-full px-4 py-8">
      <Suspense fallback={<div className="p-8 text-center font-mono text-xs text-neutral-700">Loading portal login...</div>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
