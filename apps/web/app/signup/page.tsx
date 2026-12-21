import { createServerSupabase } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import SignupForm from './SignupForm';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<{ plan?: string; tenant?: string }>;
}

export default async function SignupPage({ searchParams }: PageProps) {
  const { plan, tenant } = await searchParams;
  const tenantSlug = tenant && /^[a-z0-9-]{2,64}$/i.test(tenant) ? tenant.toLowerCase() : null;

  // Redirect authenticated users
  try {
    const supabase = await createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      redirect('/onboarding');
    }
  } catch {
    // Not authenticated — show signup
  }

  return <SignupForm planSlug={plan ?? null} tenantSlug={tenantSlug} />;
}
