import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { hashPassword } from '@/lib/auth-utils';

export async function POST(request: NextRequest) {
  try {
    const { email, password, otp } = await request.json();

    if (!email || !password || !otp) {
      return NextResponse.json(
        { error: 'Email, password, dan kode OTP diperlukan' },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'Password minimal 6 karakter' },
        { status: 400 }
      );
    }

    // Get user by email from database (custom auth system)
    const { data: userData, error: userError } = await supabaseAdmin
      .from('users')
      .select('id, email')
      .eq('email', email)
      .single();

    if (userError || !userData) {
      console.error('Error finding user:', userError || 'No user found');
      return NextResponse.json(
        { error: 'User tidak ditemukan' },
        { status: 404 }
      );
    }

    // The caller must have just verified a forgot_password OTP for this email
    // (via /api/otp/verify). Each verified code resets the password once.
    const { data: otpRecord } = await supabaseAdmin
      .from('otps')
      .select('id')
      .eq('email', email)
      .eq('otp', String(otp))
      .eq('type', 'forgot_password')
      .eq('verified', true)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!otpRecord) {
      return NextResponse.json(
        { error: 'Kode OTP tidak valid atau sudah kadaluarsa. Silakan minta kode baru.' },
        { status: 401 }
      );
    }

    const { error: consumeError } = await supabaseAdmin.from('otps').delete().eq('id', otpRecord.id);
    if (consumeError) {
      return NextResponse.json({ error: 'Gagal memverifikasi OTP' }, { status: 500 });
    }

    // Hash the new password using bcrypt
    const passwordHash = await hashPassword(password);

    // Update password in the users table
    const { error: updateError } = await supabaseAdmin
      .from('users')
      .update({ 
        password_hash: passwordHash,
        updated_at: new Date().toISOString()
      })
      .eq('id', userData.id);

    if (updateError) {
      console.error('Error updating password:', updateError);
      return NextResponse.json(
        { error: 'Gagal mengupdate password' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Password berhasil diubah',
    });

  } catch (error: any) {
    console.error('Reset password error:', error);
    return NextResponse.json(
      { error: error.message || 'Terjadi kesalahan' },
      { status: 500 }
    );
  }
}
