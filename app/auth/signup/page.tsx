import { authReturnPath } from '@/lib/auth-return-path';
import { SignupForm } from '@/components/signup-form';

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const path = authReturnPath(typeof next === 'string' ? next : null);
  return <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12">
    <SignupForm next={path} />
  </div>;
}
