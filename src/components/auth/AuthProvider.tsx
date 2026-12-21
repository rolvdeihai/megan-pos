// src/components/auth/AuthProvider.tsx
'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';

interface User {
  id: string;
  email: string;
  full_name: string;
  restaurant_name: string;
  restaurant_slug?: string;
  role?: string | null;
  role_id?: string | null;
  role_name?: string | null;
  is_staff?: boolean;
  user_type?: 'owner' | 'staff';
  permissions?: string[];
  user_id?: string;
  subscription_tier?: string | null;
  is_admin?: boolean;
  program_member?: boolean;
  program_status?: string | null;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>; // Tambahkan fungsi ini
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchUser = async (retryCount = 0) => {
    try {
      const res = await fetch('/api/auth/current', {
        credentials: 'include',
        headers: {
          'Accept': 'application/json',
        },
      });

      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        return data.user;
      } else {
        // If we get a 401/403, clear the user
        setUser(null);
        return null;
      }
    } catch (error) {
      console.error('Auth error:', error);
      // Retry up to 2 times on network errors
      if (retryCount < 2) {
        await new Promise(resolve => setTimeout(resolve, 100));
        return fetchUser(retryCount + 1);
      }
      setUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchUser();
  }, []);

  const login = async (email: string, password: string) => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      if (res.ok) {
        await fetchUser();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    // Optional: Redirect to login
    window.location.href = '/login';
  };

  const refreshUser = async () => {
    return await fetchUser();
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be inside AuthProvider');
  return context;
}