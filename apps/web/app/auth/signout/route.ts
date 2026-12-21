import { createServerSupabase } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { getRequestOrigin } from '@/lib/site-url';

export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();
  revalidatePath('/');
  return NextResponse.redirect(new URL('/login', getRequestOrigin(request)));
}
