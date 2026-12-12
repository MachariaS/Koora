import Link from 'next/link';
import { SignUp } from '@clerk/nextjs';

export default function SignUpPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-neutral-950 px-4">
      <SignUp fallbackRedirectUrl="/dashboard" />
      <p className="max-w-sm text-center text-xs text-neutral-500">
        By signing up you agree to our{' '}
        <Link href="/terms" className="text-neutral-300 underline-offset-2 hover:underline">Terms of Service</Link>
        {' '}and{' '}
        <Link href="/privacy" className="text-neutral-300 underline-offset-2 hover:underline">Privacy Policy</Link>.
      </p>
    </div>
  );
}
