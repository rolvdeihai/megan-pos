// Everything the public restaurant page needs, in one call. Visitors have no
// direct database access, so this is their only source of restaurant data.
import { NextRequest, NextResponse } from 'next/server';
import {
  findPublicRestaurant,
  getPublicMenu,
  getPublicSettings,
  getPublicTableOccupancy,
  getPublicTables,
} from '@/lib/public-storefront';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const restaurant = await findPublicRestaurant(slug);
    if (!restaurant) return NextResponse.json({ error: 'Restoran tidak ditemukan' }, { status: 404 });

    const settings = await getPublicSettings(restaurant.id);
    const tablesEnabled = settings?.enable_table_selection !== false;
    const [menuItems, tables, tableOccupancy] = await Promise.all([
      getPublicMenu(restaurant.id),
      tablesEnabled ? getPublicTables(restaurant.id) : Promise.resolve([]),
      tablesEnabled ? getPublicTableOccupancy(restaurant.id) : Promise.resolve([]),
    ]);

    return NextResponse.json(
      { restaurant, settings, menuItems, tables, tableOccupancy },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Public storefront error:', error);
    return NextResponse.json({ error: 'Gagal memuat data restoran' }, { status: 500 });
  }
}
