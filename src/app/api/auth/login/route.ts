// src/app/api/auth/login/route.js

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { verifyPassword } from '@/lib/auth-utils';
import { OWNER_COOKIE, signSession, sessionCookieOptions } from '@/lib/session';

export async function POST(request: NextRequest) {
  try {
    const { email, password } = await request.json();

    // 1. Cek apakah user ada di database
    const { data: userData, error: userError } = await supabaseAdmin
      .from('users')
      .select('*')
      .eq('email', email)
      .single();

    if (userError || !userData) {
      return NextResponse.json(
        { error: 'Email atau password salah' },
        { status: 401 }
      );
    }

    // 2. Verifikasi password
    const isValidPassword = await verifyPassword(password, userData.password_hash);
    
    if (!isValidPassword) {
      return NextResponse.json(
        { error: 'Email atau password salah' },
        { status: 401 }
      );
    }

    if (userData.is_active === false) {
      return NextResponse.json(
        { error: 'Akun ini dinonaktifkan. Hubungi tim JetNote.' },
        { status: 403 }
      );
    }

    // 3. Buat response dengan cookie
    const response = NextResponse.json({
      user: {
        id: userData.id,
        email: userData.email,
        full_name: userData.full_name,
        restaurant_name: userData.restaurant_name,
        restaurant_slug: userData.restaurant_slug,
      }
    });

    // 4. Set cookie untuk server-side auth
    const authToken = await signSession({ typ: 'owner', userId: userData.id, email: userData.email });

    response.cookies.set({ name: OWNER_COOKIE, value: authToken, ...sessionCookieOptions });
    // Only one session at a time
    response.cookies.delete('megan_pos_staff');

    return response;

  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Terjadi kesalahan saat login' },
      { status: 500 }
    );
  }
}
