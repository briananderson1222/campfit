"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Compass, Mail, Lock, LogIn, AlertCircle, TreePine } from "lucide-react";
import { authReturnPath } from "@/lib/auth-return-path";
import { useHydrated } from "@/lib/use-hydrated";
import { createClient } from "@/lib/supabase/client";

const privatePreview = process.env.NEXT_PUBLIC_CAMPFIT_PRIVATE_DEV === "1";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  const next = authReturnPath(searchParams.get("next"));
  const ready = useHydrated();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get("error") === "auth_callback_failed") {
      setError("Authentication failed. Please try again.");
    }
  }, [searchParams]);

  const handleEmailLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    setLoading(true);
    setError(null);

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      // Start a fresh document with the destination’s headers and new session.
      window.location.replace(next);
    }
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    setError(null);

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });

    if (error) {
      setError(error.message);
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12">
      {/* Background decorations */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-72 h-72 bg-pine-200/20 rounded-full blur-3xl" />
        <div className="absolute bottom-1/4 -right-20 w-72 h-72 bg-amber-300/15 rounded-full blur-3xl" />
        <TreePine className="absolute bottom-8 left-8 w-24 h-24 text-pine-600/[0.04]" />
        <TreePine className="absolute bottom-8 left-24 w-16 h-16 text-pine-600/[0.03]" />
      </div>

      <div className="relative w-full max-w-sm animate-fade-up">
        {/* Logo */}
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
            Welcome back
          </h1>
          <p className="auth-muted text-sm mt-1">
            Sign in to see your saved camps
          </p>
        </div>

        <div className="auth-card p-6 sm:p-8">
          {privatePreview ? (
            <p className="auth-muted mb-5 text-sm">
              Test accounts only. Sign in as parent, premium, provider, moderator or admin at <strong>@campfit.test</strong> with the demo password.
            </p>
          ) : (
          <>
          <button
            onClick={handleGoogleLogin}
            disabled={!ready || googleLoading || loading}
            className="auth-oauth-button"
          >
            {googleLoading ? (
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

          </>
          )}

          {/* Email form */}
          <form method="post" onSubmit={handleEmailLogin} className="space-y-4">
            {error && (
              <div role="alert" className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold auth-label uppercase tracking-wider mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 auth-muted" />
                <input
                  type="email"
                  id="login-email"
                  name="email"
                  autoComplete="username"
                  placeholder="you@example.com"
                  required
                  className="input-field pl-10"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password" className="block text-xs font-semibold auth-label uppercase tracking-wider">
                  Password
                </label>
                {!privatePreview && <Link href="/auth/forgot-password" className="text-xs auth-link">
                  Forgot password?
                </Link>}
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 auth-muted" />
                <input
                  type="password"
                  id="login-password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  required
                  className="input-field pl-10"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!ready || googleLoading || loading}
              className="btn-primary w-full py-3 text-base disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  Sign In
                </>
              )}
            </button>
          </form>
        </div>

        {!privatePreview && <p className="text-center text-sm auth-muted mt-6">
          Don&apos;t have an account?{" "}
          <Link href={next === "/invite" || next.startsWith("/invite?") ? next : `/auth/signup?next=${encodeURIComponent(next)}`} className="auth-link font-medium">
            Sign up free
          </Link>
        </p>}
      </div>
    </div>
  );
}
