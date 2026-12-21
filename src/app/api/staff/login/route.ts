import { ilikeExact } from '@/lib/program/server';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getEmployeePermissionsForAuth } from '@/lib/rbac-server';
import { verifyPassword } from '@/lib/auth-utils';
import { PERMISSIONS } from '@/lib/permissions';
import { STAFF_COOKIE, signSession, sessionCookieOptions } from '@/lib/session';

// Staff login has two forms:
//  - mode "pin" (default): employee PIN only. Refused for roles that carry the
//    require_two_step_login permission.
//  - mode "two_step": restaurant PIN, then employee email + PIN.
//  - mode "verify_restaurant": checks the restaurant PIN only (first screen of
//    the two-step form). It never creates a session; "two_step" checks the
//    restaurant PIN again.

type Restaurant = { id: string; restaurant_slug: string | null; restaurant_name: string | null; restaurant_pin_hash: string | null };
type Employee = {
  id: string;
  full_name: string;
  role: string | null;
  role_id: string | null;
  email: string | null;
  user_id: string;
  roles?: { name?: string | null } | null;
};

const EMPLOYEE_FIELDS = 'id, full_name, role, role_id, email, user_id, roles(name)';

async function findRestaurant(slug: string): Promise<Restaurant | null> {
  const { data } = await supabaseAdmin
    .from('users')
    .select('id, restaurant_slug, restaurant_name')
    .ilike('restaurant_slug', ilikeExact(slug.trim().toLowerCase()))
    .maybeSingle();
  if (!data) return null;

  const { data: loginSettings } = await supabaseAdmin
    .from('restaurant_login_settings')
    .select('restaurant_pin_hash')
    .eq('user_id', data.id)
    .maybeSingle();

  return { ...data, restaurant_pin_hash: loginSettings?.restaurant_pin_hash ?? null };
}

async function checkRestaurantPin(restaurant: Restaurant, restaurantPin: unknown) {
  if (!restaurant.restaurant_pin_hash) {
    return { ok: false as const, status: 409, error: 'PIN restoran belum diatur. Minta Owner mengaturnya di Pengaturan.' };
  }
  if (typeof restaurantPin !== 'string' || !(await verifyPassword(restaurantPin, restaurant.restaurant_pin_hash))) {
    return { ok: false as const, status: 401, error: 'PIN restoran salah' };
  }
  return { ok: true as const };
}

async function sessionResponse(restaurant: Restaurant, employee: Employee, permissions: string[]) {
  const roleName = employee.roles?.name ?? null;

  const response = NextResponse.json({
    success: true,
    user: {
      id: employee.id,
      full_name: employee.full_name,
      role: employee.role,
      role_id: employee.role_id,
      role_name: roleName,
      user_id: employee.user_id,
      restaurant_slug: restaurant.restaurant_slug,
      restaurant_name: restaurant.restaurant_name,
      email: employee.email || '',
      is_staff: true,
      original_user_id: restaurant.id,
      permissions,
    },
  });

  const token = await signSession({
    typ: 'staff',
    userId: employee.id,
    originalUserId: restaurant.id,
    restaurantSlug: restaurant.restaurant_slug,
    role: employee.role,
    roleId: employee.role_id,
    roleName,
    permissions,
  });
  response.cookies.set({ name: STAFF_COOKIE, value: token, ...sessionCookieOptions });

  return response;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const mode: string = body.mode || 'pin';
    const slug = String(body.slug || '');

    if (!slug) {
      return NextResponse.json({ error: 'Restaurant diperlukan' }, { status: 400 });
    }

    const restaurant = await findRestaurant(slug);
    if (!restaurant) {
      return NextResponse.json({ error: 'Restaurant tidak ditemukan' }, { status: 404 });
    }

    if (mode === 'verify_restaurant') {
      const check = await checkRestaurantPin(restaurant, body.restaurantPin);
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
      return NextResponse.json({ success: true });
    }

    if (mode === 'two_step') {
      const check = await checkRestaurantPin(restaurant, body.restaurantPin);
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

      const email = String(body.email || '').trim().toLowerCase();
      const pin = String(body.pin || '');
      if (!email || !pin) {
        return NextResponse.json({ error: 'Email dan PIN karyawan diperlukan' }, { status: 400 });
      }

      const { data: employees } = await supabaseAdmin
        .from('employees')
        .select(EMPLOYEE_FIELDS)
        .eq('user_id', restaurant.id)
        .ilike('email', ilikeExact(email))
        .eq('pin_code', pin)
        .eq('is_active', true)
        .limit(1);

      const employee = (employees?.[0] as Employee | undefined) ?? null;
      if (!employee) {
        return NextResponse.json({ error: 'Email atau PIN karyawan salah' }, { status: 401 });
      }

      const permissions = await getEmployeePermissionsForAuth({ role_id: employee.role_id, role: employee.role });
      return await sessionResponse(restaurant, employee, permissions);
    }

    // mode "pin"
    const pin = String(body.pin || '');
    if (!pin) {
      return NextResponse.json({ error: 'PIN diperlukan' }, { status: 400 });
    }

    const { data: employees, error: employeeError } = await supabaseAdmin
      .from('employees')
      .select(EMPLOYEE_FIELDS)
      .eq('user_id', restaurant.id)
      .eq('pin_code', pin)
      .eq('is_active', true);

    if (employeeError || !employees || employees.length === 0) {
      return NextResponse.json({ error: 'PIN salah atau karyawan tidak ditemukan' }, { status: 401 });
    }

    // PIN seharusnya unik; ambil karyawan pertama jika ada lebih dari satu
    const employee = employees[0] as Employee;
    const permissions = await getEmployeePermissionsForAuth({ role_id: employee.role_id, role: employee.role });

    if (permissions.includes(PERMISSIONS.REQUIRE_TWO_STEP_LOGIN)) {
      return NextResponse.json(
        {
          error: 'Akun ini wajib login 2 lapis: PIN restoran, lalu email dan PIN karyawan.',
          requires_two_step: true,
        },
        { status: 403 }
      );
    }

    return await sessionResponse(restaurant, employee, permissions);
  } catch (error: any) {
    console.error('Staff login error:', error);
    return NextResponse.json(
      { error: error.message || 'Terjadi kesalahan saat login' },
      { status: 500 }
    );
  }
}
