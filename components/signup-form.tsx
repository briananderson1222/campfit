"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Compass, Mail, Lock, CheckCircle, AlertCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

export function SignupForm({ next, invitation }: { next: string; invitation?: string | null }) {
  const router = useRouter();
  const ready = useHydrated();
  const login = `/auth/login?next=${encodeURIComponent(next)}`;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState("");
  const invited = invitation !== undefined;

  async function signup(form?: FormData) {
    setBusy(form ? "email" : "google");
    setError("");
    try {
      const supabase = createClient();
      const callback = new URL("/auth/callback", window.location.origin);
      callback.searchParams.set("next", next);
      if (!form) {
        if (invitation) callback.searchParams.set("invite", invitation);
        const result = await supabase.auth.signInWithOAuth({
          provider: "google", options: { redirectTo: callback.href },
        });
        if (result.error) throw result.error;
        return;
      }
      const address = String(form.get("email")).trim();
      const { data, error } = await supabase.auth.signUp({
        email: address, password: String(form.get("password")),
        options: {
          data: invitation ? { campfit_invite: invitation } : {},
          emailRedirectTo: callback.href,
        },
      });
      if (error) throw error;
      if (data.session) {
        router.replace(next);
        router.refresh();
      } else {
        setEmail(address);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign up. Please try again.");
      setBusy(null);
    }
  }

  if (email) return (
    <div role="status" className="w-full max-w-sm text-center animate-fade-up [overflow-wrap:anywhere]">
      <CheckCircle className="w-8 h-8 mx-auto text-pine-500 mb-4" />
      <h2 className="font-display text-2xl font-extrabold auth-title mb-2">Check your email</h2>
      <p className="auth-muted text-sm mb-6">
        Open the confirmation link sent to <strong>{email}</strong> in this browser.
        {invitation && " Then save a camp to unlock 5 extra saves for both families."}
      </p>
      <Link href={login} className="btn-secondary">Sign in</Link>
    </div>
  );

  return (
    <div className="relative w-full max-w-sm animate-fade-up">
      {invited ? (
        <h2 className="font-display text-xl font-bold auth-title mb-4">Join CampFit for free</h2>
      ) : (
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2.5 group mb-4">
            <div className="w-10 h-10 rounded-xl bg-pine-600 flex items-center justify-center shadow-sm">
              <Compass className="w-5 h-5 text-cream-100" strokeWidth={2.5} />
            </div>
            <span className="font-display font-bold text-2xl auth-title tracking-tight">
              Camp<span className="text-terracotta-400">Fit</span>
            </span>
          </Link>
          <h1 className="font-display text-2xl font-extrabold auth-title mt-2">
            Create an account
          </h1>
          <p className="auth-muted text-sm mt-1">
            Save camps and track registration dates
          </p>
        </div>

      )}
        <div className="auth-card p-4 sm:p-6">
          <button
            onClick={() => signup()}
            disabled={!ready || !!busy}
            className="auth-oauth-button"
          >
            {busy === "google" ? (
              <div className="w-5 h-5 border-2 border-bark-300 border-t-bark-600 rounded-full animate-spin" />
            ) : (
              <svg className="w-5 h-5" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
            )}
            Continue with Google
          </button>

          <div className="flex items-center gap-3 my-5">
            <div className="flex-1 h-px auth-divider" />
            <span className="text-xs auth-muted font-medium">or</span>
            <div className="flex-1 h-px auth-divider" />
          </div>

          <form method="post" onSubmit={event => { event.preventDefault(); void signup(new FormData(event.currentTarget)); }} className="space-y-4">
            {error && (
              <div role="alert" className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            <div>
              <label htmlFor="signup-email" className="block text-xs font-semibold auth-label uppercase tracking-wider mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 auth-muted" />
                <input
                  type="email"
                  id="signup-email" name="email" autoComplete="email"
                  placeholder="you@example.com"
                  required
                  className="input-field pl-10"
                />
              </div>
            </div>

            <div>
              <label htmlFor="signup-password" className="block text-xs font-semibold auth-label uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 auth-muted" />
                <input
                  type="password"
                  id="signup-password" name="password" autoComplete="new-password"
                  placeholder="8+ characters"
                  minLength={8}
                  required
                  className="input-field pl-10"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!ready || !!busy}
              className="btn-primary w-full py-3 text-base disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busy === "email" ? (
                <div className="w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : (
                "Create Account"
              )}
            </button>

            <p className="text-xs auth-muted text-center">
              By signing up you agree to our Terms &amp; <Link href="/privacy" className="auth-link">Privacy Policy</Link>.
            </p>
          </form>
        </div>

        <p className="text-center text-sm auth-muted mt-6">
          Already have an account?{" "}
          <Link href={login} className="auth-link font-medium">
            Sign in
          </Link>
        </p>
      </div>
  );
}
