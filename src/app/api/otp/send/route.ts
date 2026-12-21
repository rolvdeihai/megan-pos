import { NextRequest, NextResponse } from 'next/server';
import { createAndSendOTP } from '@/lib/otp-service';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function POST(request: NextRequest) {
  try {
    const { email, type, name } = await request.json();

    console.log('=== OTP REQUEST ===');
    console.log('Email:', email);
    console.log('Type:', type);

    if (!email || !type) {
      return NextResponse.json(
        { error: 'Email dan type diperlukan' },
        { status: 400 }
      );
    }

    if (!['signup', 'forgot_password'].includes(type)) {
      return NextResponse.json(
        { error: 'Type tidak valid' },
        { status: 400 }
      );
    }

    let recipientName = name;
    if (type === 'forgot_password') {
      // Checked here (service role) because the browser can no longer read users
      const { data: account } = await supabaseAdmin
        .from('users')
        .select('full_name')
        .eq('email', email)
        .maybeSingle();
      if (!account) {
        return NextResponse.json({ error: 'Email tidak ditemukan dalam sistem kami' }, { status: 404 });
      }
      recipientName = account.full_name || name;
    }

    const result = await createAndSendOTP(email, type, recipientName);
    
    console.log('=== OTP RESULT ===');
    console.log('Success:', result.success);
    console.log('Error:', result.error);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error },
        { status: 500 }
      );
    }

    // Development mode: return OTP in response
    const isDev = process.env.NODE_ENV === 'development';
    
    return NextResponse.json({
      success: true,
      message: 'OTP berhasil dikirim ke email Anda',
      ...(isDev && result.otp ? { otp: result.otp } : {}),
    });

  } catch (error: any) {
    console.error('=== OTP API ERROR ===');
    console.error('Error:', error);
    console.error('Stack:', error.stack);
    return NextResponse.json(
      { error: error.message || 'Terjadi kesalahan saat mengirim OTP' },
      { status: 500 }
    );
  }
}
