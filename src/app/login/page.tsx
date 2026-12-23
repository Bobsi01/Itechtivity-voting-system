"use client";

import Link from "next/link";
import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, AlertCircle, ChevronDown, Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountRoleSchema, getLoginDestination, isOtherRolePortal } from "@/lib/auth/redirect";
import { describeApiError } from "@/lib/http/api-error";
import { Wordmark } from "@/components/public/wordmark";
import theme from "@/components/public/public-theme.module.css";
import { EVENT_DETAILS } from "@/lib/event/details";
import { publicFontVariables } from "../public-fonts";
import styles from "./login.module.css";

const LoginResponseSchema = z.object({
  success: z.literal(true),
  user: z.object({
    fullName: z.string(),
    role: AccountRoleSchema,
  }),
});

const CurrentSessionSchema = z.object({
  authenticated: z.literal(true),
  user: z.object({
    fullName: z.string(),
    role: AccountRoleSchema,
  }),
});

type SignedInUser = z.infer<typeof CurrentSessionSchema>["user"];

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
  const [signedInUser, setSignedInUser] = useState<SignedInUser | null>(null);

  const errorCode = searchParams.get("error");
  const accessError = errorCode === "UNAUTHORIZED_ROLE"
    ? "That page belongs to a different account role. Sign in or open your own portal."
    : errorCode === "SESSION_ENDED"
      ? "Your session ended, so your last change may not have been saved. Sign in again."
      : errorCode !== null ? "Your session ended. Please sign in again." : null;

  useEffect(() => {

    let isMounted = true;

    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: unknown) => {
        const session = CurrentSessionSchema.safeParse(data);

        if (isMounted && session.success) {
          setSignedInUser(session.data.user);
        }
      })
      .catch((fetchError: unknown) => {
        console.warn("Unable to check the current session:", fetchError);
      });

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

      const body: unknown = await res.json().catch(() => null);
      const result = LoginResponseSchema.safeParse(body);
      if (!res.ok || !result.success) {
        // A 401 here means wrong credentials, not an ended session.
        setError(res.status === 401
          ? "Email or password is incorrect."
          : describeApiError(res.status, body, "Unable to sign in. Check your entry and try again.", res.headers.get("Retry-After")));
        return;
      }
      toast.success(`Welcome, ${result.data.user.fullName}`);
      // A document navigation starts with the newly issued cookie, avoiding stale router caches.
      const { role } = result.data.user;
      const destination = getLoginDestination(role, redirectPath);
      window.location.assign(isOtherRolePortal(role, redirectPath) ? `${destination}?notice=other-role` : destination);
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
    <div className="space-y-6">
        <p className="text-base text-neutral-700">Sign in with your assigned account to open your portal.</p>

      {signedInUser && (
        <div role="status" className="space-y-2 rounded border-[1.5px] border-neutral-300 bg-(--card) p-3">
          <p className="text-sm font-medium text-neutral-900 break-words">You are signed in as {signedInUser.fullName}.</p>
          {/* A document navigation, so the portal loads with the current cookie. */}
          <a
            href={getLoginDestination(signedInUser.role, null)}
            className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-neutral-900 underline underline-offset-4 touch-manipulation select-none"
          >
            Open your portal
            <ArrowRight aria-hidden="true" className="size-4" />
          </a>
        </div>
      )}

      {(error || accessError) && (
        <div role="alert" className="flex items-center gap-2 border-2 border-neutral-900 p-3 rounded text-sm font-medium text-neutral-900 bg-white">
          <AlertCircle className="w-4 h-4 text-neutral-900 flex-shrink-0" />
          <span className="flex-1">{error || accessError}</span>
        </div>
      )}
      {accessError && (
        <form action="/api/auth/logout" method="POST">
          <button type="submit" className="min-h-11 rounded border-[1.5px] border-neutral-300 bg-(--card) px-4 text-sm font-semibold text-neutral-900 hover:border-neutral-900 touch-manipulation select-none">
            Sign out and use another account
          </button>
        </form>
      )}

      <div className="space-y-6">
        {/* Column 1: Credentials Form */}
        <form onSubmit={handleSubmit} className="space-y-4">

          <div className="space-y-1.5">
            <label htmlFor="login-email" className="text-sm font-semibold text-neutral-900">Email address</label>
            <input
              id="login-email" autoComplete="username" inputMode="email" autoCapitalize="none"
              type="email"
              value={email}
              onChange={(e) => handleEmailChange(e.target.value)}
              placeholder="user@itech2027.edu"
              className="w-full px-3 py-2.5 text-base bg-white border-[1.5px] border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-12"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="text-sm font-semibold text-neutral-900">Password</label>
            <div className="relative">
              <input
                id="login-password" autoComplete="current-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full pl-3 pr-12 py-2.5 text-base bg-white border-[1.5px] border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-12"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-0 top-0 min-h-12 min-w-12 flex items-center justify-center text-neutral-700 hover:text-neutral-950 touch-manipulation select-none"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full min-h-[52px] flex items-center justify-center gap-2 bg-(--spot) text-(--ink) hover:bg-(--spot-hover) font-bold text-base rounded transition-colors active:translate-y-px disabled:opacity-50 touch-manipulation select-none"
          >
            {isLoading ? (
              <>
                <span>Signing in...</span>
                <Loader2 className="w-4 h-4 animate-spin" />
              </>
            ) : (
              <>
                <span>Sign in</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          {presets.length > 0 && (
            <details className="group border-t border-neutral-200 pt-2">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-neutral-900 [&::-webkit-details-marker]:hidden">
                <span>Test accounts (local only)</span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-neutral-700 transition-transform group-open:rotate-180" />
              </summary>
              <fieldset className="space-y-2 pt-2" disabled={isLoading}>
                <legend className="sr-only">Test accounts</legend>
                <p className="text-sm text-neutral-600">Fills the email. Enter the password from .env.local, then select Sign in.</p>
                <div className="flex flex-wrap gap-2">
                  {presets.map((preset) => (
                    <button
                      key={preset.email}
                      type="button"
                      onClick={() => handlePresetSelect(preset)}
                      className={`min-h-11 min-w-11 rounded border-[1.5px] bg-(--card) px-3 py-2 text-sm font-medium text-neutral-900 transition-colors hover:border-neutral-900 disabled:opacity-50 touch-manipulation select-none ${
                        email === preset.email ? "border-neutral-900 font-bold" : "border-neutral-300"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </details>
          )}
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

          <div className="divide-y divide-neutral-200 border-y border-neutral-200">
            {roleDescriptions.map((item) => (
              <div
                key={item.role}
                className="py-3 space-y-1 text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-neutral-900">
                    {item.title}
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
  );
}

export default function LoginPage() {

  return (
    <main className={`${publicFontVariables} ${theme.theme} ${styles.page}`}>
      <section className={styles.panel}>
        <div className={styles.panelTop}>
          <Link href="/" className={styles.homeLink}>
            <ArrowLeft aria-hidden="true" />
            <span>Event home</span>
          </Link>
          <Wordmark className={styles.wordmark} />
        </div>
        <h1 className={styles.heading}>Staff sign in</h1>
        <p className={styles.facts}>
          <strong>{EVENT_DETAILS.exhibitEdition} {EVENT_DETAILS.name} capstone exhibit</strong>
          <span>{EVENT_DETAILS.dateLabel}, {EVENT_DETAILS.venueLabel}</span>
          <span>{EVENT_DETAILS.campusLabel}</span>
        </p>
      </section>

      <div className={styles.formColumn}>
        <Suspense fallback={<p className="py-8 text-sm text-neutral-700">Loading sign in...</p>}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
