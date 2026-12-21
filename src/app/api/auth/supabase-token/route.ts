// Short-lived Supabase token for the browser client. RLS uses its claims to
// limit every query to the caller's own restaurant (and, for staff, to what
// their role allows). No session -> no token: the browser stays anonymous.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { readOwnerSession, readStaffSession, signSupabaseToken } from '@/lib/session';
import { getEmployeePermissionsForAuth } from '@/lib/rbac-server';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest) {
  try {
    const owner = await readOwnerSession(request.cookies);
    if (owner) {
      const { data: user } = await supabaseAdmin.from('users').select('id, is_active').eq('id', owner.userId).maybeSingle();
      if (!user || user.is_active === false) return NextResponse.json({ token: null }, { status: 401, headers: noStore });
      const signed = await signSupabaseToken({ ownerId: owner.userId, employeeId: null, userType: 'owner', permissions: ['*'] });
      return NextResponse.json(signed, { headers: noStore });
    }

    const staff = await readStaffSession(request.cookies);
    if (staff) {
      const { data: employee } = await supabaseAdmin
        .from('employees')
        .select('id, user_id, role, role_id, is_active')
        .eq('id', staff.userId)
        .maybeSingle();
      // Deactivated or moved employees lose database access within the token TTL
      if (!employee || !employee.is_active || employee.user_id !== staff.originalUserId) {
        return NextResponse.json({ token: null }, { status: 401, headers: noStore });
      }
      const { data: owner } = await supabaseAdmin.from('users').select('is_active').eq('id', employee.user_id).maybeSingle();
      if (!owner || owner.is_active === false) {
        return NextResponse.json({ token: null }, { status: 401, headers: noStore });
      }
      const permissions = await getEmployeePermissionsForAuth({ role_id: employee.role_id ?? null, role: employee.role ?? null });
      const signed = await signSupabaseToken({
        ownerId: employee.user_id,
        employeeId: employee.id,
        userType: 'staff',
        permissions,
      });
      return NextResponse.json(signed, { headers: noStore });
    }

    return NextResponse.json({ token: null }, { status: 401, headers: noStore });
  } catch (error) {
    console.error('supabase-token error:', error);
    return NextResponse.json({ token: null, error: 'Token unavailable' }, { status: 500, headers: noStore });
  }
}
