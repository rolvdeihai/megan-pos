import { NextRequest, NextResponse } from 'next/server';
import { findPublicRestaurant, getPublicSettings } from '@/lib/public-storefront';

export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const restaurant = await findPublicRestaurant(slug);
  if (!restaurant) return NextResponse.json({ error: 'Restoran tidak ditemukan' }, { status: 404 });
  const settings = await getPublicSettings(restaurant.id);
  return NextResponse.json({
    primary_color: settings?.primary_color ?? null,
    secondary_color: settings?.secondary_color ?? null,
  });
}
