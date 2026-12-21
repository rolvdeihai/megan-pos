// Server-only loader for the public restaurant pages. Visitors have no direct
// database access (RLS blocks the anon key), so everything a public page shows
// comes from here, limited to fields that are safe to publish: no owner
// email, password hash, cost prices, stock levels or other customers' orders.
import { ilikeExact } from '@/lib/program/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { applyIngredientAvailability } from '@/lib/menu-availability';

export const PUBLIC_MENU_COLUMNS =
  'id, user_id, category_id, name, description, price, is_available, is_featured, image_url, preparation_time, tags';
const PUBLIC_SETTINGS_COLUMNS =
  'logo_url, primary_color, secondary_color, tax_percentage, service_charge_percentage, enable_online_orders, enable_table_selection, enable_delivery, delivery_fee, business_hours';

export type PublicRestaurant = { id: string; restaurant_name: string | null; restaurant_slug: string | null };

export async function findPublicRestaurant(slug: string): Promise<PublicRestaurant | null> {
  const normalized = String(slug || '').trim().toLowerCase();
  if (!normalized) return null;
  const { data } = await supabaseAdmin
    .from('users')
    .select('id, restaurant_name, restaurant_slug')
    .ilike('restaurant_slug', ilikeExact(normalized))
    .maybeSingle();
  return data || null;
}

export async function getPublicSettings(ownerId: string) {
  const { data } = await supabaseAdmin
    .from('restaurant_settings')
    .select(PUBLIC_SETTINGS_COLUMNS)
    .eq('user_id', ownerId)
    .maybeSingle();
  return data;
}

export async function getPublicMenu(ownerId: string) {
  const { data: menuItems, error } = await supabaseAdmin
    .from('menu_items')
    .select(PUBLIC_MENU_COLUMNS)
    .eq('user_id', ownerId)
    .eq('is_available', true)
    .order('name');
  if (error) throw error;

  const menuIds = (menuItems || []).map((item) => item.id);
  let recipeRows: any[] = [];
  if (menuIds.length > 0) {
    const { data } = await supabaseAdmin
      .from('menu_item_ingredients')
      .select('menu_item_id, quantity, inventory(name, current_stock)')
      .in('menu_item_id', menuIds);
    recipeRows = data || [];
  }

  // Strip the internal flag: the public only needs available / sold out.
  return applyIngredientAvailability(menuItems || [], recipeRows).map(
    ({ ingredient_stock_issue: _ignored, ...item }) => item
  );
}

export async function getPublicCategories(ownerId: string) {
  const { data } = await supabaseAdmin
    .from('menu_categories')
    .select('id, name, description, display_order')
    .eq('user_id', ownerId)
    .eq('is_active', true)
    .order('display_order');
  return data || [];
}

export async function getPublicTables(ownerId: string) {
  const { data } = await supabaseAdmin
    .from('restaurant_tables')
    .select('id, user_id, table_number, table_name, capacity, is_available')
    .eq('user_id', ownerId)
    .order('table_number');
  return data || [];
}

/** Which tables are taken and when. No customer data. */
export async function getPublicTableOccupancy(ownerId: string) {
  const { data } = await supabaseAdmin
    .from('orders')
    .select('table_id, status, scheduled_time, created_at')
    .eq('user_id', ownerId)
    .not('status', 'in', '("completed","cancelled")')
    .not('table_id', 'is', null);
  return data || [];
}
