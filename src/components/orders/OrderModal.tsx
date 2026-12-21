'use client';

import { useEffect, useMemo, useState } from 'react';
import { XMarkIcon, PlusIcon, MinusIcon, MagnifyingGlassIcon, ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import { usePersistedToggle } from '@/lib/use-persisted-toggle';
import { buildTableAvailability, type TableOrderStatus } from '@/lib/table-availability';
import { combineReservationDateTime, getLocalDateInput, getLocalTimeInput } from '@/lib/reservation-datetime';
import { motion } from 'framer-motion';

interface MenuItem {
  id: string;
  name: string;
  price: number;
  is_available: boolean;
  effective_is_available?: boolean;
  sold_out_reason?: string | null;
  ingredient_stock_issue?: boolean;
  preparation_time?: number;
  category_id?: string;
}

interface Category {
  id: string;
  name: string;
}

interface Table {
  id: string;
  table_number: string;
  table_name?: string;
  capacity: number;
  is_available?: boolean;
}

interface OrderModalProps {
  tables: Table[];
  activeTableOrders?: TableOrderStatus[];
  menuItems: MenuItem[];
  categories: Category[];
  settings?: {
    tax_percentage?: number;
    service_charge_percentage?: number;
    delivery_fee?: number;
    enable_delivery?: boolean;
    [key: string]: any;
  };
  onSubmit: (orderData: any) => void;
  onClose: () => void;
}

interface CartItem extends MenuItem {
  quantity: number;
  specialInstructions?: string;
}

export default function OrderModal({
  tables,
  activeTableOrders = [],
  menuItems,
  categories,
  settings,
  onSubmit,
  onClose,
  isSubmitting = false,
}: OrderModalProps & { isSubmitting?: boolean }) {
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery'>('dine_in');
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateInput());
  const [selectedHour, setSelectedHour] = useState<string>(() => getLocalTimeInput());

  // New state for tabs and search
  const [activeTab, setActiveTab] = useState<'table' | 'menu'>('menu');
  const [tableSearchQuery, setTableSearchQuery] = useState('');
  const [menuSearchQuery, setMenuSearchQuery] = useState('');
  // On short (landscape phone) screens the price breakdown is collapsed behind the total
  const [showBreakdown, setShowBreakdown] = useState(false);
  // Reservation date/time picker is collapsed by default so only the tables show
  const [showReservation, toggleReservation] = usePersistedToggle('megan_pos_show_reservation', false);

  const filteredItems = useMemo(() => {
    const items = selectedCategoryId === 'all'
      ? menuItems
      : menuItems.filter(item => item.category_id === selectedCategoryId);
    if (!menuSearchQuery.trim()) return items;
    const lowerQuery = menuSearchQuery.toLowerCase();
    return items.filter(item => item.name.toLowerCase().includes(lowerQuery));
  }, [selectedCategoryId, menuItems, menuSearchQuery]);

  const selectedTime = combineReservationDateTime(selectedDate, selectedHour);
  const effectiveSelectedTime = selectedTime || combineReservationDateTime(getLocalDateInput(), getLocalTimeInput());
  const tableOptions = useMemo(
    () => buildTableAvailability(tables, activeTableOrders, effectiveSelectedTime),
    [tables, activeTableOrders, effectiveSelectedTime]
  );

  const filteredTables = useMemo(() => {
    if (!tableSearchQuery.trim()) return tableOptions;
    const lowerQuery = tableSearchQuery.toLowerCase();
    return tableOptions.filter(table => 
      table.table_number.toLowerCase().includes(lowerQuery) ||
      (table.table_name && table.table_name.toLowerCase().includes(lowerQuery))
    );
  }, [tableOptions, tableSearchQuery]);

  useEffect(() => {
    if (!selectedTable) return;
    const selectedTableOption = tableOptions.find((table) => table.id === selectedTable);
    if (selectedTableOption && !selectedTableOption.is_selectable) {
      setSelectedTable('');
    }
  }, [selectedTable, tableOptions]);

  const addToCart = (item: MenuItem) => {
    if (item.effective_is_available === false) {
      alert(item.sold_out_reason || 'Menu ini sedang habis');
      return;
    }

    setCart(prev => {
      const existing = prev.find(i => i.id === item.id);
      if (existing) {
        return prev.map(i =>
          i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { ...item, quantity: 1 }];
    });
  };

  const removeFromCart = (itemId: string) => {
    setCart(prev => {
      const existing = prev.find(item => item.id === itemId);
      if (existing && existing.quantity > 1) {
        return prev.map(item =>
          item.id === itemId ? { ...item, quantity: item.quantity - 1 } : item
        );
      }
      return prev.filter(item => item.id !== itemId);
    });
  };

  const updateSpecialInstructions = (itemId: string, instructions: string) => {
    setCart(prev =>
      prev.map(item =>
        item.id === itemId ? { ...item, specialInstructions: instructions } : item
      )
    );
  };

  const calculateSubtotal = () => {
    return cart.reduce((total, item) => total + (item.price * item.quantity), 0);
  };

  const calculateTax = () => {
    const taxPercentage = settings?.tax_percentage ?? 10;
    return calculateSubtotal() * (taxPercentage / 100);
  };

  const calculateServiceCharge = () => {
    const serviceChargePercentage = settings?.service_charge_percentage ?? 0;
    return calculateSubtotal() * (serviceChargePercentage / 100);
  };

  const calculateDeliveryFee = () => {
    if (orderType !== 'delivery') return 0;
    return settings?.delivery_fee ?? 0;
  };

  const calculateTotal = () => {
    return calculateSubtotal() + calculateTax() + calculateServiceCharge() + calculateDeliveryFee();
  };

  const handleSubmit = () => {
    if (cart.length === 0) {
      alert('Tambahkan minimal 1 item ke keranjang');
      return;
    }

    const unavailableItem = cart.find((item) => item.effective_is_available === false);
    if (unavailableItem) {
      alert(unavailableItem.sold_out_reason || `${unavailableItem.name} sedang habis`);
      return;
    }

    if (orderType === 'dine_in' && !selectedTable) {
      alert('Pilih meja untuk order dine-in');
      return;
    }

    if (orderType === 'delivery' && !deliveryAddress) {
      alert('Alamat pengiriman wajib diisi untuk delivery');
      return;
    }

    const orderData = {
      order_type: orderType,
      table_id: orderType === 'dine_in' ? selectedTable : null,
      customer_name: customerName,
      customer_phone: customerPhone && customerPhone.trim() !== '' ? customerPhone : null,
      delivery_address: orderType === 'delivery' ? deliveryAddress : null,
      notes,
      scheduled_time: orderType === 'dine_in'
        ? (selectedTime || combineReservationDateTime(getLocalDateInput(), getLocalTimeInput()))
        : null,
      items: cart.map(item => ({
        id: item.id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        special_instructions: item.specialInstructions,
      })),
    };

    onSubmit(orderData);
  };

  // Reset to the menu tab when order type changes
  useEffect(() => {
    setActiveTab('menu');
  }, [orderType]);

  // Helper to render table selection content
  const renderTableTab = () => (
    <div className="space-y-4">
      <div className="rounded-lg border border-gray-200">
        <button
          type="button"
          onClick={toggleReservation}
          aria-expanded={showReservation}
          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-gray-50 rounded-lg"
        >
          <span className="text-sm font-medium text-gray-700">Waktu Reservasi</span>
          <span className="flex items-center gap-2 text-sm text-gray-500">
            {!showReservation && (
              <span>
                {selectedDate === getLocalDateInput()
                  ? 'Hari ini'
                  : new Date(`${selectedDate}T00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                {', '}{selectedHour}
              </span>
            )}
            <ChevronDownIcon className={`w-4 h-4 transition-transform ${showReservation ? 'rotate-180' : ''}`} />
          </span>
        </button>

        {showReservation && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-3 pb-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Tanggal Reservasi
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
                min={getLocalDateInput()}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Jam Reservasi
              </label>
              <input
                type="time"
                value={selectedHour}
                onChange={(e) => setSelectedHour(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
              />
            </div>
            <p className="sm:col-span-2 text-xs text-gray-500">
              Tanggal otomatis hari ini, tinggal pilih jam jika perlu diubah.
            </p>
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="block text-sm font-medium text-gray-700">
            Pilih Meja
          </label>
          <div className="relative w-48">
            <MagnifyingGlassIcon className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Cari meja..."
              value={tableSearchQuery}
              onChange={(e) => setTableSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
            />
          </div>
        </div>
        {filteredTables.length === 0 ? (
          <div className="p-3 bg-red-50 text-red-700 rounded-md text-sm border border-red-200">
            {tableOptions.length === 0 
              ? "Tidak ada meja yang tersedia. Harap tambahkan meja di menu Kelola Meja, atau selesaikan pesanan dine-in yang sedang aktif."
              : "Tidak ada meja yang sesuai dengan pencarian."}
          </div>
        ) : (
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-4 max-h-[400px] overflow-y-auto pr-1">
            {filteredTables.map((table) => {
              const isSelected = selectedTable === table.id;
              return (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => table.is_selectable && setSelectedTable(table.id)}
                  disabled={!table.is_selectable}
                  className={`rounded-xl border p-3 text-left transition ${isSelected
                    ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                    : table.is_selectable
                      ? 'border-gray-200 hover:border-primary/40 hover:shadow-sm'
                      : 'border-amber-200 bg-amber-50/70 opacity-90'
                    } ${!table.is_selectable ? 'cursor-not-allowed' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-gray-900">
                        {table.table_name || `Meja ${table.table_number}`}
                      </p>
                      <p className="text-xs text-gray-500">
                        Kapasitas {table.capacity} orang
                      </p>
                    </div>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${table.is_selectable
                      ? 'bg-green-100 text-green-800'
                      : 'bg-amber-100 text-amber-800'
                      }`}>
                      {table.availability_label}
                    </span>
                  </div>

                  <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Slot Dipilih
                    </p>
                    <p className="mt-1 text-sm font-medium text-slate-900">
                      {table.selected_slot_label}
                    </p>
                  </div>

                  <div className="mt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Jadwal Terpakai
                    </p>
                    {table.today_booking_ranges.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {table.today_booking_ranges.map((range) => (
                          <span
                            key={`${table.id}-${range}`}
                            className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700"
                          >
                            {range}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-gray-500">Kosong sepanjang hari.</p>
                    )}
                  </div>

                  {table.availability_hint && (
                    <p className="mt-3 text-xs text-gray-600">{table.availability_hint}</p>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  // Helper to render menu browsing content
  const renderMenuTab = () => (
    <div>
      {/* Search Bar for Menu */}
      <div className="mb-6">
        <div className="relative">
          <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="Cari menu..."
            value={menuSearchQuery}
            onChange={(e) => setMenuSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-lg focus:ring-primary/30 focus:border-primary"
          />
        </div>
      </div>

      {/* Menu Categories */}
      <div className="mb-6">
        <label className="block text-sm font-medium text-gray-700 mb-3">
          Kategori Menu
        </label>
        <div className="flex space-x-2 overflow-x-auto pb-2">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`px-4 py-2 rounded-full whitespace-nowrap ${selectedCategoryId === 'all'
              ? 'bg-primary text-white'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
          >
            Semua
          </button>
          {categories.map(category => (
            <button
              key={category.id}
              type="button"
              onClick={() => setSelectedCategoryId(category.id)}
              className={`px-4 py-2 rounded-full whitespace-nowrap ${selectedCategoryId === category.id
                ? 'bg-primary text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
            >
              {category.name}
            </button>
          ))}
        </div>
      </div>

      {/* Menu Items Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 max-h-[480px] overflow-y-auto pr-1">
        {filteredItems.length === 0 ? (
          <div className="col-span-full text-center py-8 text-gray-500">
            {menuSearchQuery ? "Tidak ada menu yang sesuai dengan pencarian." : "Tidak ada menu di kategori ini."}
          </div>
        ) : (
          filteredItems.map(item => (
            <div
              key={item.id}
              className={`border rounded-lg p-3 transition-shadow ${item.effective_is_available === false
                ? 'bg-gray-50 border-red-200'
                : 'hover:shadow-md'
                }`}
            >
              <div className="flex justify-between items-start mb-3">
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-sm text-gray-900 break-words">{item.name}</h3>
                  <p className="text-base font-bold text-primary mt-1">
                    Rp {item.price.toLocaleString()}
                  </p>
                  {item.preparation_time && (
                    <p className="text-xs text-gray-500 mt-1">
                      ⏱️ {item.preparation_time} menit
                    </p>
                  )}
                  {item.effective_is_available === false && (
                    <p className="text-xs text-red-600 mt-2">
                      {item.sold_out_reason || 'Menu ini sedang habis'}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => addToCart(item)}
                  disabled={item.effective_is_available === false}
                  className={`ml-2 shrink-0 p-2 rounded-full ${item.effective_is_available === false
                    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                    : 'bg-primary/10 text-primary hover:bg-primary/20'
                    }`}
                >
                  <PlusIcon className="w-5 h-5" />
                </button>
              </div>
              <div className="flex items-center justify-between">
                <span className={`text-xs px-2 py-1 rounded ${item.effective_is_available === false
                  ? 'bg-red-100 text-red-800'
                  : item.is_available
                    ? 'bg-green-100 text-green-800'
                    : 'bg-red-100 text-red-800'
                  }`}>
                  {item.effective_is_available === false ? 'Habis' : item.is_available ? 'Tersedia' : 'Habis'}
                </span>
                {cart.find(cartItem => cartItem.id === item.id) && (
                  <span className="text-sm text-gray-600">
                    {cart.find(cartItem => cartItem.id === item.id)?.quantity} ×
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );

  // Helper to render customer details for takeaway/delivery
  const renderCustomerDetails = () => (
    <div className="mb-5 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Nama Customer
          </label>
          <input
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
            placeholder="Nama customer"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            No. Telepon
          </label>
          <input
            type="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
            placeholder="08xxxxxxxxxx (opsional)"
          />
        </div>
      </div>
      {orderType === 'delivery' && (
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Alamat Pengiriman
          </label>
          <textarea
            value={deliveryAddress}
            onChange={(e) => setDeliveryAddress(e.target.value)}
            className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
            rows={2}
            placeholder="Alamat lengkap untuk pengiriman"
            required
          />
        </div>
      )}
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">
          Catatan (Optional)
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
          rows={2}
          placeholder="Catatan khusus untuk order ini"
        />
      </div>
    </div>
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-2 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.26, ease: 'easeOut' }}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-[1400px] h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 min-w-0">
            <div className="shrink-0">
              <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Order Baru</h2>
              <p className="text-sm text-gray-600 [@media(max-height:500px)]:hidden">Buat order untuk customer</p>
            </div>
            {/* Order Type Selection */}
            <div className="inline-flex rounded-lg bg-gray-100 p-1 gap-1">
              {[
                { value: 'dine_in', label: 'Dine In', icon: '🍽️' },
                { value: 'takeaway', label: 'Takeaway', icon: '🥡' },
                { value: 'delivery', label: 'Delivery', icon: '🚚' },
              ].map((type) => (
                <button
                  key={type.value}
                  type="button"
                  onClick={() => setOrderType(type.value as any)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${orderType === type.value
                    ? 'bg-white text-primary shadow-sm ring-1 ring-primary/30'
                    : 'text-gray-600 hover:text-gray-900'
                    }`}
                >
                  <span>{type.icon}</span>
                  <span>{type.label}</span>
                </button>
              ))}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-full shrink-0"
          >
            <XMarkIcon className="w-6 h-6 text-gray-500" />
          </button>
        </div>

        <div className="flex flex-1 flex-col sm:landscape:flex-row lg:flex-row overflow-hidden">
          {/* Left Panel - Order Details & Menu */}
          <div className="w-full sm:landscape:w-2/3 lg:w-2/3 flex-1 sm:landscape:flex-none lg:flex-none min-h-0 border-b sm:landscape:border-b-0 sm:landscape:border-r lg:border-b-0 lg:border-r overflow-y-auto">
            <div className="p-4 sm:p-6">
              {/* For Dine In: Show Tabs (Table & Menu) */}
              {orderType === 'dine_in' ? (
                <>
                  <div className="border-b border-gray-200 mb-6">
                    <nav className="flex space-x-4">
                      <button
                        onClick={() => setActiveTab('table')}
                        className={`py-2 px-1 font-medium text-sm border-b-2 transition ${
                          activeTab === 'table'
                            ? 'border-primary text-primary'
                            : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                        }`}
                      >
                        Pilih Meja
                      </button>
                      <button
                        onClick={() => setActiveTab('menu')}
                        className={`py-2 px-1 font-medium text-sm border-b-2 transition ${
                          activeTab === 'menu'
                            ? 'border-primary text-primary'
                            : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                        }`}
                      >
                        Pilih Menu
                      </button>
                    </nav>
                  </div>
                  <div className="tab-content">
                    {activeTab === 'table' ? renderTableTab() : renderMenuTab()}
                  </div>
                </>
              ) : (
                // For Takeaway/Delivery: Show only Menu tab content (no tabs)
                <>
                  {renderCustomerDetails()}
                  {renderMenuTab()}
                </>
              )}
            </div>
          </div>

          {/* Right Panel - Cart */}
          <div className="w-full sm:landscape:w-1/3 lg:w-1/3 h-[50%] sm:landscape:h-auto lg:h-auto flex flex-col min-h-0">
            <div className="px-4 py-3 border-b flex items-baseline justify-between">
              <h3 className="text-lg font-semibold text-gray-900">Keranjang</h3>
              <p className="text-sm text-gray-600">{cart.length} item</p>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3">
              {cart.length === 0 ? (
                <div className="text-center py-6 text-gray-500">
                  <div className="text-3xl mb-2">🛒</div>
                  <p>Keranjang kosong</p>
                  <p className="text-sm">Tambahkan item dari menu</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {cart.map(item => (
                    <div key={item.id} className="border rounded-lg p-3">
                      <div className="flex justify-between items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <h4 className="font-medium text-sm text-gray-900 truncate">{item.name}</h4>
                          <p className="text-xs text-gray-600">
                            Rp {item.price.toLocaleString()} × {item.quantity} ={' '}
                            <span className="font-medium text-gray-900">
                              Rp {(item.price * item.quantity).toLocaleString()}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          <button
                            onClick={() => removeFromCart(item.id)}
                            className="p-1 text-red-600 hover:bg-red-50 rounded"
                          >
                            <MinusIcon className="w-5 h-5" />
                          </button>
                          <span className="font-medium">{item.quantity}</span>
                          <button
                            onClick={() => addToCart(item)}
                            className="p-1 text-green-600 hover:bg-green-50 rounded"
                          >
                            <PlusIcon className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-2">
                        <input
                          type="text"
                          value={item.specialInstructions || ''}
                          onChange={(e) => updateSpecialInstructions(item.id, e.target.value)}
                          className="w-full px-2 py-1 text-xs border border-gray-300 rounded-md focus:ring-primary/30 focus:border-primary"
                          placeholder="Catatan khusus (optional)"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Cart Summary */}
            <div className="border-t px-4 py-3 [@media(max-height:500px)]:py-2 bg-gray-50">
              <div className="mb-3 [@media(max-height:500px)]:mb-2">
                <div className={`space-y-1 ${showBreakdown ? '' : '[@media(max-height:500px)]:hidden'}`}>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Subtotal</span>
                  <span>Rp {calculateSubtotal().toLocaleString()}</span>
                </div>
                {(settings?.tax_percentage ?? 10) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-600">Pajak ({settings?.tax_percentage ?? 10}%)</span>
                    <span>Rp {calculateTax().toLocaleString()}</span>
                  </div>
                )}
                {(settings?.service_charge_percentage ?? 0) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-600">Service Charge ({settings?.service_charge_percentage ?? 0}%)</span>
                    <span>Rp {calculateServiceCharge().toLocaleString()}</span>
                  </div>
                )}
                {orderType === 'delivery' && (settings?.delivery_fee ?? 0) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-600">Biaya Pengiriman</span>
                    <span>Rp {calculateDeliveryFee().toLocaleString()}</span>
                  </div>
                )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowBreakdown((prev) => !prev)}
                  className={`w-full flex justify-between items-center font-semibold text-base pt-2 mt-1 border-t [@media(min-height:501px)]:cursor-default ${showBreakdown ? '' : '[@media(max-height:500px)]:border-t-0 [@media(max-height:500px)]:pt-0 [@media(max-height:500px)]:mt-0'}`}
                >
                  <span className="flex items-center gap-1">
                    Total (estimasi)
                    <ChevronUpIcon className={`hidden [@media(max-height:500px)]:block w-4 h-4 text-gray-500 transition-transform ${showBreakdown ? 'rotate-180' : ''}`} />
                  </span>
                  <span>Rp {calculateTotal().toLocaleString()}</span>
                </button>
              </div>

              <div className="flex flex-row-reverse gap-2">
                <button
                  onClick={handleSubmit}
                  disabled={isSubmitting}
                  className="flex-[2] py-2.5 bg-primary text-white rounded-lg font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
                >
                  {isSubmitting ? (
                    <>
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"></div>
                      Memproses...
                    </>
                  ) : (
                    'Buat Order'
                  )}
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 py-2.5 border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50"
                >
                  Batal
                </button>
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}